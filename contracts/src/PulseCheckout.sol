// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IAgentID} from "./interfaces/IAgentID.sol";
import {AggregatorV3Interface} from "./interfaces/AggregatorV3Interface.sol";

/// @title PulseCheckout
/// @notice Crypto-to-UPI checkout. A buyer locks crypto for a vendor who only takes rupees by UPI. A helper (a
///         registered Agent ID holder) locks a bond, pays the vendor from their own bank app, and reports the UPI
///         reference. When the buyer confirms (or stays silent past the confirm window) both locks release to the
///         helper. Disputes go to an arbiter, who can only pick between that order's buyer and helper.
/// @dev    Rupees never touch this contract. The vendor's UPI ID never goes on-chain, only
///         `vendorCommit = keccak256(abi.encode(orderSalt, vendorVpaLowercase))`.
///
///         OPEN ──accept──▶ ACCEPTED ──markPaid──▶ PAID ──confirm / finalize──▶ COMPLETED
///          │                  │                     │
///          │cancel/expire     │lapse                │dispute (buyer, before confirmBy)
///          ▼                  ▼                     ▼
///         CANCELLED     OPEN or CANCELLED        DISPUTED ──resolve──▶ COMPLETED | REFUNDED
///                                                    └──resolveTimeout──▶ REFUNDED (neutral)
///
///         Safety properties (see docs/CHECKOUT_CONTRACT.md):
///         - No sweep, no withdraw, no upgrade. The owner sets bounded parameters and can pause new orders.
///         - The arbiter acts only on DISPUTED orders and only pays that order's buyer or helper.
///         - Every exit path works while paused.
///         - balance(token) >= totalLocked[token] at all times; each order pays out exactly once.
contract PulseCheckout is Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ── Types ────────────────────────────────────────────────────────────────────

    /// @notice Lifecycle of an order. NONE means the id was never created.
    enum Status {
        NONE,
        OPEN,
        ACCEPTED,
        PAID,
        COMPLETED,
        CANCELLED,
        DISPUTED,
        REFUNDED
    }

    /// @notice Why an order ended in CANCELLED.
    enum CancelReason {
        BUYER,
        EXPIRED,
        LAPSED
    }

    /// @notice How an order reached COMPLETED.
    enum CompletedBy {
        BUYER_CONFIRM,
        FINALIZE,
        ARBITER
    }

    /// @notice One crypto-to-UPI payment request.
    /// @dev Packed: slot 0 = buyer + acceptBy + status, slot 1 = helper + payBy, slot 2 = token + confirmBy,
    ///      slot 3 = resolveBy + fiatMinor + usdE8.
    struct Order {
        address buyer;
        uint64 acceptBy;
        Status status;
        address helper;
        uint64 payBy;
        address token;
        uint64 confirmBy;
        uint64 resolveBy;
        uint64 fiatMinor; // rupees in paise; a receipt label only, never used for payouts
        uint64 usdE8; // USD value of `amount` at creation, 8 decimals (used for the cap and stats)
        uint256 amount; // what the vendor is being paid for, in token units
        uint256 fee; // the buyer's tip to the helper, in token units
        uint256 bond; // what the helper locks on accept (snapshotted at creation)
        bytes32 vendorCommit;
        bytes32 utrHash; // keccak256(abi.encode(orderId, utrDigits)), set by markPaid
    }

    /// @notice A helper's public record. Reputation is bound to the soulbound Agent ID holder address.
    struct Helper {
        bool registered;
        uint32 completedCount;
        uint32 lostDisputes;
    }

    // ── Constants ────────────────────────────────────────────────────────────────

    /// @notice Sentinel for the chain's native coin (BNB).
    address public constant NATIVE = address(0);
    uint256 internal constant BPS = 10_000;

    uint256 public constant MIN_BOND_BPS = 2_000;
    uint256 public constant MAX_BOND_BPS = 10_000;
    uint256 public constant MIN_PAY_WINDOW = 5 minutes;
    uint256 public constant MAX_PAY_WINDOW = 60 minutes;
    uint256 public constant MIN_CONFIRM_WINDOW = 15 minutes;
    uint256 public constant MAX_CONFIRM_WINDOW = 24 hours;
    uint256 public constant MAX_LAPSE_PENALTY_BPS = 2_000;
    /// @notice The helper fee may be at most 50% of `amount`.
    uint256 internal constant MAX_FEE_BPS = 5_000;
    /// @notice Hard ceiling for `maxOrderUsdE8`: $200.
    uint256 public constant MAX_ORDER_USD_CEILING_E8 = 200e8;
    /// @notice `acceptBy` must be in [now + MIN_ACCEPT_DELAY, now + MAX_ACCEPT_DELAY].
    uint256 public constant MIN_ACCEPT_DELAY = 5 minutes;
    uint256 public constant MAX_ACCEPT_DELAY = 2 hours;
    /// @notice How long the arbiter has to rule before anyone can trigger the neutral refund.
    uint256 public constant DISPUTE_WINDOW = 72 hours;
    /// @notice Chainlink BNB/USD on BSC updates every ~30 s (observed max gap 35 s), so a few minutes is plenty.
    uint256 public constant MIN_STALENESS = 1 minutes;
    uint256 public constant MAX_STALENESS = 24 hours;
    /// @notice Gas forwarded with a BNB payout. Enough for any smart wallet's receive(); a recipient that burns more
    ///         just gets the payout credited to `owed` instead of blocking the other party.
    uint256 public constant NATIVE_GAS_STIPEND = 100_000;

    // ── Immutables ───────────────────────────────────────────────────────────────

    IAgentID public immutable agentId;
    address public immutable usdt;
    AggregatorV3Interface public immutable nativeUsdFeed;

    // ── Parameters (owner-settable inside hard bounds) ───────────────────────────

    uint256 public bondBps = 10_000;
    uint256 public payWindow = 15 minutes;
    uint256 public confirmWindow = 60 minutes;
    uint256 public lapsePenaltyBps = 1_000;
    uint256 public maxOrderUsdE8 = 25e8;
    uint256 public maxStaleness;
    address public arbiter;

    // ── State ────────────────────────────────────────────────────────────────────

    uint256 public orderCount;
    mapping(uint256 => Order) internal _orders;
    mapping(address => Helper) internal _helpers;
    /// @notice A helper who let an order lapse may not accept that same order again.
    mapping(uint256 => mapping(address => bool)) public lapsedBy;
    /// @notice Tokens held for open orders, bonds and deferred payouts. balance(token) >= totalLocked[token].
    mapping(address => uint256) public totalLocked;
    /// @notice Payouts that could not be pushed (e.g. a contract that rejects BNB). Only `to` can claim them.
    mapping(address => mapping(address => uint256)) public owed;

    // Public stats (honest counts, all on-chain).
    uint256 public completedOrders;
    uint256 public uniqueBuyers;
    uint256 public uniqueHelpers; // helpers with at least one completed order
    uint256 public volumeUsdE8; // USD value of completed orders
    mapping(address => bool) internal _seenBuyer;

    // ── Events ───────────────────────────────────────────────────────────────────

    event HelperRegistered(address indexed helper, string handle);
    event HelperUnregistered(address indexed helper);

    event OrderCreated(
        uint256 indexed id,
        address indexed buyer,
        address indexed token,
        uint256 amount,
        uint256 fee,
        uint256 bond,
        uint64 fiatMinor,
        bytes32 vendorCommit,
        uint64 acceptBy
    );
    event OrderAccepted(uint256 indexed id, address indexed buyer, address indexed helper, uint256 bond, uint64 payBy);
    event OrderPaid(
        uint256 indexed id, address indexed buyer, address indexed helper, bytes32 utrHash, uint64 confirmBy
    );
    /// @param reopened True if the order went back to OPEN, false if it was refunded (CANCELLED).
    event OrderLapsed(
        uint256 indexed id, address indexed buyer, address indexed helper, uint256 penalty, bool reopened
    );
    event OrderCancelled(uint256 indexed id, address indexed buyer, address indexed helper, CancelReason reason);
    event OrderDisputed(uint256 indexed id, address indexed buyer, address indexed helper, uint64 resolveBy);
    event OrderCompleted(
        uint256 indexed id, address indexed buyer, address indexed helper, uint256 payout, CompletedBy by
    );
    /// @param byArbiter True if the arbiter ruled for the buyer, false for the neutral timeout refund.
    event OrderRefunded(
        uint256 indexed id, address indexed buyer, address indexed helper, uint256 toBuyer, bool byArbiter
    );

    event PayoutDeferred(address indexed token, address indexed to, uint256 amount);
    event Claimed(address indexed token, address indexed to, uint256 amount);

    event BondBpsUpdated(uint256 bps);
    event PayWindowUpdated(uint256 seconds_);
    event ConfirmWindowUpdated(uint256 seconds_);
    event LapsePenaltyBpsUpdated(uint256 bps);
    event MaxOrderUsdUpdated(uint256 usdE8);
    event MaxStalenessUpdated(uint256 seconds_);
    event ArbiterUpdated(address indexed arbiter);

    // ── Errors ───────────────────────────────────────────────────────────────────

    error InvalidAddress();
    error NotAgentIdHolder(address account);
    error AlreadyRegistered();
    error NotRegistered();
    error TokenNotAllowed(address token);
    error InvalidAmount();
    error InvalidFee();
    error InvalidCommit();
    error InvalidUtr();
    error InvalidDeadline();
    error WrongMsgValue();
    error PriceUnavailable();
    error OrderTooLarge(uint256 usdE8, uint256 maxUsdE8);
    error WrongStatus(Status actual);
    error NotBuyer();
    error NotHelper();
    error NotArbiter();
    error SelfAccept();
    error LapsedBefore();
    error TooEarly();
    error TooLate();
    error OutOfBounds();
    error NothingOwed();
    error TransferFailed();

    // ── Constructor ──────────────────────────────────────────────────────────────

    /// @param agentId_ SPACE ID Agent ID (soulbound ERC-721).
    /// @param usdt_ USDT (BEP-20, 18 decimals). Valued at exactly $1.
    /// @param nativeUsdFeed_ Chainlink BNB / USD (8 decimals).
    /// @param maxStaleness_ Oldest acceptable price, within [MIN_STALENESS, MAX_STALENESS].
    /// @param arbiter_ Team address that settles disputes.
    constructor(address agentId_, address usdt_, address nativeUsdFeed_, uint256 maxStaleness_, address arbiter_)
        Ownable(msg.sender)
    {
        if (
            agentId_.code.length == 0 || usdt_.code.length == 0 || nativeUsdFeed_.code.length == 0
                || arbiter_ == address(0)
        ) revert InvalidAddress();
        agentId = IAgentID(agentId_);
        usdt = usdt_;
        nativeUsdFeed = AggregatorV3Interface(nativeUsdFeed_);
        _setMaxStaleness(maxStaleness_);
        arbiter = arbiter_;
        emit ArbiterUpdated(arbiter_);
    }

    // ── Helpers (on-chain opt-in; there is no directory beyond these events) ─────

    /// @notice Opt in as a helper. Requires holding an Agent ID.
    function registerHelper() external whenNotPaused {
        if (agentId.balanceOf(msg.sender) == 0) revert NotAgentIdHolder(msg.sender);
        Helper storage h = _helpers[msg.sender];
        if (h.registered) revert AlreadyRegistered();
        h.registered = true;
        emit HelperRegistered(msg.sender, agentId.handleOf(msg.sender));
    }

    /// @notice Opt out. Orders already accepted keep working (the helper can still mark them paid).
    function unregisterHelper() external {
        Helper storage h = _helpers[msg.sender];
        if (!h.registered) revert NotRegistered();
        h.registered = false;
        emit HelperUnregistered(msg.sender);
    }

    // ── Buyer: create / cancel ───────────────────────────────────────────────────

    /// @notice Lock `amount + fee` for a vendor payment. Anyone can call; no Agent ID needed.
    /// @param token NATIVE (send `amount + fee` as msg.value) or USDT (approve exactly `amount + fee` first).
    /// @param amount Crypto covering the rupee payment to the vendor.
    /// @param fee Tip to the helper, on top of `amount`.
    /// @param fiatMinor Rupees in paise, for receipts.
    /// @param vendorCommit keccak256(abi.encode(orderSalt, vendorVpaLowercase)).
    /// @param acceptBy Latest time a helper may accept, within [now + 5 min, now + 2 h].
    function createOrder(
        address token,
        uint256 amount,
        uint256 fee,
        uint64 fiatMinor,
        bytes32 vendorCommit,
        uint64 acceptBy
    ) external payable nonReentrant whenNotPaused returns (uint256 id) {
        if (token != NATIVE && token != usdt) revert TokenNotAllowed(token);
        if (amount == 0 || fiatMinor == 0) revert InvalidAmount();
        _validateFee(amount, fee);
        if (vendorCommit == bytes32(0)) revert InvalidCommit();
        if (acceptBy < block.timestamp + MIN_ACCEPT_DELAY || acceptBy > block.timestamp + MAX_ACCEPT_DELAY) {
            revert InvalidDeadline();
        }

        uint256 usdE8 = _usdValueE8(token, amount);
        if (usdE8 == 0) revert PriceUnavailable();
        if (usdE8 > maxOrderUsdE8) revert OrderTooLarge(usdE8, maxOrderUsdE8);
        uint256 bond = (amount * bondBps) / BPS;
        if (bond == 0) revert InvalidAmount();

        _pullExact(token, amount + fee);

        id = ++orderCount;
        Order storage o = _orders[id];
        o.buyer = msg.sender;
        o.acceptBy = acceptBy;
        o.status = Status.OPEN;
        o.token = token;
        o.fiatMinor = fiatMinor;
        // Safe: usdE8 <= maxOrderUsdE8 <= 200e8.
        o.usdE8 = uint64(usdE8);
        o.amount = amount;
        o.fee = fee;
        o.bond = bond;
        o.vendorCommit = vendorCommit;

        if (!_seenBuyer[msg.sender]) {
            _seenBuyer[msg.sender] = true;
            ++uniqueBuyers;
        }
        emit OrderCreated(id, msg.sender, token, amount, fee, bond, fiatMinor, vendorCommit, acceptBy);
    }

    /// @notice Buyer cancels an order nobody has accepted yet. Full refund.
    function cancelOrder(uint256 id) external nonReentrant {
        Order storage o = _orders[id];
        _requireStatus(o, Status.OPEN);
        if (msg.sender != o.buyer) revert NotBuyer();
        o.status = Status.CANCELLED;
        _release(o.token, o.amount + o.fee);
        emit OrderCancelled(id, o.buyer, address(0), CancelReason.BUYER);
        _payout(o.token, o.buyer, o.amount + o.fee);
    }

    /// @notice Anyone refunds an OPEN order whose accept window has passed.
    function expireOrder(uint256 id) external nonReentrant {
        Order storage o = _orders[id];
        _requireStatus(o, Status.OPEN);
        if (block.timestamp <= o.acceptBy) revert TooEarly();
        o.status = Status.CANCELLED;
        _release(o.token, o.amount + o.fee);
        emit OrderCancelled(id, o.buyer, address(0), CancelReason.EXPIRED);
        _payout(o.token, o.buyer, o.amount + o.fee);
    }

    // ── Helper: accept / markPaid ────────────────────────────────────────────────

    /// @notice Take an order and lock the bond (in the order's token). Starts the pay window.
    function accept(uint256 id) external payable nonReentrant whenNotPaused {
        Order storage o = _orders[id];
        _requireStatus(o, Status.OPEN);
        if (block.timestamp > o.acceptBy) revert TooLate();
        if (!_helpers[msg.sender].registered) revert NotRegistered();
        if (agentId.balanceOf(msg.sender) == 0) revert NotAgentIdHolder(msg.sender);
        if (msg.sender == o.buyer) revert SelfAccept();
        if (lapsedBy[id][msg.sender]) revert LapsedBefore();

        _pullExact(o.token, o.bond);
        uint64 payBy = uint64(block.timestamp + payWindow);
        o.status = Status.ACCEPTED;
        o.helper = msg.sender;
        o.payBy = payBy;
        emit OrderAccepted(id, o.buyer, msg.sender, o.bond, payBy);
    }

    /// @notice The helper paid the vendor by UPI. `utrHash = keccak256(abi.encode(id, utrDigits))`.
    function markPaid(uint256 id, bytes32 utrHash) external {
        Order storage o = _orders[id];
        _requireStatus(o, Status.ACCEPTED);
        if (msg.sender != o.helper) revert NotHelper();
        if (block.timestamp > o.payBy) revert TooLate();
        if (utrHash == bytes32(0)) revert InvalidUtr();
        uint64 confirmBy = uint64(block.timestamp + confirmWindow);
        o.status = Status.PAID;
        o.utrHash = utrHash;
        o.confirmBy = confirmBy;
        emit OrderPaid(id, o.buyer, o.helper, utrHash, confirmBy);
    }

    /// @notice Anyone ends an ACCEPTED order whose pay window passed. `lapsePenaltyBps` of the bond goes to the
    ///         buyer, the rest back to the helper. The order reopens if `acceptBy` hasn't passed, else it's refunded.
    function lapse(uint256 id) external nonReentrant {
        Order storage o = _orders[id];
        _requireStatus(o, Status.ACCEPTED);
        if (block.timestamp <= o.payBy) revert TooEarly();

        address helper = o.helper;
        address buyer = o.buyer;
        address token = o.token;
        uint256 penalty = (o.bond * lapsePenaltyBps) / BPS;
        uint256 back = o.bond - penalty;
        bool reopen = block.timestamp <= o.acceptBy;

        lapsedBy[id][helper] = true;
        o.helper = address(0);
        o.payBy = 0;
        _release(token, o.bond);
        uint256 refund;
        if (reopen) {
            o.status = Status.OPEN;
        } else {
            o.status = Status.CANCELLED;
            refund = o.amount + o.fee;
            _release(token, refund);
        }
        emit OrderLapsed(id, buyer, helper, penalty, reopen);
        if (!reopen) emit OrderCancelled(id, buyer, helper, CancelReason.LAPSED);

        _payout(token, buyer, penalty + refund);
        _payout(token, helper, back);
    }

    // ── Buyer: confirm / dispute; anyone: finalize ───────────────────────────────

    /// @notice The buyer confirms the vendor got paid. Helper receives amount + fee and the bond back.
    function confirm(uint256 id) external nonReentrant {
        Order storage o = _orders[id];
        _requireStatus(o, Status.PAID);
        if (msg.sender != o.buyer) revert NotBuyer();
        _complete(id, o, CompletedBy.BUYER_CONFIRM);
    }

    /// @notice Anyone completes a PAID order once the confirm window has passed without a dispute.
    function finalize(uint256 id) external nonReentrant {
        Order storage o = _orders[id];
        _requireStatus(o, Status.PAID);
        if (block.timestamp <= o.confirmBy) revert TooEarly();
        _complete(id, o, CompletedBy.FINALIZE);
    }

    /// @notice The buyer says the vendor wasn't paid. Only inside the confirm window. Freezes funds for the arbiter.
    function dispute(uint256 id) external {
        Order storage o = _orders[id];
        _requireStatus(o, Status.PAID);
        if (msg.sender != o.buyer) revert NotBuyer();
        if (block.timestamp > o.confirmBy) revert TooLate();
        uint64 resolveBy = uint64(block.timestamp + DISPUTE_WINDOW);
        o.status = Status.DISPUTED;
        o.resolveBy = resolveBy;
        emit OrderDisputed(id, o.buyer, o.helper, resolveBy);
    }

    // ── Arbiter ──────────────────────────────────────────────────────────────────

    /// @notice Settle a dispute, until `resolveBy`. The only possible recipients are this order's buyer and helper.
    /// @param helperWins True: helper gets amount + fee + bond. False: buyer gets amount + fee + the whole bond.
    function resolve(uint256 id, bool helperWins) external nonReentrant {
        if (msg.sender != arbiter) revert NotArbiter();
        Order storage o = _orders[id];
        _requireStatus(o, Status.DISPUTED);
        if (block.timestamp > o.resolveBy) revert TooLate();
        if (helperWins) {
            _complete(id, o, CompletedBy.ARBITER);
            return;
        }
        uint256 toBuyer = o.amount + o.fee + o.bond;
        o.status = Status.REFUNDED;
        ++_helpers[o.helper].lostDisputes;
        _release(o.token, toBuyer);
        emit OrderRefunded(id, o.buyer, o.helper, toBuyer, true);
        _payout(o.token, o.buyer, toBuyer);
    }

    /// @notice Anyone settles a dispute the arbiter didn't rule on in time: buyer refunded, bond back to the helper.
    function resolveTimeout(uint256 id) external nonReentrant {
        Order storage o = _orders[id];
        _requireStatus(o, Status.DISPUTED);
        if (block.timestamp <= o.resolveBy) revert TooEarly();
        uint256 toBuyer = o.amount + o.fee;
        o.status = Status.REFUNDED;
        _release(o.token, toBuyer + o.bond);
        emit OrderRefunded(id, o.buyer, o.helper, toBuyer, false);
        _payout(o.token, o.buyer, toBuyer);
        _payout(o.token, o.helper, o.bond);
    }

    // ── Deferred payouts ─────────────────────────────────────────────────────────

    /// @notice Withdraw a payout that couldn't be pushed to you earlier. Only ever pays `msg.sender`.
    function claim(address token) external nonReentrant {
        uint256 amount = owed[token][msg.sender];
        if (amount == 0) revert NothingOwed();
        owed[token][msg.sender] = 0;
        _release(token, amount);
        emit Claimed(token, msg.sender, amount);
        if (token == NATIVE) {
            (bool ok,) = payable(msg.sender).call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            IERC20(token).safeTransfer(msg.sender, amount);
        }
    }

    // ── Owner (bounded parameters + pause; cannot move funds) ────────────────────

    function setBondBps(uint256 bps) external onlyOwner {
        if (bps < MIN_BOND_BPS || bps > MAX_BOND_BPS) revert OutOfBounds();
        bondBps = bps;
        emit BondBpsUpdated(bps);
    }

    function setPayWindow(uint256 seconds_) external onlyOwner {
        if (seconds_ < MIN_PAY_WINDOW || seconds_ > MAX_PAY_WINDOW) revert OutOfBounds();
        payWindow = seconds_;
        emit PayWindowUpdated(seconds_);
    }

    function setConfirmWindow(uint256 seconds_) external onlyOwner {
        if (seconds_ < MIN_CONFIRM_WINDOW || seconds_ > MAX_CONFIRM_WINDOW) revert OutOfBounds();
        confirmWindow = seconds_;
        emit ConfirmWindowUpdated(seconds_);
    }

    function setLapsePenaltyBps(uint256 bps) external onlyOwner {
        if (bps > MAX_LAPSE_PENALTY_BPS) revert OutOfBounds();
        lapsePenaltyBps = bps;
        emit LapsePenaltyBpsUpdated(bps);
    }

    function setMaxOrderUsdE8(uint256 usdE8) external onlyOwner {
        if (usdE8 == 0 || usdE8 > MAX_ORDER_USD_CEILING_E8) revert OutOfBounds();
        maxOrderUsdE8 = usdE8;
        emit MaxOrderUsdUpdated(usdE8);
    }

    function setMaxStaleness(uint256 seconds_) external onlyOwner {
        _setMaxStaleness(seconds_);
    }

    function setArbiter(address arbiter_) external onlyOwner {
        if (arbiter_ == address(0)) revert InvalidAddress();
        arbiter = arbiter_;
        emit ArbiterUpdated(arbiter_);
    }

    /// @notice Stops createOrder, accept and registerHelper. Every exit path keeps working.
    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    // ── Views ────────────────────────────────────────────────────────────────────

    function getOrder(uint256 id) external view returns (Order memory) {
        return _orders[id];
    }

    function helperStats(address helper)
        external
        view
        returns (bool registered, uint256 completedCount, uint256 lostDisputes, string memory handle)
    {
        Helper memory h = _helpers[helper];
        return (h.registered, h.completedCount, h.lostDisputes, agentId.handleOf(helper));
    }

    function stats()
        external
        view
        returns (uint256 orders, uint256 completed, uint256 buyers, uint256 helpers, uint256 volumeE8)
    {
        return (orderCount, completedOrders, uniqueBuyers, uniqueHelpers, volumeUsdE8);
    }

    /// @notice USD value (8 decimals) of `amount` of `token`, or 0 if the token isn't allowed or the price is stale.
    function quoteUsdValueE8(address token, uint256 amount) external view returns (uint256) {
        return _usdValueE8(token, amount);
    }

    // ── Internals ────────────────────────────────────────────────────────────────

    /// @dev Rules for the buyer's tip to the helper. Called by createOrder before any funds move. Zero is allowed
    ///      (the order simply won't be picked up); the cap catches a fat-fingered fee. The ₹5 minimum lives in the app,
    ///      because the contract has no rupee price.
    function _validateFee(uint256 amount, uint256 fee) private pure {
        if (fee * BPS > amount * MAX_FEE_BPS) revert InvalidFee();
    }

    function _complete(uint256 id, Order storage o, CompletedBy by) private {
        address helper = o.helper;
        uint256 payout = o.amount + o.fee + o.bond;
        o.status = Status.COMPLETED;
        Helper storage h = _helpers[helper];
        if (h.completedCount == 0) ++uniqueHelpers;
        ++h.completedCount;
        ++completedOrders;
        volumeUsdE8 += o.usdE8;
        _release(o.token, payout);
        emit OrderCompleted(id, o.buyer, helper, payout, by);
        _payout(o.token, helper, payout);
    }

    function _requireStatus(Order storage o, Status expected) private view {
        if (o.status != expected) revert WrongStatus(o.status);
    }

    /// @dev Takes exactly `amount` in. USDT: balance delta must equal `amount` (rejects fee-on-transfer).
    function _pullExact(address token, uint256 amount) private {
        if (token == NATIVE) {
            if (msg.value != amount) revert WrongMsgValue();
        } else {
            if (msg.value != 0) revert WrongMsgValue();
            IERC20 t = IERC20(token);
            uint256 before = t.balanceOf(address(this));
            t.safeTransferFrom(msg.sender, address(this), amount);
            if (t.balanceOf(address(this)) - before != amount) revert InvalidAmount();
        }
        totalLocked[token] += amount;
    }

    function _release(address token, uint256 amount) private {
        totalLocked[token] -= amount;
    }

    /// @dev Pushes funds to an order's buyer or helper. If the push fails the amount is kept locked and credited to
    ///      `owed`, so one party can never freeze the other's funds by rejecting a transfer. Callers are
    ///      nonReentrant and have finished every state write (CEI). `amount` was already removed from totalLocked.
    function _payout(address token, address to, uint256 amount) private {
        if (amount == 0) return;
        bool ok;
        if (token == NATIVE) {
            // `to` is always the stored buyer or helper of the order being settled. Assembly so no return data is
            // copied: a recipient can't "return-bomb" the caller out of gas and block the other party's payout.
            uint256 stipend = NATIVE_GAS_STIPEND;
            assembly ("memory-safe") {
                ok := call(stipend, to, amount, 0, 0, 0, 0)
            }
        } else {
            ok = _tryTransfer(token, to, amount);
        }
        if (!ok) {
            owed[token][to] += amount;
            totalLocked[token] += amount;
            emit PayoutDeferred(token, to, amount);
        }
    }

    /// @dev ERC-20 transfer that returns false instead of reverting (handles tokens that return nothing).
    function _tryTransfer(address token, address to, uint256 amount) private returns (bool) {
        (bool ok, bytes memory data) = token.call(abi.encodeCall(IERC20.transfer, (to, amount)));
        return ok && (data.length == 0 || abi.decode(data, (bool)));
    }

    /// @dev USD value, 8 decimals. USDT = $1 (18 -> 8 decimals). BNB: Chainlink price, or 0 if the feed reverts,
    ///      returns malformed data, a non-positive price, a future timestamp or a price older than maxStaleness.
    function _usdValueE8(address token, uint256 amount) private view returns (uint256) {
        if (token == usdt) return amount / 1e10;
        if (token != NATIVE) return 0;
        (bool ok, bytes memory data) =
            address(nativeUsdFeed).staticcall(abi.encodeCall(AggregatorV3Interface.latestRoundData, ()));
        if (!ok || data.length < 160) return 0;
        (, int256 answer,, uint256 updatedAt,) = abi.decode(data, (uint256, int256, uint256, uint256, uint256));
        if (answer <= 0 || updatedAt > block.timestamp || block.timestamp - updatedAt > maxStaleness) return 0;
        // forge-lint: disable-next-line(unsafe-typecast)
        return Math.mulDiv(amount, uint256(answer), 1e18);
    }

    function _setMaxStaleness(uint256 seconds_) private {
        if (seconds_ < MIN_STALENESS || seconds_ > MAX_STALENESS) revert OutOfBounds();
        maxStaleness = seconds_;
        emit MaxStalenessUpdated(seconds_);
    }
}
