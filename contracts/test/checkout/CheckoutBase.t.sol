// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {PulseCheckout} from "../../src/PulseCheckout.sol";
import {MockAgentID} from "../mocks/MockAgentID.sol";
import {MockERC20} from "../mocks/MockERC20.sol";
import {MockAggregator} from "../mocks/MockAggregator.sol";

/// @dev Shared fixture for PulseCheckout. Helpers alice + bob hold Agent IDs and are registered; carol holds one but
///      isn't registered; buyer and buyer2 are plain wallets with no Agent ID (the phone-buyer case).
abstract contract CheckoutBase is Test {
    PulseCheckout internal c;
    MockAgentID internal agent;
    MockERC20 internal usdt;
    MockAggregator internal feed;

    address internal owner = makeAddr("owner");
    address internal arbiter = makeAddr("arbiter");
    address internal buyer = makeAddr("buyer");
    address internal buyer2 = makeAddr("buyer2");
    address internal alice = makeAddr("alice"); // registered helper
    address internal bob = makeAddr("bob"); // registered helper
    address internal carol = makeAddr("carol"); // Agent ID, not registered
    address internal stranger = makeAddr("stranger");

    address internal constant NATIVE = address(0);
    int256 internal constant PRICE = 600e8; // $600 / BNB
    uint256 internal constant STALENESS = 15 minutes;

    // A ₹1,700 order in USDT ($20) and in BNB (0.03 BNB = $18).
    uint256 internal constant U_AMOUNT = 20 ether;
    uint256 internal constant U_FEE = 0.4 ether;
    uint256 internal constant N_AMOUNT = 0.03 ether;
    uint256 internal constant N_FEE = 0.0006 ether;
    uint64 internal constant FIAT = 170_000; // ₹1,700.00 in paise
    bytes32 internal constant COMMIT = keccak256(abi.encode(bytes32("salt"), "shop@okaxis"));
    string internal constant UTR = "412345678901";

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        agent = new MockAgentID();
        usdt = new MockERC20("Tether USD", "USDT");
        feed = new MockAggregator(PRICE);
        vm.prank(owner);
        c = new PulseCheckout(address(agent), address(usdt), address(feed), STALENESS, arbiter);

        agent.mint(alice, "alice");
        agent.mint(bob, "bob");
        agent.mint(carol, "carol");
        vm.prank(alice);
        c.registerHelper();
        vm.prank(bob);
        c.registerHelper();

        address[6] memory users = [buyer, buyer2, alice, bob, carol, stranger];
        for (uint256 i; i < users.length; ++i) {
            vm.deal(users[i], 100 ether);
            usdt.mint(users[i], 10_000 ether);
            vm.prank(users[i]);
            usdt.approve(address(c), type(uint256).max);
        }
    }

    // ── helpers ──────────────────────────────────────────────────────────────────

    function _acceptBy() internal view returns (uint64) {
        return uint64(block.timestamp + 30 minutes);
    }

    function _createUsdt() internal returns (uint256 id) {
        vm.prank(buyer);
        id = c.createOrder(address(usdt), U_AMOUNT, U_FEE, FIAT, COMMIT, _acceptBy());
    }

    function _createNative() internal returns (uint256 id) {
        vm.prank(buyer);
        id = c.createOrder{value: N_AMOUNT + N_FEE}(NATIVE, N_AMOUNT, N_FEE, FIAT, COMMIT, _acceptBy());
    }

    function _accept(uint256 id, address helper) internal {
        PulseCheckout.Order memory o = c.getOrder(id);
        vm.prank(helper);
        if (o.token == NATIVE) c.accept{value: o.bond}(id);
        else c.accept(id);
    }

    function _utrHash(uint256 id) internal pure returns (bytes32) {
        return keccak256(abi.encode(id, UTR));
    }

    function _markPaid(uint256 id, address helper) internal {
        vm.prank(helper);
        c.markPaid(id, _utrHash(id));
    }

    function _paidUsdt() internal returns (uint256 id) {
        id = _createUsdt();
        _accept(id, alice);
        _markPaid(id, alice);
    }

    function _paidNative() internal returns (uint256 id) {
        id = _createNative();
        _accept(id, alice);
        _markPaid(id, alice);
    }

    function _disputed() internal returns (uint256 id) {
        id = _paidUsdt();
        vm.prank(buyer);
        c.dispute(id);
    }

    function _status(uint256 id) internal view returns (PulseCheckout.Status) {
        return c.getOrder(id).status;
    }

    function _assertStatus(uint256 id, PulseCheckout.Status s) internal view {
        assertEq(uint8(_status(id)), uint8(s), "status");
    }

    function _wrongStatus(PulseCheckout.Status actual) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(PulseCheckout.WrongStatus.selector, actual);
    }

    function _assertSolvent() internal view {
        assertEq(address(c).balance, c.totalLocked(NATIVE), "native solvency");
        assertEq(usdt.balanceOf(address(c)), c.totalLocked(address(usdt)), "usdt solvency");
    }
}

/// @dev A buyer that is a contract, with a configurable hostile receive().
contract HostileBuyer {
    enum Mode {
        ACCEPT,
        REJECT,
        BURN_GAS,
        RETURN_BOMB,
        REENTER
    }

    PulseCheckout internal immutable c;
    Mode public mode;
    uint256 public reenterId;

    constructor(PulseCheckout c_) payable {
        c = c_;
    }

    function setMode(Mode m, uint256 id) external {
        mode = m;
        reenterId = id;
    }

    function create(uint256 amount, uint256 fee, bytes32 commit, uint64 acceptBy) external returns (uint256) {
        return c.createOrder{value: amount + fee}(address(0), amount, fee, 1, commit, acceptBy);
    }

    function cancel(uint256 id) external {
        c.cancelOrder(id);
    }

    function claim() external {
        c.claim(address(0));
    }

    receive() external payable {
        Mode m = mode;
        if (m == Mode.REJECT) revert("no thanks");
        if (m == Mode.BURN_GAS) {
            while (true) {}
        }
        if (m == Mode.RETURN_BOMB) {
            assembly {
                return(0, 60000)
            }
        }
        if (m == Mode.REENTER) c.expireOrder(reenterId);
    }
}
