// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BaseTest} from "../Base.t.sol";
import {AgentPayHub} from "../../src/AgentPayHub.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

/// @dev Admin powers are limited, pausing never traps funds, stats are accurate.
contract AdminTest is BaseTest {
    function setUp() public override {
        super.setUp();
        _activate(alice);
    }

    // ── access control ───────────────────────────────────────────────────────────

    function test_onlyOwner() public {
        bytes memory err = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice);
        vm.startPrank(alice);
        vm.expectRevert(err);
        hub.pause();
        vm.expectRevert(err);
        hub.unpause();
        vm.expectRevert(err);
        hub.setTokenAllowed(address(1), true);
        vm.expectRevert(err);
        hub.setFiatAllowed("GBP", true);
        vm.expectRevert(err);
        hub.setMaxStaleness(1 hours);
        vm.stopPrank();
    }

    function test_ownable2Step() public {
        vm.prank(owner);
        hub.transferOwnership(alice);
        assertEq(hub.owner(), owner, "not transferred until accepted");
        vm.prank(alice);
        hub.acceptOwnership();
        assertEq(hub.owner(), alice);
    }

    function test_setTokenAllowed() public {
        vm.expectEmit(true, false, false, true, address(hub));
        emit AgentPayHub.TokenAllowed(address(0xBEEF), true);
        vm.prank(owner);
        hub.setTokenAllowed(address(0xBEEF), true);
        assertTrue(hub.allowedToken(address(0xBEEF)));
    }

    function test_setFiatAllowed() public {
        vm.expectEmit(true, false, false, true, address(hub));
        emit AgentPayHub.FiatAllowed("GBP", true);
        vm.prank(owner);
        hub.setFiatAllowed("GBP", true);
        assertTrue(hub.allowedFiat("GBP"));

        vm.prank(owner);
        hub.setFiatAllowed("INR", false);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(AgentPayHub.FiatNotAllowed.selector, INR));
        hub.payInstant{value: 1}(alice, NATIVE, 1, INR, 1, "");

        vm.prank(owner);
        vm.expectRevert(AgentPayHub.InvalidFiatCode.selector);
        hub.setFiatAllowed(bytes3(0), true);
    }

    function test_setMaxStaleness_bounded() public {
        vm.startPrank(owner);
        hub.setMaxStaleness(10 minutes);
        hub.setMaxStaleness(24 hours);
        assertEq(hub.maxStaleness(), 24 hours);
        vm.expectRevert(AgentPayHub.InvalidStaleness.selector);
        hub.setMaxStaleness(10 minutes - 1);
        vm.expectRevert(AgentPayHub.InvalidStaleness.selector);
        hub.setMaxStaleness(24 hours + 1);
        vm.stopPrank();

        vm.expectRevert(AgentPayHub.InvalidStaleness.selector);
        new AgentPayHub(address(agent), address(usdt), address(feed), 0);
    }

    function test_directNativeTransferReverts() public {
        vm.prank(bob);
        (bool ok,) = address(hub).call{value: 1 ether}("");
        assertFalse(ok);
        vm.prank(bob);
        (ok,) = address(hub).call{value: 1}(hex"deadbeef");
        assertFalse(ok);
        assertEq(address(hub).balance, 0);
    }

    // ── pause never traps funds ─────────────────────────────────────────────────

    function test_pause_blocksNewActions() public {
        vm.prank(alice);
        uint256 splitId = hub.createSplitBill(alice, NATIVE, 1, 2, _deadline(1 days), INR, 1, "");
        vm.prank(owner);
        hub.pause();

        bytes4 err = Pausable.EnforcedPause.selector;
        vm.startPrank(bob);
        vm.expectRevert(err);
        hub.payInstant{value: 1}(alice, NATIVE, 1, INR, 1, "");
        vm.expectRevert(err);
        hub.createEscrow{value: 1}(alice, NATIVE, 1, _deadline(1 days), INR, 1, "");
        vm.expectRevert(err);
        hub.createSplitBill(bob, NATIVE, 1, 2, _deadline(1 days), INR, 1, "");
        vm.expectRevert(err);
        hub.paySplitShare{value: 1}(splitId);
        vm.stopPrank();

        vm.prank(owner);
        hub.unpause();
        vm.prank(bob);
        hub.payInstant{value: 1}(alice, NATIVE, 1, INR, 1, "");
    }

    function test_pause_exitsStillWork() public {
        uint256 r = _escrowNative(bob, carol, 1 ether);
        uint256 c = _escrowNative(bob, carol, 1 ether);
        uint256 x = _escrowUsdt(bob, carol, 10 ether);
        vm.prank(alice);
        uint256 splitId = hub.createSplitBill(alice, NATIVE, 1, 2, _deadline(1 days), INR, 1, "");

        vm.prank(owner);
        hub.pause();

        vm.prank(bob);
        hub.releaseEscrow(r);
        vm.prank(carol);
        hub.cancelEscrowByPayee(c);
        vm.warp(block.timestamp + 1 days + 1);
        vm.prank(dave);
        hub.refundExpiredEscrow(x);
        vm.prank(alice);
        hub.deactivateProfile();
        vm.prank(alice);
        hub.closeSplitBill(splitId);

        assertEq(hub.totalEscrowed(NATIVE), 0);
        assertEq(hub.totalEscrowed(address(usdt)), 0);
        _assertSolvent();
    }

    function test_disallowedToken_exitsStillWork() public {
        uint256 a = _escrowUsdt(bob, carol, 10 ether);
        uint256 b = _escrowUsdt(bob, carol, 10 ether);
        uint256 n = _escrowNative(bob, carol, 1 ether);
        vm.startPrank(owner);
        hub.setTokenAllowed(address(usdt), false);
        hub.setTokenAllowed(NATIVE, false);
        vm.stopPrank();

        vm.prank(bob);
        hub.releaseEscrow(a);
        vm.prank(carol);
        hub.cancelEscrowByPayee(b);
        vm.warp(block.timestamp + 1 days + 1);
        vm.prank(bob);
        hub.refundExpiredEscrow(n);
        _assertSolvent();
        assertEq(address(hub).balance, 0);
    }

    function test_renounceOwnership_cannotTrapFunds() public {
        uint256 id = _escrowNative(bob, carol, 1 ether);
        vm.startPrank(owner);
        hub.pause();
        hub.renounceOwnership();
        vm.stopPrank();
        vm.prank(bob);
        hub.releaseEscrow(id);
        _assertSolvent();
    }

    // ── stats ────────────────────────────────────────────────────────────────────

    function test_stats() public {
        // setUp: alice activated (1 user, 1 action)
        (uint256 users, uint256 actions, uint256 usd) = hub.stats();
        assertEq(users, 1);
        assertEq(actions, 1);
        assertEq(usd, 0);

        vm.expectEmit(true, false, false, true, address(hub));
        emit AgentPayHub.UserFirstSeen(bob, 2);
        vm.prank(bob);
        hub.payInstant{value: 1 ether}(alice, NATIVE, 1 ether, INR, 1, ""); // $600
        vm.prank(bob);
        hub.payInstant(alice, address(usdt), 5 ether, USD, 500, ""); // $5
        _activate(bob);
        vm.prank(alice);
        hub.payInstant(bob, address(usdt), 1 ether, USD, 100, ""); // $1

        (users, actions, usd) = hub.stats();
        assertEq(users, 2, "each address counted once");
        assertEq(actions, 5); // activate(alice), 2x bob pay, activate(bob), alice pay
        assertEq(usd, 606e8);
        assertEq(hub.volumeByToken(NATIVE), 1 ether);
        assertEq(hub.volumeByToken(address(usdt)), 6 ether);
        assertTrue(hub.seenUser(bob));
        assertFalse(hub.seenUser(carol));
    }
}
