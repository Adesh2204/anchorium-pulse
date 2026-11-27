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

/// @title AgentPayHub
/// @author AgentPayHub contributors
/// @notice Payments, pay-on-delivery escrow and split bills between Agent ID (`name.ai`) holders.
///
///         Four modules:
///         1. Identity gate: every state-changing user function requires the caller to hold an Agent ID,
///            and every recipient / payee must hold one too.
///         2. Opt-in profile and reputation: a holder appears only after calling `activateProfile()`.
///            The trust score is the number of UNIQUE Agent ID holders who released an escrow to you.
///         3. Instant pay: funds go straight from payer to recipient. The hub never holds them.
///         4. Escrow and split bill: escrow holds funds until the payer releases, the payee cancels,
///            or the deadline passes (then anyone holding an Agent ID can refund the payer).
///            Split shares are forwarded straight to the bill's recipient.
///
///         Safety properties:
///         - The owner has NO function that moves, withdraws, freezes or redirects user funds.
///         - Pausing only blocks NEW payments; escrow exits and profile opt-out always work.
///         - For every token: balance held by this contract == `totalEscrowed[token]`.
///         - No fee, no yield, no proxy, no loops.
///         - Fiat amounts are receipt labels only; they are never used for math.
/// @dev `address(0)` denotes the chain's native coin.
contract AgentPayHub is ReentrancyGuard, Ownable2Step, Pausable {
    using SafeERC20 for IERC20;

    // ─────────────────────────────────────────────────────────────────────────────
    // Types
    // ─────────────────────────────────────────────────────────────────────────────

    /// @notice A holder's opt-in payment profile and reputation counters.
    /// @param active Whether the holder currently accepts instant payments / split shares.
    /// @param activatedAt Timestamp of the FIRST activation (kept across opt-out / opt-in).
    /// @param paymentsReceived Instant payments and split shares received.
    /// @param paymentsSent Instant payments and split shares sent.
    /// @param escrowsCompleted Escrows released to this holder (any payer).
    /// @param uniqueTrustedPayers Distinct payers that released at least one escrow to this holder (= trust score).
    /// @param nameHash keccak256 of the holder's bare Agent ID handle, read on-chain from Agent ID at activation.
    struct Profile {
        bool active;
        uint32 activatedAt;
        uint32 paymentsReceived;
        uint32 paymentsSent;
        uint32 escrowsCompleted;
        uint32 uniqueTrustedPayers;
        bytes32 nameHash;
    }

    /// @notice Lifecycle of an escrow. `None` means the id does not exist.
    enum EscrowStatus {
        None,
        Open,
        Released,
        Refunded,
        Cancelled
    }

    /// @notice A pay-on-delivery escrow.
    struct Escrow {
        address payer;
        uint64 deadline;
        EscrowStatus status;
        bytes3 fiatCurrency;
        address payee;
        address token;
        uint256 amount;
        uint256 fiatAmountMinor;
    }

    /// @notice A split bill. Each share is forwarded to `recipient` immediately when paid.
    struct SplitBill {
        address creator;
        uint64 deadline;
        uint16 totalShares;
        uint16 sharesPaid;
        address recipient;
        bool closed;
        bytes3 fiatCurrency;
        address token;
        uint256 shareAmount;
        uint256 fiatShareMinor;
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // Constants
    // ─────────────────────────────────────────────────────────────────────────────

    /// @notice Token value used for the native coin.
    address public constant NATIVE = address(0);
    /// @notice Maximum memo length in bytes.
    uint256 public constant MAX_MEMO_BYTES = 64;
    /// @notice Minimum time between now and an escrow / split deadline.
    uint256 public constant MIN_DEADLINE = 1 hours;
    /// @notice Maximum escrow duration.
    uint256 public constant MAX_ESCROW_DURATION = 90 days;
    /// @notice Maximum split bill duration.
    uint256 public constant MAX_SPLIT_DURATION = 30 days;
    /// @notice Minimum number of shares in a split bill.
    uint16 public constant MIN_SHARES = 2;
    /// @notice Maximum number of shares in a split bill.
    uint16 public constant MAX_SHARES = 50;
    /// @notice Lower bound for `maxStaleness`.
    uint256 public constant MIN_STALENESS = 10 minutes;
    /// @notice Upper bound for `maxStaleness`.
    uint256 public constant MAX_STALENESS = 24 hours;

    // ─────────────────────────────────────────────────────────────────────────────
    // Storage
    // ─────────────────────────────────────────────────────────────────────────────

    /// @notice The soulbound Agent ID collection that gates every action.
    IAgentID public immutable agentId;
    /// @notice The 18-decimal USD stablecoin (BEP-20 USDT on mainnet).
    address public immutable usdt;
    /// @notice Chainlink native-coin / USD feed (8 decimals). Used only for receipt labels.
    AggregatorV3Interface public immutable nativeUsdFeed;
    /// @notice A feed answer older than this many seconds is treated as unavailable (usd value = 0).
    uint256 public maxStaleness;

    /// @notice Tokens accepted for NEW payments, escrows and split bills.
    mapping(address => bool) public allowedToken;
    /// @notice ISO-4217 fiat codes accepted as receipt labels.
    mapping(bytes3 => bool) public allowedFiat;

    /// @notice Opt-in profiles.
    mapping(address => Profile) public profiles;
    /// @dev payer => payee => has the payer ever released an escrow to the payee.
    mapping(address => mapping(address => bool)) private _hasReleasedTo;

    /// @notice Escrows by id. Ids start at 0.
    mapping(uint256 => Escrow) public escrows;
    /// @notice Next escrow id.
    uint256 public nextEscrowId;
    /// @notice Sum of open escrow amounts per token. Equals this contract's balance of that token.
    mapping(address => uint256) public totalEscrowed;

    /// @notice Split bills by id. Ids start at 0.
    mapping(uint256 => SplitBill) public splits;
    /// @notice Next split bill id.
    uint256 public nextSplitId;
    /// @notice Whether an address has paid its share of a split bill.
    mapping(uint256 => mapping(address => bool)) public hasPaidShare;

    /// @notice Whether an address has ever performed an action.
    mapping(address => bool) public seenUser;
    /// @notice Number of distinct addresses that performed at least one action.
    uint256 public uniqueUsers;
    /// @notice Total number of user actions.
    uint256 public totalActions;
    /// @notice Settled volume per token (instant payments, split shares, released escrows).
    mapping(address => uint256) public volumeByToken;
    /// @notice Settled volume in USD with 8 decimals (0 is added when the price was unavailable).
    uint256 public totalUsdVolumeE8;

    // ─────────────────────────────────────────────────────────────────────────────
    // Events
    // ─────────────────────────────────────────────────────────────────────────────

    /// @notice A holder opted in. `nameHash` = keccak256(bare handle), or 0 if Agent ID returned no handle.
    event ProfileActivated(address indexed user, bytes32 indexed nameHash);
    /// @notice A holder opted out of receiving new instant payments and split shares.
    event ProfileDeactivated(address indexed user);
    /// @notice An instant payment was forwarded from `payer` to `recipient`.
    event PaymentSent(
        address indexed payer,
        address indexed recipient,
        address indexed token,
        uint256 amount,
        bytes3 fiatCurrency,
        uint256 fiatAmountMinor,
        uint256 usdValueE8,
        string memo
    );
    /// @notice An escrow was funded. `amount` is the amount actually received by the hub.
    event EscrowCreated(
        uint256 indexed id,
        address indexed payer,
        address indexed payee,
        address token,
        uint256 amount,
        uint64 deadline,
        bytes3 fiatCurrency,
        uint256 fiatAmountMinor,
        string memo
    );
    /// @notice The payer released an escrow to the payee. `newTrustScore` is the payee's score afterwards.
    event EscrowReleased(uint256 indexed id, address indexed payee, uint256 newTrustScore);
    /// @notice The payee cancelled an escrow; funds went back to the payer.
    event EscrowCancelled(uint256 indexed id);
    /// @notice An expired escrow was refunded to the payer.
    event EscrowRefunded(uint256 indexed id);
    /// @notice A split bill was created.
    event SplitCreated(
        uint256 indexed id,
        address indexed creator,
        address indexed recipient,
        address token,
        uint256 shareAmount,
        uint16 totalShares,
        uint64 deadline,
        bytes3 fiatCurrency,
        uint256 fiatShareMinor,
        string memo
    );
    /// @notice A share was paid and forwarded to the recipient. `sharesPaid` is the count afterwards.
    event SplitSharePaid(uint256 indexed id, address indexed payer, uint16 sharesPaid, uint256 usdValueE8);
    /// @notice A split bill was closed (by its creator, or automatically when full).
    event SplitClosed(uint256 indexed id);
    /// @notice An address performed its first action. `uniqueUsersTotal` is the new total.
    event UserFirstSeen(address indexed user, uint256 uniqueUsersTotal);
    /// @notice A token was added to or removed from the allowlist.
    event TokenAllowed(address indexed token, bool allowed);
    /// @notice A fiat code was added to or removed from the allowlist.
    event FiatAllowed(bytes3 indexed code, bool allowed);
    /// @notice The oracle staleness window changed.
    event MaxStalenessUpdated(uint256 maxStaleness);

    // ─────────────────────────────────────────────────────────────────────────────
    // Errors
    // ─────────────────────────────────────────────────────────────────────────────

    /// @notice The caller does not hold an Agent ID.
    error NotAgentIdHolder(address account);
    /// @notice The recipient / payee does not hold an Agent ID.
    error RecipientNotHolder(address account);
    /// @notice The recipient has not opted in (or has opted out) of receiving payments.
    error ProfileNotActive(address account);
    /// @notice Payer and recipient are the same address.
    error SelfPayment();
    /// @notice The token is not on the allowlist.
    error TokenNotAllowed(address token);
    /// @notice The fiat code is not on the allowlist.
    error FiatNotAllowed(bytes3 code);
    /// @notice The amount is zero (or nothing was received).
    error InvalidAmount();
    /// @notice `msg.value` must equal `amount` for native payments and be 0 for token payments.
    error WrongMsgValue();
    /// @notice The deadline is outside the allowed window.
    error InvalidDeadline();
    /// @notice The memo is longer than `MAX_MEMO_BYTES`.
    error MemoTooLong();
    /// @notice Only the escrow's payer may do this.
    error NotPayer();
    /// @notice Only the escrow's payee may do this.
    error NotPayee();
    /// @notice Only the split bill's creator may do this.
    error NotCreator();
    /// @notice The escrow does not exist or is already finalized.
    error EscrowNotOpen();
    /// @notice The escrow's deadline has not passed yet.
    error EscrowNotExpired();
    /// @notice The split bill does not exist or is closed.
    error SplitNotOpen();
    /// @notice Every share of the split bill is already paid.
    error SplitFull();
    /// @notice The split bill's deadline has passed.
    error SplitExpired();
    /// @notice The caller already paid a share of this split bill.
    error AlreadyPaidShare();
    /// @notice The profile is already active.
    error AlreadyActive();
    /// @notice The profile is not active.
    error NotActive();
    /// @notice The share count is outside [`MIN_SHARES`, `MAX_SHARES`].
    error InvalidShares();
    /// @notice The staleness window is outside [`MIN_STALENESS`, `MAX_STALENESS`].
    error InvalidStaleness();
    /// @notice A constructor address is zero or has no code.
    error InvalidAddress();
    /// @notice The fiat code is empty.
    error InvalidFiatCode();
    /// @notice A native-coin transfer failed.
    error TransferFailed();
    /// @notice Native coin was sent outside a payable function.
    error DirectTransferNotAllowed();

    // ─────────────────────────────────────────────────────────────────────────────
    // Modifiers
    // ─────────────────────────────────────────────────────────────────────────────

    /// @notice Reverts unless `msg.sender` holds an Agent ID.
    modifier onlyAgentHolder() {
        // Intended: a soulbound Agent ID balance is exactly 0 (non-holder) or 1 (holder).
        // slither-disable-next-line incorrect-equality
        if (agentId.balanceOf(msg.sender) == 0) revert NotAgentIdHolder(msg.sender); // forge-lint: disable-line(incorrect-strict-equality)
        _;
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // Constructor
    // ─────────────────────────────────────────────────────────────────────────────

    /// @notice Deploys the hub and allowlists the native coin, `usdt_`, INR, USD and EUR.
    /// @param agentId_ Agent ID collection.
    /// @param usdt_ 18-decimal USD stablecoin.
    /// @param nativeUsdFeed_ Chainlink native-coin / USD feed (8 decimals).
    /// @param maxStaleness_ Initial staleness window in seconds, within [MIN_STALENESS, MAX_STALENESS].
    constructor(address agentId_, address usdt_, address nativeUsdFeed_, uint256 maxStaleness_) Ownable(msg.sender) {
        if (agentId_.code.length == 0 || usdt_.code.length == 0 || nativeUsdFeed_.code.length == 0) {
            revert InvalidAddress();
        }
        agentId = IAgentID(agentId_);
        usdt = usdt_;
        nativeUsdFeed = AggregatorV3Interface(nativeUsdFeed_);
        _setMaxStaleness(maxStaleness_);
        _setTokenAllowed(NATIVE, true);
        _setTokenAllowed(usdt_, true);
        _setFiatAllowed("INR", true);
        _setFiatAllowed("USD", true);
        _setFiatAllowed("EUR", true);
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // Profile
    // ─────────────────────────────────────────────────────────────────────────────

    /// @notice Opt in to receiving instant payments and split shares.
    /// @dev The handle is read from Agent ID itself (`handleOf(msg.sender)`), so no user-supplied name is
    ///      ever trusted. Not blocked by pause (moves no funds).
    function activateProfile() external onlyAgentHolder {
        Profile storage p = profiles[msg.sender];
        if (p.active) revert AlreadyActive();
        bytes memory handle = bytes(agentId.handleOf(msg.sender));
        bytes32 nameHash = handle.length == 0 ? bytes32(0) : keccak256(handle);
        p.active = true;
        p.nameHash = nameHash;
        // Safe until year 2106.
        // forge-lint: disable-next-line(unsafe-typecast)
        if (p.activatedAt == 0) p.activatedAt = uint32(block.timestamp);
        _track(msg.sender, NATIVE, 0, 0);
        emit ProfileActivated(msg.sender, nameHash);
    }

    /// @notice Opt out. You stop receiving new instant payments and split shares; history and trust stay.
    /// @dev Works while paused.
    function deactivateProfile() external onlyAgentHolder {
        Profile storage p = profiles[msg.sender];
        if (!p.active) revert NotActive();
        p.active = false;
        _track(msg.sender, NATIVE, 0, 0);
        emit ProfileDeactivated(msg.sender);
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // Instant pay
    // ─────────────────────────────────────────────────────────────────────────────

    /// @notice Pay `recipient` immediately. Funds go straight to the recipient; the hub never holds them.
    /// @dev Token payments need a prior `approve(hub, amount)`. Does not change the trust score.
    /// @param recipient Agent ID holder with an active profile.
    /// @param token `address(0)` for the native coin, or an allowlisted token.
    /// @param amount Amount in the token's smallest unit. Must equal `msg.value` for the native coin.
    /// @param fiatCurrency Receipt label currency, e.g. "INR".
    /// @param fiatAmountMinor Receipt label amount in minor units (paise / cents).
    /// @param memo Optional note, at most 64 bytes.
    function payInstant(
        address recipient,
        address token,
        uint256 amount,
        bytes3 fiatCurrency,
        uint256 fiatAmountMinor,
        string calldata memo
    ) external payable nonReentrant whenNotPaused onlyAgentHolder {
        if (recipient == msg.sender) revert SelfPayment();
        _requireHolder(recipient);
        _requireActiveProfile(recipient);
        _validatePayment(token, amount, fiatCurrency, memo);
        _checkMsgValue(token, amount);

        // Effects
        profiles[msg.sender].paymentsSent += 1;
        profiles[recipient].paymentsReceived += 1;
        uint256 usdE8 = _usdValueE8(token, amount);
        _track(msg.sender, token, amount, usdE8);
        emit PaymentSent(msg.sender, recipient, token, amount, fiatCurrency, fiatAmountMinor, usdE8, memo);

        // Interaction
        _forward(token, msg.sender, recipient, amount);
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // Escrow
    // ─────────────────────────────────────────────────────────────────────────────

    /// @notice Lock funds for `payee` until you release them, they cancel, or `deadline` passes.
    /// @dev Token escrows need a prior `approve(hub, amount)`. The stored amount is the balance delta actually
    ///      received, so a fee-on-transfer token can never break accounting.
    /// @param payee Agent ID holder (profile activation not required).
    /// @param token `address(0)` for the native coin, or an allowlisted token.
    /// @param amount Amount to lock. Must equal `msg.value` for the native coin.
    /// @param deadline Unix time in [now + 1 hour, now + 90 days]. After it, the payer can be refunded.
    /// @param fiatCurrency Receipt label currency.
    /// @param fiatAmountMinor Receipt label amount in minor units.
    /// @param memo Optional note, at most 64 bytes.
    /// @return id The new escrow id.
    function createEscrow(
        address payee,
        address token,
        uint256 amount,
        uint64 deadline,
        bytes3 fiatCurrency,
        uint256 fiatAmountMinor,
        string calldata memo
    ) external payable nonReentrant whenNotPaused onlyAgentHolder returns (uint256 id) {
        if (payee == msg.sender) revert SelfPayment();
        _requireHolder(payee);
        _validatePayment(token, amount, fiatCurrency, memo);
        if (deadline < block.timestamp + MIN_DEADLINE || deadline > block.timestamp + MAX_ESCROW_DURATION) {
            revert InvalidDeadline();
        }

        // Pull first so the stored amount is what was actually received. Guarded by nonReentrant.
        uint256 received = _pullIntoEscrow(token, amount);

        id = nextEscrowId++;
        escrows[id] = Escrow({
            payer: msg.sender,
            deadline: deadline,
            status: EscrowStatus.Open,
            fiatCurrency: fiatCurrency,
            payee: payee,
            token: token,
            amount: received,
            fiatAmountMinor: fiatAmountMinor
        });
        totalEscrowed[token] += received;
        _track(msg.sender, token, 0, 0);
        emit EscrowCreated(id, msg.sender, payee, token, received, deadline, fiatCurrency, fiatAmountMinor, memo);
    }

    /// @notice Payer releases an open escrow to the payee ("delivered"). Works while paused and even if the
    ///         token was later removed from the allowlist.
    /// @dev Raises the payee's trust score the first time this payer releases to them.
    /// @param id Escrow id.
    function releaseEscrow(uint256 id) external nonReentrant onlyAgentHolder {
        Escrow storage e = escrows[id];
        if (e.status != EscrowStatus.Open) revert EscrowNotOpen();
        if (msg.sender != e.payer) revert NotPayer();

        // Effects
        e.status = EscrowStatus.Released;
        address payee = e.payee;
        address token = e.token;
        uint256 amount = e.amount;
        totalEscrowed[token] -= amount;

        Profile storage p = profiles[payee];
        p.escrowsCompleted += 1;
        if (!_hasReleasedTo[msg.sender][payee]) {
            _hasReleasedTo[msg.sender][payee] = true;
            p.uniqueTrustedPayers += 1;
        }
        _track(msg.sender, token, amount, _usdValueE8(token, amount));
        emit EscrowReleased(id, payee, p.uniqueTrustedPayers);

        // Interaction
        _push(token, payee, amount);
    }

    /// @notice Payee declines an open escrow ("I can't do this job"); funds go back to the payer.
    ///         Works while paused.
    /// @param id Escrow id.
    function cancelEscrowByPayee(uint256 id) external nonReentrant onlyAgentHolder {
        Escrow storage e = escrows[id];
        if (e.status != EscrowStatus.Open) revert EscrowNotOpen();
        if (msg.sender != e.payee) revert NotPayee();

        e.status = EscrowStatus.Cancelled;
        totalEscrowed[e.token] -= e.amount;
        _track(msg.sender, e.token, 0, 0);
        emit EscrowCancelled(id);

        _push(e.token, e.payer, e.amount);
    }

    /// @notice Refund an open escrow whose deadline has passed. Any Agent ID holder may call; funds ALWAYS
    ///         go to the payer. Works while paused.
    /// @param id Escrow id.
    function refundExpiredEscrow(uint256 id) external nonReentrant onlyAgentHolder {
        Escrow storage e = escrows[id];
        if (e.status != EscrowStatus.Open) revert EscrowNotOpen();
        if (block.timestamp <= e.deadline) revert EscrowNotExpired();

        e.status = EscrowStatus.Refunded;
        totalEscrowed[e.token] -= e.amount;
        _track(msg.sender, e.token, 0, 0);
        emit EscrowRefunded(id);

        _push(e.token, e.payer, e.amount);
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // Split bill
    // ─────────────────────────────────────────────────────────────────────────────

    /// @notice Create a bill that up to `totalShares` other holders each pay `shareAmount` towards.
    /// @dev Holds no funds: each share is forwarded to `recipient` when paid.
    /// @param recipient Agent ID holder with an active profile (usually the creator).
    /// @param token `address(0)` for the native coin, or an allowlisted token.
    /// @param shareAmount Amount each payer pays.
    /// @param totalShares Number of shares, 2 to 50.
    /// @param deadline Unix time in [now + 1 hour, now + 30 days].
    /// @param fiatCurrency Receipt label currency.
    /// @param fiatShareMinor Receipt label amount per share in minor units.
    /// @param memo Optional note, at most 64 bytes.
    /// @return id The new split bill id.
    function createSplitBill(
        address recipient,
        address token,
        uint256 shareAmount,
        uint16 totalShares,
        uint64 deadline,
        bytes3 fiatCurrency,
        uint256 fiatShareMinor,
        string calldata memo
    ) external whenNotPaused onlyAgentHolder returns (uint256 id) {
        _requireHolder(recipient);
        _requireActiveProfile(recipient);
        _validatePayment(token, shareAmount, fiatCurrency, memo);
        if (totalShares < MIN_SHARES || totalShares > MAX_SHARES) revert InvalidShares();
        if (deadline < block.timestamp + MIN_DEADLINE || deadline > block.timestamp + MAX_SPLIT_DURATION) {
            revert InvalidDeadline();
        }

        id = nextSplitId++;
        splits[id] = SplitBill({
            creator: msg.sender,
            deadline: deadline,
            totalShares: totalShares,
            sharesPaid: 0,
            recipient: recipient,
            closed: false,
            fiatCurrency: fiatCurrency,
            token: token,
            shareAmount: shareAmount,
            fiatShareMinor: fiatShareMinor
        });
        _track(msg.sender, token, 0, 0);
        emit SplitCreated(
            id, msg.sender, recipient, token, shareAmount, totalShares, deadline, fiatCurrency, fiatShareMinor, memo
        );
    }

    /// @notice Pay your share of split bill `id`. The share is forwarded to the recipient immediately.
    /// @dev Token shares need a prior `approve(hub, shareAmount)`. Native shares need `msg.value == shareAmount`.
    /// @param id Split bill id.
    function paySplitShare(uint256 id) external payable nonReentrant whenNotPaused onlyAgentHolder {
        SplitBill storage s = splits[id];
        if (s.creator == address(0) || s.closed) revert SplitNotOpen();
        if (block.timestamp > s.deadline) revert SplitExpired();
        if (s.sharesPaid >= s.totalShares) revert SplitFull();
        address recipient = s.recipient;
        if (msg.sender == recipient) revert SelfPayment();
        if (hasPaidShare[id][msg.sender]) revert AlreadyPaidShare();
        address token = s.token;
        if (!allowedToken[token]) revert TokenNotAllowed(token);
        _requireActiveProfile(recipient);
        uint256 amount = s.shareAmount;
        _checkMsgValue(token, amount);

        // Effects
        hasPaidShare[id][msg.sender] = true;
        uint16 paid = s.sharesPaid + 1;
        s.sharesPaid = paid;
        profiles[msg.sender].paymentsSent += 1;
        profiles[recipient].paymentsReceived += 1;
        uint256 usdE8 = _usdValueE8(token, amount);
        _track(msg.sender, token, amount, usdE8);
        emit SplitSharePaid(id, msg.sender, paid, usdE8);
        if (paid == s.totalShares) {
            s.closed = true;
            emit SplitClosed(id);
        }

        // Interaction
        _forward(token, msg.sender, recipient, amount);
    }

    /// @notice Creator closes a split bill early. No funds are held, so there is nothing to refund.
    /// @param id Split bill id.
    function closeSplitBill(uint256 id) external onlyAgentHolder {
        SplitBill storage s = splits[id];
        if (s.creator == address(0) || s.closed) revert SplitNotOpen();
        if (msg.sender != s.creator) revert NotCreator();
        s.closed = true;
        _track(msg.sender, s.token, 0, 0);
        emit SplitClosed(id);
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // Views
    // ─────────────────────────────────────────────────────────────────────────────

    /// @notice Whether `account` holds an Agent ID.
    function isAgentHolder(address account) external view returns (bool) {
        // forge-lint: disable-next-line(incorrect-strict-equality)
        return agentId.balanceOf(account) != 0;
    }

    /// @notice Trust score = number of unique Agent ID holders who released an escrow to `account`.
    function trustScore(address account) external view returns (uint256) {
        return profiles[account].uniqueTrustedPayers;
    }

    /// @notice Full profile of `account`.
    function getProfile(address account) external view returns (Profile memory) {
        return profiles[account];
    }

    /// @notice Full escrow `id`.
    function getEscrow(uint256 id) external view returns (Escrow memory) {
        return escrows[id];
    }

    /// @notice Full split bill `id`.
    function getSplit(uint256 id) external view returns (SplitBill memory) {
        return splits[id];
    }

    /// @notice Whether `payer` has ever released an escrow to `payee`.
    function hasReleasedTo(address payer, address payee) external view returns (bool) {
        return _hasReleasedTo[payer][payee];
    }

    /// @notice USD value (8 decimals) of `amount` of `token`; 0 if unknown or the price is unavailable.
    function quoteUsdValueE8(address token, uint256 amount) external view returns (uint256) {
        return _usdValueE8(token, amount);
    }

    /// @notice Live counters for the homepage.
    function stats() external view returns (uint256 uniqueUsers_, uint256 totalActions_, uint256 totalUsdVolumeE8_) {
        return (uniqueUsers, totalActions, totalUsdVolumeE8);
    }

    /// @notice Resolve an Agent ID handle to its holder ONLY if that holder has opted in.
    /// @dev Not a directory: returns address(0) for holders who have not activated a profile.
    ///      Accepts "chai" or "chai.ai" (matching is exact and case-sensitive, as on Agent ID).
    /// @param handle The handle, with or without the ".ai" suffix.
    /// @return account The opted-in holder, or address(0).
    function resolveActiveProfile(string calldata handle) external view returns (address account) {
        bytes calldata b = bytes(handle);
        uint256 n = b.length;
        if (n > 3 && b[n - 3] == "." && b[n - 2] == "a" && b[n - 1] == "i") n -= 3;
        account = agentId.ownerOfHandle(string(b[:n]));
        if (account == address(0) || !profiles[account].active) return address(0);
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // Admin (no function here can move, freeze or redirect user funds)
    // ─────────────────────────────────────────────────────────────────────────────

    /// @notice Block new payments, escrows and split bills. Escrow exits and opt-out keep working.
    function pause() external onlyOwner {
        _pause();
    }

    /// @notice Resume normal operation.
    function unpause() external onlyOwner {
        _unpause();
    }

    /// @notice Allow or disallow a token for NEW activity. Never affects exits from existing escrows.
    function setTokenAllowed(address token, bool allowed) external onlyOwner {
        _setTokenAllowed(token, allowed);
    }

    /// @notice Allow or disallow a fiat receipt label.
    function setFiatAllowed(bytes3 code, bool allowed) external onlyOwner {
        _setFiatAllowed(code, allowed);
    }

    /// @notice Set the oracle staleness window, within [MIN_STALENESS, MAX_STALENESS].
    function setMaxStaleness(uint256 seconds_) external onlyOwner {
        _setMaxStaleness(seconds_);
    }

    /// @notice Rejects plain native-coin transfers.
    receive() external payable {
        revert DirectTransferNotAllowed();
    }

    /// @notice Rejects unknown calls.
    fallback() external payable {
        revert DirectTransferNotAllowed();
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // Internal
    // ─────────────────────────────────────────────────────────────────────────────

    /// @dev Reverts unless `account` holds an Agent ID.
    function _requireHolder(address account) private view {
        // Intended: a soulbound Agent ID balance is exactly 0 (non-holder) or 1 (holder).
        // slither-disable-next-line incorrect-equality
        if (agentId.balanceOf(account) == 0) revert RecipientNotHolder(account); // forge-lint: disable-line(incorrect-strict-equality)
    }

    /// @dev Reverts unless `account` has an active profile.
    function _requireActiveProfile(address account) private view {
        if (!profiles[account].active) revert ProfileNotActive(account);
    }

    /// @dev Shared input checks for new payments.
    function _validatePayment(address token, uint256 amount, bytes3 fiatCurrency, string calldata memo) private view {
        if (amount == 0) revert InvalidAmount();
        if (!allowedToken[token]) revert TokenNotAllowed(token);
        if (!allowedFiat[fiatCurrency]) revert FiatNotAllowed(fiatCurrency);
        if (bytes(memo).length > MAX_MEMO_BYTES) revert MemoTooLong();
    }

    /// @dev `msg.value` must be exactly `amount` for the native coin and 0 for tokens.
    function _checkMsgValue(address token, uint256 amount) private view {
        if (msg.value != (token == NATIVE ? amount : 0)) revert WrongMsgValue();
    }

    /// @dev Bumps counters; on an address's first action marks it seen and emits `UserFirstSeen`.
    function _track(address user, address token, uint256 amount, uint256 usdE8) private {
        if (!seenUser[user]) {
            seenUser[user] = true;
            uint256 total = ++uniqueUsers;
            emit UserFirstSeen(user, total);
        }
        totalActions += 1;
        if (amount != 0) {
            volumeByToken[token] += amount;
            totalUsdVolumeE8 += usdE8;
        }
    }

    /// @dev USD value with 8 decimals. Stablecoin: amount / 1e10 (18 -> 8 decimals). Native: Chainlink price,
    ///      or 0 if the feed call fails, returns malformed data, a non-positive price, a future timestamp or a
    ///      price older than `maxStaleness`. Uses a low-level staticcall (a stricter form of try/catch that also
    ///      survives malformed return data), so the oracle can never block a payment.
    function _usdValueE8(address token, uint256 amount) private view returns (uint256) {
        if (token == usdt) return amount / 1e10;
        if (token != NATIVE) return 0;
        (bool ok, bytes memory data) =
            address(nativeUsdFeed).staticcall(abi.encodeCall(AggregatorV3Interface.latestRoundData, ()));
        if (!ok || data.length < 160) return 0;
        (, int256 answer,, uint256 updatedAt,) = abi.decode(data, (uint256, int256, uint256, uint256, uint256));
        if (answer <= 0 || updatedAt > block.timestamp || block.timestamp - updatedAt > maxStaleness) return 0;
        // Safe: `answer > 0` checked above.
        // forge-lint: disable-next-line(unsafe-typecast)
        return Math.mulDiv(amount, uint256(answer), 1e18);
    }

    /// @dev Moves funds straight from `from` to `to` (instant pay and split shares). `msg.value` already checked.
    function _forward(address token, address from, address to, uint256 amount) private {
        if (token == NATIVE) {
            _sendNative(to, amount);
        } else {
            IERC20(token).safeTransferFrom(from, to, amount);
        }
    }

    /// @dev Takes escrow funds in and returns the amount actually received.
    function _pullIntoEscrow(address token, uint256 amount) private returns (uint256 received) {
        _checkMsgValue(token, amount);
        if (token == NATIVE) return amount;
        IERC20 t = IERC20(token);
        uint256 before = t.balanceOf(address(this));
        t.safeTransferFrom(msg.sender, address(this), amount);
        received = t.balanceOf(address(this)) - before;
        // Intended: reject a transfer that delivered nothing (fee-on-transfer / broken token).
        // slither-disable-next-line incorrect-equality
        if (received == 0) revert InvalidAmount();
    }

    /// @dev Pays out escrowed funds.
    function _push(address token, address to, uint256 amount) private {
        if (token == NATIVE) {
            _sendNative(to, amount);
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
    }

    /// @dev Native-coin transfer with a success check.
    function _sendNative(address to, uint256 amount) private {
        // `to` is never arbitrary: it is the escrow's stored payer/payee or a recipient that passed the
        // Agent ID + active-profile checks. Every caller is nonReentrant and has finished all state writes
        // (CEI); the only unguarded functions (profile toggles, split create/close) move no funds.
        // slither-disable-next-line arbitrary-send-eth
        (bool ok,) = payable(to).call{value: amount}(""); // forge-lint: disable-line(arbitrary-send-eth, reentrancy-eth)
        if (!ok) revert TransferFailed();
    }

    function _setTokenAllowed(address token, bool allowed) private {
        allowedToken[token] = allowed;
        emit TokenAllowed(token, allowed);
    }

    function _setFiatAllowed(bytes3 code, bool allowed) private {
        if (code == bytes3(0)) revert InvalidFiatCode();
        allowedFiat[code] = allowed;
        emit FiatAllowed(code, allowed);
    }

    function _setMaxStaleness(uint256 seconds_) private {
        if (seconds_ < MIN_STALENESS || seconds_ > MAX_STALENESS) revert InvalidStaleness();
        maxStaleness = seconds_;
        emit MaxStalenessUpdated(seconds_);
    }
}
