// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {PulseCheckout} from "../../src/PulseCheckout.sol";
import {CheckoutBase} from "./CheckoutBase.t.sol";

contract CheckoutAdminTest is CheckoutBase {
    bytes internal notOwner;

    function setUp() public override {
        super.setUp();
        notOwner = abi.encodeWithSignature("OwnableUnauthorizedAccount(address)", stranger);
    }

    function test_setBondBps_bounds() public {
        vm.startPrank(owner);
        vm.expectRevert(PulseCheckout.OutOfBounds.selector);
        c.setBondBps(1_999);
        vm.expectRevert(PulseCheckout.OutOfBounds.selector);
        c.setBondBps(10_001);
        vm.expectEmit(false, false, false, true, address(c));
        emit PulseCheckout.BondBpsUpdated(2_000);
        c.setBondBps(2_000);
        c.setBondBps(10_000);
        vm.stopPrank();
        assertEq(c.bondBps(), 10_000);
    }

    function test_setPayWindow_bounds() public {
        vm.startPrank(owner);
        vm.expectRevert(PulseCheckout.OutOfBounds.selector);
        c.setPayWindow(5 minutes - 1);
        vm.expectRevert(PulseCheckout.OutOfBounds.selector);
        c.setPayWindow(60 minutes + 1);
        vm.expectEmit(false, false, false, true, address(c));
        emit PulseCheckout.PayWindowUpdated(5 minutes);
        c.setPayWindow(5 minutes);
        c.setPayWindow(60 minutes);
        vm.stopPrank();
    }

    function test_setConfirmWindow_bounds() public {
        vm.startPrank(owner);
        vm.expectRevert(PulseCheckout.OutOfBounds.selector);
        c.setConfirmWindow(15 minutes - 1);
        vm.expectRevert(PulseCheckout.OutOfBounds.selector);
        c.setConfirmWindow(24 hours + 1);
        vm.expectEmit(false, false, false, true, address(c));
        emit PulseCheckout.ConfirmWindowUpdated(15 minutes);
        c.setConfirmWindow(15 minutes);
        c.setConfirmWindow(24 hours);
        vm.stopPrank();
    }

    function test_setLapsePenaltyBps_bounds() public {
        vm.startPrank(owner);
        vm.expectRevert(PulseCheckout.OutOfBounds.selector);
        c.setLapsePenaltyBps(2_001);
        vm.expectEmit(false, false, false, true, address(c));
        emit PulseCheckout.LapsePenaltyBpsUpdated(0);
        c.setLapsePenaltyBps(0);
        c.setLapsePenaltyBps(2_000);
        vm.stopPrank();
    }

    function test_setMaxOrderUsd_bounds() public {
        vm.startPrank(owner);
        vm.expectRevert(PulseCheckout.OutOfBounds.selector);
        c.setMaxOrderUsdE8(0);
        vm.expectRevert(PulseCheckout.OutOfBounds.selector);
        c.setMaxOrderUsdE8(200e8 + 1);
        vm.expectEmit(false, false, false, true, address(c));
        emit PulseCheckout.MaxOrderUsdUpdated(200e8);
        c.setMaxOrderUsdE8(200e8);
        vm.stopPrank();
    }

    function test_setMaxStaleness_bounds() public {
        vm.startPrank(owner);
        vm.expectRevert(PulseCheckout.OutOfBounds.selector);
        c.setMaxStaleness(1 minutes - 1);
        vm.expectRevert(PulseCheckout.OutOfBounds.selector);
        c.setMaxStaleness(24 hours + 1);
        vm.expectEmit(false, false, false, true, address(c));
        emit PulseCheckout.MaxStalenessUpdated(1 hours);
        c.setMaxStaleness(1 hours);
        vm.stopPrank();
    }

    function test_setArbiter() public {
        address next = makeAddr("arbiter2");
        vm.startPrank(owner);
        vm.expectRevert(PulseCheckout.InvalidAddress.selector);
        c.setArbiter(address(0));
        vm.expectEmit(true, false, false, false, address(c));
        emit PulseCheckout.ArbiterUpdated(next);
        c.setArbiter(next);
        vm.stopPrank();
        assertEq(c.arbiter(), next);

        uint256 id = _disputed();
        vm.prank(arbiter); // the old arbiter lost its power
        vm.expectRevert(PulseCheckout.NotArbiter.selector);
        c.resolve(id, true);
        vm.prank(next);
        c.resolve(id, true);
    }

    function test_everySetter_onlyOwner() public {
        vm.startPrank(stranger);
        vm.expectRevert(notOwner);
        c.setBondBps(5_000);
        vm.expectRevert(notOwner);
        c.setPayWindow(10 minutes);
        vm.expectRevert(notOwner);
        c.setConfirmWindow(30 minutes);
        vm.expectRevert(notOwner);
        c.setLapsePenaltyBps(500);
        vm.expectRevert(notOwner);
        c.setMaxOrderUsdE8(50e8);
        vm.expectRevert(notOwner);
        c.setMaxStaleness(1 hours);
        vm.expectRevert(notOwner);
        c.setArbiter(stranger);
        vm.expectRevert(notOwner);
        c.pause();
        vm.expectRevert(notOwner);
        c.unpause();
        vm.stopPrank();
        // The arbiter isn't an admin either.
        vm.prank(arbiter);
        vm.expectRevert(abi.encodeWithSignature("OwnableUnauthorizedAccount(address)", arbiter));
        c.setArbiter(arbiter);
    }

    function test_ownership_twoStep() public {
        address next = makeAddr("newOwner");
        vm.prank(owner);
        c.transferOwnership(next);
        assertEq(c.owner(), owner);
        assertEq(c.pendingOwner(), next);
        vm.prank(next);
        c.acceptOwnership();
        assertEq(c.owner(), next);
    }

    function test_pause_unpause() public {
        vm.prank(owner);
        c.pause();
        assertTrue(c.paused());
        vm.prank(owner);
        c.unpause();
        assertFalse(c.paused());
        _createUsdt();
    }

    /// @dev The owner can't move any order's funds: there is simply no function for it. Prove the balance is
    ///      unchanged after the owner calls every admin function with an order in each live state.
    function test_owner_cannotTouchFunds() public {
        _createUsdt();
        uint256 acc = _createUsdt();
        _accept(acc, alice);
        _paidUsdt();
        _disputed();
        uint256 locked = usdt.balanceOf(address(c));
        uint256 ownerBal = usdt.balanceOf(owner);
        vm.startPrank(owner);
        c.pause();
        c.setBondBps(2_000);
        c.setLapsePenaltyBps(2_000);
        c.setArbiter(owner);
        c.unpause();
        vm.stopPrank();
        assertEq(usdt.balanceOf(address(c)), locked);
        assertEq(usdt.balanceOf(owner), ownerBal);
        _assertSolvent();
    }

    function test_views_quoteUsd() public view {
        assertEq(c.quoteUsdValueE8(address(usdt), 20 ether), 20e8);
        assertEq(c.quoteUsdValueE8(NATIVE, 1 ether), 600e8);
        assertEq(c.quoteUsdValueE8(address(0xdead), 1 ether), 0);
    }

    function test_views_unknownOrderIsEmpty() public view {
        PulseCheckout.Order memory o = c.getOrder(42);
        assertEq(uint8(o.status), uint8(PulseCheckout.Status.NONE));
        assertEq(o.buyer, address(0));
    }
}

contract CheckoutFuzzTest is CheckoutBase {
    /// @dev Any amount under the cap, any bond bps, any windows: the happy path conserves value exactly.
    function testFuzz_happyPath_conservesValue(
        uint256 amount,
        uint256 fee,
        uint256 bondBps,
        uint256 payWindow,
        uint256 confirmWindow,
        bool native
    ) public {
        bondBps = bound(bondBps, 2_000, 10_000);
        payWindow = bound(payWindow, 5 minutes, 60 minutes);
        confirmWindow = bound(confirmWindow, 15 minutes, 24 hours);
        vm.startPrank(owner);
        c.setBondBps(bondBps);
        c.setPayWindow(payWindow);
        c.setConfirmWindow(confirmWindow);
        vm.stopPrank();

        address token = native ? NATIVE : address(usdt);
        // Cap: $25 -> 25 USDT, or 25/600 BNB.
        uint256 maxAmount = native ? (25 ether * 1e8) / uint256(PRICE) : 25 ether;
        amount = bound(amount, 1e12, maxAmount);
        fee = bound(fee, 0, amount / 5);

        vm.prank(buyer);
        uint256 id = c.createOrder{value: native ? amount + fee : 0}(token, amount, fee, FIAT, COMMIT, _acceptBy());
        uint256 bond = (amount * bondBps) / 10_000;
        assertEq(c.getOrder(id).bond, bond);
        _accept(id, alice);
        _markPaid(id, alice);
        assertEq(c.getOrder(id).confirmBy, block.timestamp + confirmWindow);

        uint256 before = native ? alice.balance : usdt.balanceOf(alice);
        vm.warp(block.timestamp + confirmWindow + 1);
        c.finalize(id);
        uint256 afterBal = native ? alice.balance : usdt.balanceOf(alice);
        assertEq(afterBal - before, amount + fee + bond);
        assertEq(c.totalLocked(token), 0);
        _assertSolvent();
    }

    /// @dev The fee rule is exactly fee <= amount / 2 (as a real number), for any amount and fee.
    function testFuzz_feeCap(uint256 amount, uint256 fee) public {
        amount = bound(amount, 1e12, 25 ether);
        fee = bound(fee, 0, amount);
        bool allowed = fee * 2 <= amount;
        vm.prank(buyer);
        if (!allowed) vm.expectRevert(PulseCheckout.InvalidFee.selector);
        c.createOrder(address(usdt), amount, fee, FIAT, COMMIT, _acceptBy());
        if (allowed) {
            assertEq(c.getOrder(c.orderCount()).fee, fee);
            _assertSolvent();
        }
    }

    /// @dev Fees near the cap still conserve value through to the helper's payout.
    function testFuzz_feeAtCap_happyPath(uint256 amount) public {
        amount = bound(amount, 1e12, 25 ether);
        uint256 fee = amount / 2;
        vm.prank(buyer);
        uint256 id = c.createOrder(address(usdt), amount, fee, FIAT, COMMIT, _acceptBy());
        _accept(id, alice);
        _markPaid(id, alice);
        uint256 before = usdt.balanceOf(alice);
        vm.prank(buyer);
        c.confirm(id);
        assertEq(usdt.balanceOf(alice) - before, amount + fee + amount);
        _assertSolvent();
    }

    /// @dev Lapse always splits the bond exactly, for any penalty.
    function testFuzz_lapse_splitsBondExactly(uint256 amount, uint256 penaltyBps, bool reopen) public {
        penaltyBps = bound(penaltyBps, 0, 2_000);
        amount = bound(amount, 1e12, 25 ether);
        vm.prank(owner);
        c.setLapsePenaltyBps(penaltyBps);
        uint64 acceptBy = uint64(block.timestamp + (reopen ? 2 hours : 10 minutes));
        vm.prank(buyer);
        uint256 id = c.createOrder(address(usdt), amount, 0, FIAT, COMMIT, acceptBy);
        _accept(id, alice);
        uint256 b0 = usdt.balanceOf(buyer);
        uint256 h0 = usdt.balanceOf(alice);
        vm.warp(block.timestamp + 15 minutes + 1);
        c.lapse(id);
        uint256 toBuyer = usdt.balanceOf(buyer) - b0;
        uint256 toHelper = usdt.balanceOf(alice) - h0;
        uint256 penalty = (amount * penaltyBps) / 10_000;
        assertEq(toHelper, amount - penalty);
        assertEq(toBuyer, penalty + (reopen ? 0 : amount));
        _assertStatus(id, reopen ? PulseCheckout.Status.OPEN : PulseCheckout.Status.CANCELLED);
        _assertSolvent();
    }

    /// @dev Whatever the arbiter decides, exactly amount + fee + bond leaves the contract, to buyer or helper only.
    function testFuzz_resolve_onlyPartiesPaid(bool helperWins, uint256 amount) public {
        amount = bound(amount, 1e12, 25 ether);
        vm.prank(buyer);
        uint256 id = c.createOrder(address(usdt), amount, amount / 50, FIAT, COMMIT, _acceptBy());
        _accept(id, alice);
        _markPaid(id, alice);
        vm.prank(buyer);
        c.dispute(id);
        uint256 locked = usdt.balanceOf(address(c));
        uint256 b0 = usdt.balanceOf(buyer);
        uint256 h0 = usdt.balanceOf(alice);
        uint256 a0 = usdt.balanceOf(arbiter);
        vm.prank(arbiter);
        c.resolve(id, helperWins);
        uint256 paid = (usdt.balanceOf(buyer) - b0) + (usdt.balanceOf(alice) - h0);
        assertEq(paid, locked);
        assertEq(usdt.balanceOf(arbiter), a0);
        _assertSolvent();
    }

    /// @dev Random clock jumps: every action is either allowed or reverts, never leaves the books unbalanced.
    function testFuzz_timeBoundaries(uint256 jump1, uint256 jump2, uint256 jump3) public {
        uint256 id = _createUsdt();
        vm.warp(block.timestamp + bound(jump1, 0, 1 hours));
        if (block.timestamp <= c.getOrder(id).acceptBy) {
            _accept(id, alice);
            vm.warp(block.timestamp + bound(jump2, 0, 1 hours));
            if (block.timestamp <= c.getOrder(id).payBy) {
                _markPaid(id, alice);
                vm.warp(block.timestamp + bound(jump3, 0, 3 hours));
                if (block.timestamp <= c.getOrder(id).confirmBy) {
                    vm.prank(buyer);
                    c.dispute(id);
                } else {
                    c.finalize(id);
                }
            } else {
                c.lapse(id);
            }
        } else {
            c.expireOrder(id);
        }
        _assertSolvent();
    }
}
