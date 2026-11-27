// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BaseTest} from "../Base.t.sol";
import {AgentPayHub} from "../../src/AgentPayHub.sol";

/// @dev Module 4b: split bill.
contract SplitTest is BaseTest {
    uint256 internal constant SHARE = 0.25 ether;

    function setUp() public override {
        super.setUp();
        _activate(alice);
    }

    function _createNative(uint16 shares) internal returns (uint256 id) {
        vm.prank(alice);
        id = hub.createSplitBill(alice, NATIVE, SHARE, shares, _deadline(1 days), INR, 10000, "dinner");
    }

    function test_create() public {
        uint64 deadline = _deadline(1 days);
        vm.expectEmit(true, true, true, true, address(hub));
        emit AgentPayHub.SplitCreated(0, alice, alice, NATIVE, SHARE, 4, deadline, INR, 10000, "dinner");
        vm.prank(alice);
        uint256 id = hub.createSplitBill(alice, NATIVE, SHARE, 4, deadline, INR, 10000, "dinner");

        AgentPayHub.SplitBill memory s = hub.getSplit(id);
        assertEq(s.creator, alice);
        assertEq(s.recipient, alice);
        assertEq(s.totalShares, 4);
        assertEq(s.sharesPaid, 0);
        assertFalse(s.closed);
        assertEq(hub.nextSplitId(), 1);
    }

    function test_create_forOtherActiveRecipient() public {
        _activate(bob);
        vm.prank(carol);
        uint256 id = hub.createSplitBill(bob, NATIVE, SHARE, 2, _deadline(1 days), INR, 1, "");
        vm.prank(dave);
        hub.paySplitShare{value: SHARE}(id);
        assertEq(hub.getSplit(id).sharesPaid, 1);
    }

    function test_create_reverts() public {
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(AgentPayHub.ProfileNotActive.selector, bob));
        hub.createSplitBill(bob, NATIVE, SHARE, 2, _deadline(1 days), INR, 1, "");
        vm.expectRevert(AgentPayHub.InvalidAmount.selector);
        hub.createSplitBill(alice, NATIVE, 0, 2, _deadline(1 days), INR, 1, "");
        vm.expectRevert(AgentPayHub.InvalidShares.selector);
        hub.createSplitBill(alice, NATIVE, SHARE, 1, _deadline(1 days), INR, 1, "");
        vm.expectRevert(AgentPayHub.InvalidShares.selector);
        hub.createSplitBill(alice, NATIVE, SHARE, 51, _deadline(1 days), INR, 1, "");
        vm.expectRevert(AgentPayHub.InvalidDeadline.selector);
        hub.createSplitBill(alice, NATIVE, SHARE, 2, _deadline(1 hours - 1), INR, 1, "");
        vm.expectRevert(AgentPayHub.InvalidDeadline.selector);
        hub.createSplitBill(alice, NATIVE, SHARE, 2, _deadline(30 days + 1), INR, 1, "");
        vm.expectRevert(abi.encodeWithSelector(AgentPayHub.FiatNotAllowed.selector, bytes3("XXX")));
        hub.createSplitBill(alice, NATIVE, SHARE, 2, _deadline(1 days), "XXX", 1, "");
        vm.expectRevert(abi.encodeWithSelector(AgentPayHub.TokenNotAllowed.selector, address(0xBEEF)));
        hub.createSplitBill(alice, address(0xBEEF), SHARE, 2, _deadline(1 days), INR, 1, "");
        vm.expectRevert(AgentPayHub.MemoTooLong.selector);
        hub.createSplitBill(
            alice,
            NATIVE,
            SHARE,
            2,
            _deadline(1 days),
            INR,
            1,
            "01234567890123456789012345678901234567890123456789012345678901234"
        );
        // boundaries are valid
        hub.createSplitBill(alice, NATIVE, SHARE, 2, _deadline(1 hours), INR, 1, "");
        hub.createSplitBill(alice, NATIVE, SHARE, 50, _deadline(30 days), INR, 1, "");
        vm.stopPrank();
    }

    function test_payNative_forwardsImmediately() public {
        uint256 id = _createNative(3);
        uint256 before = alice.balance;

        vm.expectEmit(true, true, false, true, address(hub));
        emit AgentPayHub.SplitSharePaid(id, bob, 1, 150e8);
        vm.prank(bob);
        hub.paySplitShare{value: SHARE}(id);

        assertEq(alice.balance, before + SHARE);
        assertEq(address(hub).balance, 0, "hub holds nothing");
        assertTrue(hub.hasPaidShare(id, bob));
        assertEq(hub.getProfile(bob).paymentsSent, 1);
        assertEq(hub.getProfile(alice).paymentsReceived, 1);
    }

    function test_payUsdt() public {
        vm.prank(alice);
        uint256 id = hub.createSplitBill(alice, address(usdt), 100 ether, 4, _deadline(1 days), INR, 830000, "");
        uint256 before = usdt.balanceOf(alice);
        vm.prank(bob);
        hub.paySplitShare(id);
        assertEq(usdt.balanceOf(alice), before + 100 ether);
        assertEq(usdt.balanceOf(address(hub)), 0);
        assertEq(hub.totalUsdVolumeE8(), 100e8);
    }

    function test_autoCloseWhenFull_thenOverfillReverts() public {
        uint256 id = _createNative(2);
        vm.prank(bob);
        hub.paySplitShare{value: SHARE}(id);

        vm.expectEmit(true, false, false, false, address(hub));
        emit AgentPayHub.SplitClosed(id);
        vm.prank(carol);
        hub.paySplitShare{value: SHARE}(id);

        AgentPayHub.SplitBill memory s = hub.getSplit(id);
        assertEq(s.sharesPaid, 2);
        assertTrue(s.closed);

        vm.prank(dave);
        vm.expectRevert(AgentPayHub.SplitNotOpen.selector);
        hub.paySplitShare{value: SHARE}(id);
    }

    function test_pay_reverts() public {
        uint256 id = _createNative(3);

        vm.prank(alice);
        vm.expectRevert(AgentPayHub.SelfPayment.selector);
        hub.paySplitShare{value: SHARE}(id);

        vm.prank(bob);
        vm.expectRevert(AgentPayHub.WrongMsgValue.selector);
        hub.paySplitShare{value: SHARE - 1}(id);

        vm.prank(bob);
        hub.paySplitShare{value: SHARE}(id);
        vm.prank(bob);
        vm.expectRevert(AgentPayHub.AlreadyPaidShare.selector);
        hub.paySplitShare{value: SHARE}(id);

        vm.prank(bob);
        vm.expectRevert(AgentPayHub.SplitNotOpen.selector);
        hub.paySplitShare{value: SHARE}(42);
    }

    function test_pay_tokenMsgValueMustBeZero() public {
        vm.prank(alice);
        uint256 id = hub.createSplitBill(alice, address(usdt), 1 ether, 2, _deadline(1 days), USD, 100, "");
        vm.prank(bob);
        vm.expectRevert(AgentPayHub.WrongMsgValue.selector);
        hub.paySplitShare{value: 1}(id);
    }

    function test_pay_expired() public {
        uint256 id = _createNative(3);
        vm.warp(block.timestamp + 1 days); // at deadline: still payable
        vm.prank(bob);
        hub.paySplitShare{value: SHARE}(id);
        vm.warp(block.timestamp + 1);
        vm.prank(carol);
        vm.expectRevert(AgentPayHub.SplitExpired.selector);
        hub.paySplitShare{value: SHARE}(id);
    }

    function test_pay_recipientOptedOut() public {
        uint256 id = _createNative(3);
        vm.prank(alice);
        hub.deactivateProfile();
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(AgentPayHub.ProfileNotActive.selector, alice));
        hub.paySplitShare{value: SHARE}(id);
    }

    function test_pay_tokenDisallowedAfterCreate() public {
        vm.prank(alice);
        uint256 id = hub.createSplitBill(alice, address(usdt), 1 ether, 2, _deadline(1 days), USD, 100, "");
        vm.prank(owner);
        hub.setTokenAllowed(address(usdt), false);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(AgentPayHub.TokenNotAllowed.selector, address(usdt)));
        hub.paySplitShare(id);
    }

    function test_closeEarly() public {
        uint256 id = _createNative(4);
        vm.prank(bob);
        hub.paySplitShare{value: SHARE}(id);

        vm.prank(bob);
        vm.expectRevert(AgentPayHub.NotCreator.selector);
        hub.closeSplitBill(id);

        vm.expectEmit(true, false, false, false, address(hub));
        emit AgentPayHub.SplitClosed(id);
        vm.prank(alice);
        hub.closeSplitBill(id);
        assertTrue(hub.getSplit(id).closed);

        vm.prank(alice);
        vm.expectRevert(AgentPayHub.SplitNotOpen.selector);
        hub.closeSplitBill(id);
        vm.prank(carol);
        vm.expectRevert(AgentPayHub.SplitNotOpen.selector);
        hub.paySplitShare{value: SHARE}(id);
        vm.prank(alice);
        vm.expectRevert(AgentPayHub.SplitNotOpen.selector);
        hub.closeSplitBill(77);
    }

    function test_splitFull_guard() public {
        // Unreachable through the public API (auto-close), so force the state to prove the guard.
        uint256 id = _createNative(2);
        // SplitBill slot 0 = creator(160) | deadline(64) | totalShares(16) | sharesPaid(16)
        bytes32 base = keccak256(abi.encode(id, uint256(11))); // `splits` slot: `forge inspect AgentPayHub storageLayout`
        bytes32 slot0 = vm.load(address(hub), base);
        uint256 patched = uint256(slot0) | (uint256(2) << 240);
        vm.store(address(hub), base, bytes32(patched));
        assertEq(hub.getSplit(id).sharesPaid, 2);
        vm.prank(bob);
        vm.expectRevert(AgentPayHub.SplitFull.selector);
        hub.paySplitShare{value: SHARE}(id);
    }

    function testFuzz_fillExactly(uint16 shares) public {
        shares = uint16(bound(shares, 2, 50));
        uint256 id = _createNative(shares);
        uint256 before = alice.balance;
        for (uint256 i; i < shares; ++i) {
            address payer = makeAddr(string(abi.encode("payer", i)));
            agent.mint(payer, string(abi.encodePacked("p", vm.toString(i))));
            vm.deal(payer, SHARE);
            vm.prank(payer);
            hub.paySplitShare{value: SHARE}(id);
        }
        assertEq(alice.balance, before + SHARE * shares);
        assertTrue(hub.getSplit(id).closed);
        assertEq(address(hub).balance, 0);
    }
}
