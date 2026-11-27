// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BaseTest} from "../Base.t.sol";
import {AgentPayHub} from "../../src/AgentPayHub.sol";
import {MockFeeToken} from "../mocks/MockERC20.sol";

/// @dev Module 4a: pay-on-delivery escrow + trust score.
contract EscrowTest is BaseTest {
    // ── create ───────────────────────────────────────────────────────────────────

    function test_createNative() public {
        uint64 deadline = _deadline(1 days);
        vm.expectEmit(true, true, true, true, address(hub));
        emit AgentPayHub.EscrowCreated(0, alice, bob, NATIVE, 1 ether, deadline, INR, 5000, "logo");
        vm.prank(alice);
        uint256 id = hub.createEscrow{value: 1 ether}(bob, NATIVE, 1 ether, deadline, INR, 5000, "logo");

        assertEq(id, 0);
        assertEq(hub.nextEscrowId(), 1);
        AgentPayHub.Escrow memory e = hub.getEscrow(id);
        assertEq(e.payer, alice);
        assertEq(e.payee, bob);
        assertEq(e.token, NATIVE);
        assertEq(e.amount, 1 ether);
        assertEq(e.deadline, deadline);
        assertEq(uint8(e.status), uint8(AgentPayHub.EscrowStatus.Open));
        assertEq(e.fiatCurrency, INR);
        assertEq(e.fiatAmountMinor, 5000);
        assertEq(hub.totalEscrowed(NATIVE), 1 ether);
        assertEq(hub.volumeByToken(NATIVE), 0, "volume counted on release, not create");
        _assertSolvent();
    }

    function test_createUsdt() public {
        uint256 id = _escrowUsdt(alice, bob, 50 ether);
        assertEq(hub.getEscrow(id).amount, 50 ether);
        assertEq(usdt.balanceOf(address(hub)), 50 ether);
        _assertSolvent();
    }

    function test_create_payeeNeedNotBeActive() public {
        assertFalse(hub.getProfile(bob).active);
        _escrowNative(alice, bob, 1 ether);
    }

    function test_create_feeOnTransferUsesBalanceDelta() public {
        MockFeeToken fee = new MockFeeToken();
        vm.prank(owner);
        hub.setTokenAllowed(address(fee), true);
        fee.mint(alice, 100 ether);
        vm.startPrank(alice);
        fee.approve(address(hub), type(uint256).max);
        uint256 id = hub.createEscrow(bob, address(fee), 100 ether, _deadline(1 days), USD, 1, "");
        vm.stopPrank();

        assertEq(hub.getEscrow(id).amount, 99 ether);
        assertEq(hub.totalEscrowed(address(fee)), 99 ether);
        assertEq(fee.balanceOf(address(hub)), 99 ether);

        vm.prank(alice);
        hub.releaseEscrow(id);
        assertEq(fee.balanceOf(address(hub)), 0);
        assertEq(hub.totalEscrowed(address(fee)), 0);
    }

    function test_create_reverts() public {
        vm.startPrank(alice);
        vm.expectRevert(AgentPayHub.SelfPayment.selector);
        hub.createEscrow{value: 1}(alice, NATIVE, 1, _deadline(1 days), INR, 1, "");
        vm.expectRevert(AgentPayHub.InvalidAmount.selector);
        hub.createEscrow(bob, NATIVE, 0, _deadline(1 days), INR, 1, "");
        vm.expectRevert(AgentPayHub.WrongMsgValue.selector);
        hub.createEscrow{value: 1}(bob, NATIVE, 2, _deadline(1 days), INR, 1, "");
        vm.expectRevert(AgentPayHub.WrongMsgValue.selector);
        hub.createEscrow{value: 1}(bob, address(usdt), 1, _deadline(1 days), USD, 1, "");
        vm.expectRevert(abi.encodeWithSelector(AgentPayHub.TokenNotAllowed.selector, address(0xBEEF)));
        hub.createEscrow(bob, address(0xBEEF), 1, _deadline(1 days), USD, 1, "");
        vm.expectRevert(abi.encodeWithSelector(AgentPayHub.FiatNotAllowed.selector, bytes3("JPY")));
        hub.createEscrow{value: 1}(bob, NATIVE, 1, _deadline(1 days), "JPY", 1, "");
        vm.expectRevert(AgentPayHub.MemoTooLong.selector);
        hub.createEscrow{value: 1}(
            bob,
            NATIVE,
            1,
            _deadline(1 days),
            INR,
            1,
            "01234567890123456789012345678901234567890123456789012345678901234"
        );
        vm.stopPrank();
    }

    function test_create_deadlineBounds() public {
        vm.startPrank(alice);
        vm.expectRevert(AgentPayHub.InvalidDeadline.selector);
        hub.createEscrow{value: 1}(bob, NATIVE, 1, _deadline(1 hours - 1), INR, 1, "");
        vm.expectRevert(AgentPayHub.InvalidDeadline.selector);
        hub.createEscrow{value: 1}(bob, NATIVE, 1, _deadline(90 days + 1), INR, 1, "");
        hub.createEscrow{value: 1}(bob, NATIVE, 1, _deadline(1 hours), INR, 1, "");
        hub.createEscrow{value: 1}(bob, NATIVE, 1, _deadline(90 days), INR, 1, "");
        vm.stopPrank();
    }

    // ── release + trust ─────────────────────────────────────────────────────────

    function test_releaseNative_paysPayee_andRaisesTrust() public {
        uint256 id = _escrowNative(alice, bob, 1 ether);
        uint256 before = bob.balance;

        vm.expectEmit(true, true, false, true, address(hub));
        emit AgentPayHub.EscrowReleased(id, bob, 1);
        vm.prank(alice);
        hub.releaseEscrow(id);

        assertEq(bob.balance, before + 1 ether);
        assertEq(uint8(hub.getEscrow(id).status), uint8(AgentPayHub.EscrowStatus.Released));
        assertEq(hub.trustScore(bob), 1);
        assertEq(hub.getProfile(bob).escrowsCompleted, 1);
        assertTrue(hub.hasReleasedTo(alice, bob));
        assertEq(hub.volumeByToken(NATIVE), 1 ether);
        assertEq(hub.totalUsdVolumeE8(), 600e8);
        _assertSolvent();
    }

    function test_releaseUsdt() public {
        uint256 id = _escrowUsdt(alice, bob, 50 ether);
        uint256 before = usdt.balanceOf(bob);
        vm.prank(alice);
        hub.releaseEscrow(id);
        assertEq(usdt.balanceOf(bob), before + 50 ether);
        assertEq(hub.totalUsdVolumeE8(), 50e8);
        _assertSolvent();
    }

    function test_trust_onlyFirstReleasePerUniquePayer() public {
        for (uint256 i; i < 3; ++i) {
            uint256 id = _escrowNative(alice, bob, 1 ether);
            vm.prank(alice);
            hub.releaseEscrow(id);
        }
        assertEq(hub.getProfile(bob).escrowsCompleted, 3);
        assertEq(hub.trustScore(bob), 1, "same payer counted once");

        uint256 id2 = _escrowNative(carol, bob, 1 ether);
        vm.prank(carol);
        hub.releaseEscrow(id2);
        assertEq(hub.getProfile(bob).escrowsCompleted, 4);
        assertEq(hub.trustScore(bob), 2, "second unique payer");
    }

    function test_trust_refundAndCancelDoNotRaise() public {
        uint256 a = _escrowNative(alice, bob, 1 ether);
        uint256 b = _escrowNative(carol, bob, 1 ether);
        vm.prank(bob);
        hub.cancelEscrowByPayee(a);
        vm.warp(block.timestamp + 1 days + 1);
        vm.prank(dave);
        hub.refundExpiredEscrow(b);
        assertEq(hub.trustScore(bob), 0);
        assertEq(hub.getProfile(bob).escrowsCompleted, 0);
    }

    function test_release_afterDeadlineStillAllowedIfOpen() public {
        uint256 id = _escrowNative(alice, bob, 1 ether);
        vm.warp(block.timestamp + 30 days);
        vm.prank(alice);
        hub.releaseEscrow(id);
        assertEq(uint8(hub.getEscrow(id).status), uint8(AgentPayHub.EscrowStatus.Released));
    }

    function test_release_reverts() public {
        uint256 id = _escrowNative(alice, bob, 1 ether);
        vm.prank(bob);
        vm.expectRevert(AgentPayHub.NotPayer.selector);
        hub.releaseEscrow(id);
        vm.prank(carol);
        vm.expectRevert(AgentPayHub.NotPayer.selector);
        hub.releaseEscrow(id);

        vm.prank(alice);
        hub.releaseEscrow(id);
        vm.prank(alice);
        vm.expectRevert(AgentPayHub.EscrowNotOpen.selector);
        hub.releaseEscrow(id);

        vm.prank(alice);
        vm.expectRevert(AgentPayHub.EscrowNotOpen.selector);
        hub.releaseEscrow(999);
    }

    // ── cancel by payee ─────────────────────────────────────────────────────────

    function test_cancelByPayee_refundsPayer() public {
        uint256 id = _escrowNative(alice, bob, 1 ether);
        uint256 before = alice.balance;
        vm.expectEmit(true, false, false, false, address(hub));
        emit AgentPayHub.EscrowCancelled(id);
        vm.prank(bob);
        hub.cancelEscrowByPayee(id);
        assertEq(alice.balance, before + 1 ether);
        assertEq(uint8(hub.getEscrow(id).status), uint8(AgentPayHub.EscrowStatus.Cancelled));
        _assertSolvent();
    }

    function test_cancel_reverts() public {
        uint256 id = _escrowNative(alice, bob, 1 ether);
        vm.prank(alice);
        vm.expectRevert(AgentPayHub.NotPayee.selector);
        hub.cancelEscrowByPayee(id);
        vm.prank(bob);
        hub.cancelEscrowByPayee(id);
        vm.prank(bob);
        vm.expectRevert(AgentPayHub.EscrowNotOpen.selector);
        hub.cancelEscrowByPayee(id);
        vm.prank(alice);
        vm.expectRevert(AgentPayHub.EscrowNotOpen.selector);
        hub.releaseEscrow(id);
    }

    // ── refund after expiry ─────────────────────────────────────────────────────

    function test_refund_beforeDeadlineReverts() public {
        uint256 id = _escrowNative(alice, bob, 1 ether);
        vm.warp(block.timestamp + 1 days); // exactly at deadline: not yet expired
        vm.prank(alice);
        vm.expectRevert(AgentPayHub.EscrowNotExpired.selector);
        hub.refundExpiredEscrow(id);
    }

    function test_refund_byThirdParty_fundsGoToPayer() public {
        uint256 id = _escrowUsdt(alice, bob, 50 ether);
        vm.warp(block.timestamp + 1 days + 1);
        uint256 aliceBefore = usdt.balanceOf(alice);
        uint256 daveBefore = usdt.balanceOf(dave);

        vm.expectEmit(true, false, false, false, address(hub));
        emit AgentPayHub.EscrowRefunded(id);
        vm.prank(dave);
        hub.refundExpiredEscrow(id);

        assertEq(usdt.balanceOf(alice), aliceBefore + 50 ether);
        assertEq(usdt.balanceOf(dave), daveBefore);
        assertEq(uint8(hub.getEscrow(id).status), uint8(AgentPayHub.EscrowStatus.Refunded));
        _assertSolvent();

        vm.prank(dave);
        vm.expectRevert(AgentPayHub.EscrowNotOpen.selector);
        hub.refundExpiredEscrow(id);
        vm.prank(alice);
        vm.expectRevert(AgentPayHub.EscrowNotOpen.selector);
        hub.releaseEscrow(id);
    }

    // ── fuzz ─────────────────────────────────────────────────────────────────────

    function testFuzz_createAndRelease(uint256 amount, uint256 duration, bool native) public {
        duration = bound(duration, 1 hours, 90 days);
        address token = native ? NATIVE : address(usdt);
        amount = bound(amount, 1, native ? 1_000 ether : 1_000_000 ether);
        uint64 deadline = _deadline(duration);

        vm.prank(alice);
        uint256 id = hub.createEscrow{value: native ? amount : 0}(bob, token, amount, deadline, USD, 1, "");
        assertEq(hub.totalEscrowed(token), amount);
        _assertSolvent();

        vm.prank(alice);
        hub.releaseEscrow(id);
        assertEq(hub.totalEscrowed(token), 0);
        _assertSolvent();
    }

    function testFuzz_deadlineValidation(uint256 offset) public {
        offset = bound(offset, 0, 200 days);
        bool valid = offset >= 1 hours && offset <= 90 days;
        vm.prank(alice);
        if (!valid) vm.expectRevert(AgentPayHub.InvalidDeadline.selector);
        hub.createEscrow{value: 1}(bob, NATIVE, 1, _deadline(offset), INR, 1, "");
    }
}
