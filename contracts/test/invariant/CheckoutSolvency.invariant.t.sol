// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {PulseCheckout} from "../../src/PulseCheckout.sol";
import {MockAgentID} from "../mocks/MockAgentID.sol";
import {MockERC20} from "../mocks/MockERC20.sol";
import {MockAggregator} from "../mocks/MockAggregator.sol";

/// @dev Drives PulseCheckout with random sequences of every action, across BNB and USDT.
contract CheckoutHandler is Test {
    PulseCheckout public c;
    MockERC20 public usdt;
    address public arbiter;
    address[] public buyers;
    address[] public helpers;

    /// Ghost: how many times each order reached a terminal payout (must be <= 1).
    mapping(uint256 => uint256) public terminalPayouts;
    uint256 public maxTerminalPayouts;
    /// Ghost: successful calls per action, so the campaign provably reaches every state (not just reverts).
    mapping(bytes32 => uint256) public ok;

    constructor(PulseCheckout c_, MockERC20 usdt_, address arbiter_, address[] memory buyers_, address[] memory helpers_) {
        c = c_;
        usdt = usdt_;
        arbiter = arbiter_;
        buyers = buyers_;
        helpers = helpers_;
    }

    /// @dev An order in status `want`, scanning from a random start; a random id if none (exercises reverts too).
    function _pick(uint256 seed, PulseCheckout.Status want) internal view returns (uint256) {
        uint256 n = c.orderCount();
        if (n == 0) return 1;
        uint256 start = seed % n;
        for (uint256 i; i < n; ++i) {
            uint256 id = ((start + i) % n) + 1;
            if (c.getOrder(id).status == want) return id;
        }
        return start + 1;
    }

    function _countTerminal(uint256 id, PulseCheckout.Status before) internal {
        PulseCheckout.Status s = c.getOrder(id).status;
        bool terminal = s == PulseCheckout.Status.COMPLETED || s == PulseCheckout.Status.CANCELLED
            || s == PulseCheckout.Status.REFUNDED;
        if (terminal && s != before) {
            uint256 n = ++terminalPayouts[id];
            if (n > maxTerminalPayouts) maxTerminalPayouts = n;
        }
    }

    function create(uint256 who, uint256 amount, uint256 fee, bool native, uint256 acceptDelay) external {
        address b = buyers[who % buyers.length];
        amount = bound(amount, 1e12, native ? 0.04 ether : 25 ether);
        fee = bound(fee, 0, amount / 5);
        uint64 acceptBy = uint64(block.timestamp + bound(acceptDelay, 5 minutes, 2 hours));
        vm.prank(b);
        ++ok["createOrder"];
        if (native) c.createOrder{value: amount + fee}(address(0), amount, fee, 1, bytes32("v"), acceptBy);
        else c.createOrder(address(usdt), amount, fee, 1, bytes32("v"), acceptBy);
    }

    function cancel(uint256 seed) external {
        uint256 id = _pick(seed, PulseCheckout.Status.OPEN);
        PulseCheckout.Order memory o = c.getOrder(id);
        vm.prank(o.buyer);
        try c.cancelOrder(id) {
            ++ok["cancelOrder"];
        } catch {}
        _countTerminal(id, o.status);
    }

    function expire(uint256 seed) external {
        uint256 id = _pick(seed, PulseCheckout.Status.OPEN);
        PulseCheckout.Status s = c.getOrder(id).status;
        try c.expireOrder(id) {
            ++ok["expireOrder"];
        } catch {}
        _countTerminal(id, s);
    }

    function accept(uint256 seed, uint256 who) external {
        uint256 id = _pick(seed, PulseCheckout.Status.OPEN);
        PulseCheckout.Order memory o = c.getOrder(id);
        address h = helpers[who % helpers.length];
        vm.prank(h);
        try c.accept{value: o.token == address(0) ? o.bond : 0}(id) {
            ++ok["accept"];
        } catch {}
    }

    function markPaid(uint256 seed) external {
        uint256 id = _pick(seed, PulseCheckout.Status.ACCEPTED);
        PulseCheckout.Order memory o = c.getOrder(id);
        vm.prank(o.helper);
        try c.markPaid(id, keccak256(abi.encode(id, "123456789012"))) {
            ++ok["markPaid"];
        } catch {}
    }

    function lapse(uint256 seed) external {
        uint256 id = _pick(seed, PulseCheckout.Status.ACCEPTED);
        PulseCheckout.Status s = c.getOrder(id).status;
        try c.lapse(id) {
            ++ok["lapse"];
        } catch {}
        _countTerminal(id, s);
    }

    function confirm(uint256 seed) external {
        uint256 id = _pick(seed, PulseCheckout.Status.PAID);
        PulseCheckout.Order memory o = c.getOrder(id);
        vm.prank(o.buyer);
        try c.confirm(id) {
            ++ok["confirm"];
        } catch {}
        _countTerminal(id, o.status);
    }

    function finalize(uint256 seed) external {
        uint256 id = _pick(seed, PulseCheckout.Status.PAID);
        PulseCheckout.Status s = c.getOrder(id).status;
        try c.finalize(id) {
            ++ok["finalize"];
        } catch {}
        _countTerminal(id, s);
    }

    function dispute(uint256 seed) external {
        uint256 id = _pick(seed, PulseCheckout.Status.PAID);
        PulseCheckout.Order memory o = c.getOrder(id);
        vm.prank(o.buyer);
        try c.dispute(id) {
            ++ok["dispute"];
        } catch {}
    }

    function resolve(uint256 seed, bool helperWins) external {
        uint256 id = _pick(seed, PulseCheckout.Status.DISPUTED);
        PulseCheckout.Status s = c.getOrder(id).status;
        vm.prank(arbiter);
        try c.resolve(id, helperWins) {
            ++ok["resolve"];
        } catch {}
        _countTerminal(id, s);
    }

    function resolveTimeout(uint256 seed) external {
        uint256 id = _pick(seed, PulseCheckout.Status.DISPUTED);
        PulseCheckout.Status s = c.getOrder(id).status;
        try c.resolveTimeout(id) {
            ++ok["resolveTimeout"];
        } catch {}
        _countTerminal(id, s);
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 10 minutes));
        // Keep the price fresh so BNB orders stay possible.
        MockAggregator(address(c.nativeUsdFeed())).setAnswer(600e8);
    }

    /// @dev Rare long jump so dispute timeouts (72 h) are reachable.
    function warpLong(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1 hours, 80 hours));
        // Keep the price fresh so BNB orders stay possible.
        MockAggregator(address(c.nativeUsdFeed())).setAnswer(600e8);
    }
}

contract CheckoutSolvencyInvariant is Test {
    PulseCheckout internal c;
    MockERC20 internal usdt;
    CheckoutHandler internal handler;
    address[] internal everyone;
    uint256 internal usdtSupply;
    uint256 internal nativeTotal;

    function setUp() public {
        vm.warp(1_800_000_000);
        MockAgentID agent = new MockAgentID();
        usdt = new MockERC20("Tether USD", "USDT");
        MockAggregator feed = new MockAggregator(600e8);
        address arbiter = makeAddr("arbiter");
        c = new PulseCheckout(address(agent), address(usdt), address(feed), 15 minutes, arbiter);

        address[] memory buyers = new address[](3);
        address[] memory helpers = new address[](2);
        buyers[0] = makeAddr("b0");
        buyers[1] = makeAddr("b1");
        buyers[2] = makeAddr("h0"); // a helper can also be a buyer
        helpers[0] = buyers[2];
        helpers[1] = makeAddr("h1");
        agent.mint(helpers[0], "h0");
        agent.mint(helpers[1], "h1");

        handler = new CheckoutHandler(c, usdt, arbiter, buyers, helpers);
        everyone = [buyers[0], buyers[1], helpers[0], helpers[1], arbiter];
        for (uint256 i; i < everyone.length; ++i) {
            vm.deal(everyone[i], 1_000 ether);
            usdt.mint(everyone[i], 1_000_000 ether);
            vm.prank(everyone[i]);
            usdt.approve(address(c), type(uint256).max);
        }
        for (uint256 i; i < helpers.length; ++i) {
            vm.prank(helpers[i]);
            c.registerHelper();
        }
        usdtSupply = usdt.totalSupply();
        nativeTotal = _nativeHeld();

        targetContract(address(handler));
    }

    function _nativeHeld() internal view returns (uint256 sum) {
        sum = address(c).balance;
        for (uint256 i; i < everyone.length; ++i) {
            sum += everyone[i].balance;
        }
    }

    /// @dev What each order should still hold, from its status alone.
    function _expectedLocked(address token) internal view returns (uint256 sum) {
        uint256 n = c.orderCount();
        for (uint256 id = 1; id <= n; ++id) {
            PulseCheckout.Order memory o = c.getOrder(id);
            if (o.token != token) continue;
            if (o.status == PulseCheckout.Status.OPEN) sum += o.amount + o.fee;
            else if (
                o.status == PulseCheckout.Status.ACCEPTED || o.status == PulseCheckout.Status.PAID
                    || o.status == PulseCheckout.Status.DISPUTED
            ) sum += o.amount + o.fee + o.bond;
        }
    }

    function invariant_balanceEqualsTotalLocked() public view {
        assertEq(address(c).balance, c.totalLocked(address(0)), "native");
        assertEq(usdt.balanceOf(address(c)), c.totalLocked(address(usdt)), "usdt");
    }

    function invariant_totalLockedMatchesOrders() public view {
        // No deferred payouts happen here (all EOAs), so totalLocked is exactly the live orders' funds.
        assertEq(c.totalLocked(address(0)), _expectedLocked(address(0)), "native books");
        assertEq(c.totalLocked(address(usdt)), _expectedLocked(address(usdt)), "usdt books");
    }

    function invariant_noValueCreated() public view {
        assertEq(usdt.totalSupply(), usdtSupply, "usdt minted?");
        assertEq(_nativeHeld(), nativeTotal, "bnb created or lost");
    }

    function invariant_noOrderPaysOutTwice() public view {
        assertLe(handler.maxTerminalPayouts(), 1);
    }

    /// @dev Proves the campaign reaches the interesting states instead of reverting everything.
    function afterInvariant() external view {
        string[10] memory fns = [
            "createOrder", "accept", "markPaid", "confirm", "finalize", "lapse", "dispute", "resolve",
            "resolveTimeout", "expireOrder"
        ];
        for (uint256 i; i < fns.length; ++i) {
            console2.log(fns[i], handler.ok(bytes32(bytes(fns[i]))));
        }
    }
}
