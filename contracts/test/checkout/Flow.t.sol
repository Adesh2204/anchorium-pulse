// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {PulseCheckout} from "../../src/PulseCheckout.sol";
import {CheckoutBase, HostileBuyer} from "./CheckoutBase.t.sol";

contract CheckoutAcceptTest is CheckoutBase {
    function test_accept_usdt_locksBond() public {
        uint256 id = _createUsdt();
        uint256 before = usdt.balanceOf(alice);
        vm.expectEmit(true, true, true, true, address(c));
        emit PulseCheckout.OrderAccepted(id, buyer, alice, U_AMOUNT, uint64(block.timestamp + 15 minutes));
        _accept(id, alice);
        PulseCheckout.Order memory o = c.getOrder(id);
        assertEq(o.helper, alice);
        assertEq(o.payBy, block.timestamp + 15 minutes);
        _assertStatus(id, PulseCheckout.Status.ACCEPTED);
        assertEq(usdt.balanceOf(alice), before - U_AMOUNT);
        assertEq(c.totalLocked(address(usdt)), 2 * U_AMOUNT + U_FEE);
        _assertSolvent();
    }

    function test_accept_native_locksBond() public {
        uint256 id = _createNative();
        uint256 before = alice.balance;
        _accept(id, alice);
        assertEq(alice.balance, before - N_AMOUNT);
        _assertSolvent();
    }

    function test_accept_revertsOnWrongMsgValue() public {
        uint256 id = _createNative();
        vm.prank(alice);
        vm.expectRevert(PulseCheckout.WrongMsgValue.selector);
        c.accept{value: N_AMOUNT - 1}(id);
        uint256 uid = _createUsdt();
        vm.prank(alice);
        vm.expectRevert(PulseCheckout.WrongMsgValue.selector);
        c.accept{value: 1}(uid);
    }

    function test_accept_revertsIfNotRegistered() public {
        uint256 id = _createUsdt();
        vm.prank(carol); // holds an Agent ID but never opted in
        vm.expectRevert(PulseCheckout.NotRegistered.selector);
        c.accept(id);
        vm.prank(stranger);
        vm.expectRevert(PulseCheckout.NotRegistered.selector);
        c.accept(id);
    }

    function test_accept_revertsIfAgentIdGone() public {
        uint256 id = _createUsdt();
        // Simulate the registry forgetting the holder (e.g. a burn on the real contract).
        vm.mockCall(address(agent), abi.encodeWithSignature("balanceOf(address)", alice), abi.encode(uint256(0)));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PulseCheckout.NotAgentIdHolder.selector, alice));
        c.accept(id);
    }

    function test_accept_revertsOnSelfAccept() public {
        vm.prank(alice);
        uint256 id = c.createOrder(address(usdt), U_AMOUNT, U_FEE, FIAT, COMMIT, _acceptBy());
        vm.prank(alice);
        vm.expectRevert(PulseCheckout.SelfAccept.selector);
        c.accept(id);
    }

    function test_accept_boundary() public {
        uint256 id = _createUsdt();
        vm.warp(c.getOrder(id).acceptBy + 1);
        vm.prank(alice);
        vm.expectRevert(PulseCheckout.TooLate.selector);
        c.accept(id);
        vm.warp(c.getOrder(id).acceptBy);
        _accept(id, alice);
    }

    function test_accept_raceSecondHelperLoses() public {
        uint256 id = _createUsdt();
        _accept(id, alice);
        vm.prank(bob);
        vm.expectRevert(_wrongStatus(PulseCheckout.Status.ACCEPTED));
        c.accept(id);
    }

    function test_accept_revertsWhenPaused() public {
        uint256 id = _createUsdt();
        vm.prank(owner);
        c.pause();
        vm.prank(alice);
        vm.expectRevert(bytes4(keccak256("EnforcedPause()")));
        c.accept(id);
    }

    function test_accept_unregisteredHelperKeepsActiveOrder() public {
        uint256 id = _createUsdt();
        _accept(id, alice);
        vm.prank(alice);
        c.unregisterHelper();
        _markPaid(id, alice);
        vm.prank(buyer);
        c.confirm(id);
        _assertStatus(id, PulseCheckout.Status.COMPLETED);
    }
}

contract CheckoutMarkPaidTest is CheckoutBase {
    function test_markPaid() public {
        uint256 id = _createUsdt();
        _accept(id, alice);
        vm.expectEmit(true, true, true, true, address(c));
        emit PulseCheckout.OrderPaid(id, buyer, alice, _utrHash(id), uint64(block.timestamp + 60 minutes));
        _markPaid(id, alice);
        PulseCheckout.Order memory o = c.getOrder(id);
        assertEq(o.utrHash, _utrHash(id));
        assertEq(o.confirmBy, block.timestamp + 60 minutes);
        _assertStatus(id, PulseCheckout.Status.PAID);
    }

    function test_markPaid_revertsIfNotHelper() public {
        uint256 id = _createUsdt();
        _accept(id, alice);
        vm.prank(bob);
        vm.expectRevert(PulseCheckout.NotHelper.selector);
        c.markPaid(id, _utrHash(id));
        vm.prank(buyer);
        vm.expectRevert(PulseCheckout.NotHelper.selector);
        c.markPaid(id, _utrHash(id));
    }

    function test_markPaid_revertsOnZeroUtr() public {
        uint256 id = _createUsdt();
        _accept(id, alice);
        vm.prank(alice);
        vm.expectRevert(PulseCheckout.InvalidUtr.selector);
        c.markPaid(id, bytes32(0));
    }

    function test_markPaid_boundary() public {
        uint256 id = _createUsdt();
        _accept(id, alice);
        uint64 payBy = c.getOrder(id).payBy;
        vm.warp(payBy + 1);
        vm.prank(alice);
        vm.expectRevert(PulseCheckout.TooLate.selector);
        c.markPaid(id, _utrHash(id));
        vm.warp(payBy);
        _markPaid(id, alice);
    }

    function test_markPaid_revertsIfOpen() public {
        uint256 id = _createUsdt();
        vm.prank(alice);
        vm.expectRevert(_wrongStatus(PulseCheckout.Status.OPEN));
        c.markPaid(id, _utrHash(id));
    }

    function test_markPaid_worksWhilePaused() public {
        uint256 id = _createUsdt();
        _accept(id, alice);
        vm.prank(owner);
        c.pause();
        _markPaid(id, alice);
    }
}

contract CheckoutLapseTest is CheckoutBase {
    function test_lapse_reopens() public {
        uint256 id = _createUsdt();
        _accept(id, alice);
        uint64 payBy = c.getOrder(id).payBy;
        vm.warp(payBy);
        vm.expectRevert(PulseCheckout.TooEarly.selector);
        c.lapse(id);
        vm.warp(payBy + 1);

        uint256 buyerBefore = usdt.balanceOf(buyer);
        uint256 aliceBefore = usdt.balanceOf(alice);
        uint256 penalty = U_AMOUNT / 10;
        vm.expectEmit(true, true, true, true, address(c));
        emit PulseCheckout.OrderLapsed(id, buyer, alice, penalty, true);
        vm.prank(stranger);
        c.lapse(id);

        assertEq(usdt.balanceOf(buyer), buyerBefore + penalty);
        assertEq(usdt.balanceOf(alice), aliceBefore + U_AMOUNT - penalty);
        PulseCheckout.Order memory o = c.getOrder(id);
        assertEq(o.helper, address(0));
        assertEq(o.payBy, 0);
        _assertStatus(id, PulseCheckout.Status.OPEN);
        assertTrue(c.lapsedBy(id, alice));
        assertEq(c.totalLocked(address(usdt)), U_AMOUNT + U_FEE);
        _assertSolvent();
    }

    function test_lapse_thenSecondHelperCompletes() public {
        uint256 id = _createUsdt();
        _accept(id, alice);
        vm.warp(block.timestamp + 15 minutes + 1);
        c.lapse(id);

        vm.prank(alice);
        vm.expectRevert(PulseCheckout.LapsedBefore.selector);
        c.accept(id);

        _accept(id, bob);
        _markPaid(id, bob);
        uint256 bobBefore = usdt.balanceOf(bob);
        vm.prank(buyer);
        c.confirm(id);
        assertEq(usdt.balanceOf(bob), bobBefore + 2 * U_AMOUNT + U_FEE);
        _assertSolvent();
        assertEq(c.totalLocked(address(usdt)), 0);
    }

    function test_lapse_refundsWhenAcceptWindowPassed() public {
        vm.prank(buyer);
        uint256 id = c.createOrder(address(usdt), U_AMOUNT, U_FEE, FIAT, COMMIT, uint64(block.timestamp + 10 minutes));
        _accept(id, alice);
        vm.warp(block.timestamp + 15 minutes + 1); // past payBy AND past acceptBy
        uint256 buyerBefore = usdt.balanceOf(buyer);
        uint256 penalty = U_AMOUNT / 10;
        vm.expectEmit(true, true, true, true, address(c));
        emit PulseCheckout.OrderLapsed(id, buyer, alice, penalty, false);
        vm.expectEmit(true, true, true, true, address(c));
        emit PulseCheckout.OrderCancelled(id, buyer, alice, PulseCheckout.CancelReason.LAPSED);
        c.lapse(id);
        assertEq(usdt.balanceOf(buyer), buyerBefore + U_AMOUNT + U_FEE + penalty);
        _assertStatus(id, PulseCheckout.Status.CANCELLED);
        assertEq(c.totalLocked(address(usdt)), 0);
        _assertSolvent();
    }

    function test_lapse_native_zeroPenalty() public {
        vm.prank(owner);
        c.setLapsePenaltyBps(0);
        uint256 id = _createNative();
        _accept(id, alice);
        vm.warp(block.timestamp + 16 minutes);
        uint256 aliceBefore = alice.balance;
        c.lapse(id);
        assertEq(alice.balance, aliceBefore + N_AMOUNT);
        _assertSolvent();
    }

    function test_lapse_revertsIfNotAccepted() public {
        uint256 id = _paidUsdt();
        vm.warp(block.timestamp + 1 days);
        vm.expectRevert(_wrongStatus(PulseCheckout.Status.PAID));
        c.lapse(id);
    }

    function test_lapse_worksWhilePaused() public {
        uint256 id = _createUsdt();
        _accept(id, alice);
        vm.prank(owner);
        c.pause();
        vm.warp(block.timestamp + 16 minutes);
        c.lapse(id);
    }
}

contract CheckoutConfirmFinalizeTest is CheckoutBase {
    function test_confirm_paysHelper() public {
        uint256 id = _paidUsdt();
        uint256 before = usdt.balanceOf(alice);
        uint256 payout = 2 * U_AMOUNT + U_FEE;
        vm.expectEmit(true, true, true, true, address(c));
        emit PulseCheckout.OrderCompleted(id, buyer, alice, payout, PulseCheckout.CompletedBy.BUYER_CONFIRM);
        vm.prank(buyer);
        c.confirm(id);
        assertEq(usdt.balanceOf(alice), before + payout);
        _assertStatus(id, PulseCheckout.Status.COMPLETED);
        (, uint256 done,,) = c.helperStats(alice);
        assertEq(done, 1);
        (, uint256 completed,, uint256 helpers, uint256 vol) = c.stats();
        assertEq(completed, 1);
        assertEq(helpers, 1);
        assertEq(vol, 20e8);
        assertEq(c.totalLocked(address(usdt)), 0);
        _assertSolvent();
    }

    function test_confirm_native() public {
        uint256 id = _paidNative();
        uint256 before = alice.balance;
        vm.prank(buyer);
        c.confirm(id);
        assertEq(alice.balance, before + 2 * N_AMOUNT + N_FEE);
        _assertSolvent();
    }

    function test_confirm_stillWorksAfterConfirmBy() public {
        uint256 id = _paidUsdt();
        vm.warp(block.timestamp + 2 hours);
        vm.prank(buyer);
        c.confirm(id);
    }

    function test_confirm_revertsIfNotBuyer() public {
        uint256 id = _paidUsdt();
        vm.prank(alice);
        vm.expectRevert(PulseCheckout.NotBuyer.selector);
        c.confirm(id);
    }

    function test_confirm_revertsIfNotPaid() public {
        uint256 id = _createUsdt();
        _accept(id, alice);
        vm.prank(buyer);
        vm.expectRevert(_wrongStatus(PulseCheckout.Status.ACCEPTED));
        c.confirm(id);
    }

    function test_confirm_cannotPayTwice() public {
        uint256 id = _paidUsdt();
        vm.prank(buyer);
        c.confirm(id);
        vm.prank(buyer);
        vm.expectRevert(_wrongStatus(PulseCheckout.Status.COMPLETED));
        c.confirm(id);
        vm.warp(block.timestamp + 2 hours);
        vm.expectRevert(_wrongStatus(PulseCheckout.Status.COMPLETED));
        c.finalize(id);
    }

    function test_finalize_boundary() public {
        uint256 id = _paidUsdt();
        uint64 confirmBy = c.getOrder(id).confirmBy;
        vm.warp(confirmBy);
        vm.expectRevert(PulseCheckout.TooEarly.selector);
        c.finalize(id);
        vm.warp(confirmBy + 1);
        vm.expectEmit(true, true, true, false, address(c));
        emit PulseCheckout.OrderCompleted(id, buyer, alice, 0, PulseCheckout.CompletedBy.FINALIZE);
        vm.prank(stranger);
        c.finalize(id);
        _assertStatus(id, PulseCheckout.Status.COMPLETED);
        _assertSolvent();
    }

    function test_completedCount_uniqueHelpers() public {
        uint256 a = _paidUsdt();
        vm.prank(buyer);
        c.confirm(a);
        uint256 b = _paidNative();
        vm.prank(buyer);
        c.confirm(b);
        (, uint256 done,,) = c.helperStats(alice);
        assertEq(done, 2);
        (,,, uint256 helpers, uint256 vol) = c.stats();
        assertEq(helpers, 1);
        assertEq(vol, 38e8);
    }

    function test_confirmAndFinalize_workWhilePaused() public {
        uint256 a = _paidUsdt();
        uint256 b = _paidUsdt();
        vm.prank(owner);
        c.pause();
        vm.prank(buyer);
        c.confirm(a);
        vm.warp(block.timestamp + 61 minutes);
        c.finalize(b);
    }
}

contract CheckoutDisputeTest is CheckoutBase {
    function test_dispute() public {
        uint256 id = _paidUsdt();
        vm.expectEmit(true, true, true, true, address(c));
        emit PulseCheckout.OrderDisputed(id, buyer, alice, uint64(block.timestamp + 72 hours));
        vm.prank(buyer);
        c.dispute(id);
        _assertStatus(id, PulseCheckout.Status.DISPUTED);
        assertEq(c.getOrder(id).resolveBy, block.timestamp + 72 hours);
        // A disputed order can't be finalized or confirmed.
        vm.warp(block.timestamp + 2 hours);
        vm.expectRevert(_wrongStatus(PulseCheckout.Status.DISPUTED));
        c.finalize(id);
        vm.prank(buyer);
        vm.expectRevert(_wrongStatus(PulseCheckout.Status.DISPUTED));
        c.confirm(id);
    }

    function test_dispute_boundary() public {
        uint256 id = _paidUsdt();
        uint64 confirmBy = c.getOrder(id).confirmBy;
        vm.warp(confirmBy + 1);
        vm.prank(buyer);
        vm.expectRevert(PulseCheckout.TooLate.selector);
        c.dispute(id);
        vm.warp(confirmBy);
        vm.prank(buyer);
        c.dispute(id);
    }

    function test_dispute_revertsIfNotBuyer() public {
        uint256 id = _paidUsdt();
        vm.prank(alice);
        vm.expectRevert(PulseCheckout.NotBuyer.selector);
        c.dispute(id);
    }

    function test_dispute_revertsIfNotPaid() public {
        uint256 id = _createUsdt();
        _accept(id, alice);
        vm.prank(buyer);
        vm.expectRevert(_wrongStatus(PulseCheckout.Status.ACCEPTED));
        c.dispute(id);
    }

    function test_resolve_helperWins() public {
        uint256 id = _disputed();
        uint256 before = usdt.balanceOf(alice);
        vm.expectEmit(true, true, true, true, address(c));
        emit PulseCheckout.OrderCompleted(id, buyer, alice, 2 * U_AMOUNT + U_FEE, PulseCheckout.CompletedBy.ARBITER);
        vm.prank(arbiter);
        c.resolve(id, true);
        assertEq(usdt.balanceOf(alice), before + 2 * U_AMOUNT + U_FEE);
        _assertStatus(id, PulseCheckout.Status.COMPLETED);
        (, uint256 done, uint256 lost,) = c.helperStats(alice);
        assertEq(done, 1);
        assertEq(lost, 0);
        _assertSolvent();
    }

    function test_resolve_buyerWins_getsWholeBond() public {
        uint256 id = _disputed();
        uint256 before = usdt.balanceOf(buyer);
        uint256 toBuyer = 2 * U_AMOUNT + U_FEE;
        vm.expectEmit(true, true, true, true, address(c));
        emit PulseCheckout.OrderRefunded(id, buyer, alice, toBuyer, true);
        vm.prank(arbiter);
        c.resolve(id, false);
        assertEq(usdt.balanceOf(buyer), before + toBuyer);
        _assertStatus(id, PulseCheckout.Status.REFUNDED);
        (, uint256 done, uint256 lost,) = c.helperStats(alice);
        assertEq(done, 0);
        assertEq(lost, 1);
        assertEq(c.totalLocked(address(usdt)), 0);
        _assertSolvent();
    }

    function test_resolve_native() public {
        uint256 id = _paidNative();
        vm.prank(buyer);
        c.dispute(id);
        uint256 before = buyer.balance;
        vm.prank(arbiter);
        c.resolve(id, false);
        assertEq(buyer.balance, before + 2 * N_AMOUNT + N_FEE);
        _assertSolvent();
    }

    function test_resolve_onlyArbiter() public {
        uint256 id = _disputed();
        address[4] memory notArbiter = [owner, buyer, alice, stranger];
        for (uint256 i; i < notArbiter.length; ++i) {
            vm.prank(notArbiter[i]);
            vm.expectRevert(PulseCheckout.NotArbiter.selector);
            c.resolve(id, true);
        }
    }

    function test_resolve_onlyDisputedOrders() public {
        uint256 open = _createUsdt();
        uint256 paid = _paidUsdt();
        vm.startPrank(arbiter);
        vm.expectRevert(_wrongStatus(PulseCheckout.Status.OPEN));
        c.resolve(open, false);
        vm.expectRevert(_wrongStatus(PulseCheckout.Status.PAID));
        c.resolve(paid, false);
        vm.stopPrank();
    }

    function test_resolve_boundary() public {
        uint256 id = _disputed();
        uint64 resolveBy = c.getOrder(id).resolveBy;
        vm.warp(resolveBy + 1);
        vm.prank(arbiter);
        vm.expectRevert(PulseCheckout.TooLate.selector);
        c.resolve(id, true);
        vm.warp(resolveBy);
        vm.prank(arbiter);
        c.resolve(id, true);
    }

    function test_resolveTimeout_neutral() public {
        uint256 id = _disputed();
        uint64 resolveBy = c.getOrder(id).resolveBy;
        vm.warp(resolveBy);
        vm.expectRevert(PulseCheckout.TooEarly.selector);
        c.resolveTimeout(id);
        vm.warp(resolveBy + 1);
        uint256 buyerBefore = usdt.balanceOf(buyer);
        uint256 aliceBefore = usdt.balanceOf(alice);
        vm.expectEmit(true, true, true, true, address(c));
        emit PulseCheckout.OrderRefunded(id, buyer, alice, U_AMOUNT + U_FEE, false);
        vm.prank(stranger);
        c.resolveTimeout(id);
        assertEq(usdt.balanceOf(buyer), buyerBefore + U_AMOUNT + U_FEE);
        assertEq(usdt.balanceOf(alice), aliceBefore + U_AMOUNT);
        _assertStatus(id, PulseCheckout.Status.REFUNDED);
        (,, uint256 lost,) = c.helperStats(alice);
        assertEq(lost, 0);
        _assertSolvent();
    }

    function test_resolveTimeout_revertsIfNotDisputed() public {
        uint256 id = _paidUsdt();
        vm.warp(block.timestamp + 4 days);
        vm.expectRevert(_wrongStatus(PulseCheckout.Status.PAID));
        c.resolveTimeout(id);
    }

    function test_disputeAndResolve_workWhilePaused() public {
        uint256 a = _paidUsdt();
        uint256 b = _paidUsdt();
        vm.prank(owner);
        c.pause();
        vm.startPrank(buyer);
        c.dispute(a);
        c.dispute(b);
        vm.stopPrank();
        vm.prank(arbiter);
        c.resolve(a, false);
        vm.warp(block.timestamp + 72 hours + 1);
        c.resolveTimeout(b);
        _assertSolvent();
    }
}

/// @dev One party can never freeze the other's funds by rejecting, gas-burning or return-bombing a BNB payout.
contract CheckoutHostileRecipientTest is CheckoutBase {
    HostileBuyer internal hb;

    function setUp() public override {
        super.setUp();
        hb = new HostileBuyer{value: 10 ether}(c);
    }

    function _hostileOrderAccepted() internal returns (uint256 id) {
        id = hb.create(N_AMOUNT, N_FEE, COMMIT, uint64(block.timestamp + 10 minutes));
        _accept(id, alice);
        vm.warp(block.timestamp + 16 minutes); // past payBy and acceptBy: lapse refunds the buyer
    }

    function _lapseAndCheckHelperPaid(uint256 id) internal {
        uint256 aliceBefore = alice.balance;
        uint256 penalty = N_AMOUNT / 10;
        c.lapse(id);
        assertEq(alice.balance, aliceBefore + N_AMOUNT - penalty, "helper got bond back");
        assertEq(c.owed(NATIVE, address(hb)), N_AMOUNT + N_FEE + penalty, "buyer's share deferred");
        _assertStatus(id, PulseCheckout.Status.CANCELLED);
        _assertSolvent();
    }

    function test_rejectingBuyer_cannotFreezeHelperBond() public {
        uint256 id = _hostileOrderAccepted();
        hb.setMode(HostileBuyer.Mode.REJECT, 0);
        _lapseAndCheckHelperPaid(id);

        // The buyer can still claim later once it accepts BNB.
        hb.setMode(HostileBuyer.Mode.ACCEPT, 0);
        uint256 before = address(hb).balance;
        hb.claim();
        assertEq(address(hb).balance, before + N_AMOUNT + N_FEE + N_AMOUNT / 10);
        assertEq(c.owed(NATIVE, address(hb)), 0);
        assertEq(c.totalLocked(NATIVE), 0);
        _assertSolvent();
    }

    function test_gasBurningBuyer_cannotFreezeHelperBond() public {
        uint256 id = _hostileOrderAccepted();
        hb.setMode(HostileBuyer.Mode.BURN_GAS, 0);
        _lapseAndCheckHelperPaid(id);
    }

    function test_returnBombBuyer_cannotFreezeHelperBond() public {
        uint256 id = _hostileOrderAccepted();
        hb.setMode(HostileBuyer.Mode.RETURN_BOMB, 0);
        uint256 aliceBefore = alice.balance;
        uint256 g = gasleft();
        c.lapse(id);
        assertLt(g - gasleft(), 300_000, "return data not copied");
        assertEq(alice.balance, aliceBefore + N_AMOUNT - N_AMOUNT / 10);
        _assertSolvent();
    }

    function test_reentrancy_isBlocked_andDeferred() public {
        uint256 other = _createNative(); // an expirable order the attacker tries to touch mid-payout
        uint256 id = _hostileOrderAccepted();
        hb.setMode(HostileBuyer.Mode.REENTER, other);
        _lapseAndCheckHelperPaid(id);
        // The reentrant call reverted (nonReentrant), so `other` was untouched.
        _assertStatus(other, PulseCheckout.Status.OPEN);
    }

    function test_claim_revertsIfNothingOwed() public {
        vm.prank(buyer);
        vm.expectRevert(PulseCheckout.NothingOwed.selector);
        c.claim(NATIVE);
    }

    function test_claim_revertsIfStillRejecting() public {
        uint256 id = _hostileOrderAccepted();
        hb.setMode(HostileBuyer.Mode.REJECT, 0);
        c.lapse(id);
        vm.expectRevert(PulseCheckout.TransferFailed.selector);
        hb.claim();
    }

    function test_cancel_byHostileBuyer_defersOwnRefund() public {
        uint256 id = hb.create(N_AMOUNT, N_FEE, COMMIT, uint64(block.timestamp + 10 minutes));
        hb.setMode(HostileBuyer.Mode.REJECT, 0);
        hb.cancel(id);
        assertEq(c.owed(NATIVE, address(hb)), N_AMOUNT + N_FEE);
        _assertSolvent();
    }
}
