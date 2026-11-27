// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BaseTest} from "../Base.t.sol";
import {AgentPayHub} from "../../src/AgentPayHub.sol";

/// @dev Module 2: opt-in profile, on-chain handle binding, handle resolution.
contract ProfileTest is BaseTest {
    function test_activate_bindsOnChainHandle() public {
        vm.expectEmit(true, true, false, false, address(hub));
        emit AgentPayHub.ProfileActivated(alice, keccak256("alice"));
        _activate(alice);

        AgentPayHub.Profile memory p = hub.getProfile(alice);
        assertTrue(p.active);
        assertEq(p.activatedAt, block.timestamp);
        assertEq(p.nameHash, keccak256("alice"));
        assertEq(hub.trustScore(alice), 0);
    }

    function test_activate_revertsIfAlreadyActive() public {
        _activate(alice);
        vm.prank(alice);
        vm.expectRevert(AgentPayHub.AlreadyActive.selector);
        hub.activateProfile();
    }

    function test_activate_withoutHandle_nameHashZero() public {
        // A holder for whom Agent ID returns "" still gets an address-keyed profile.
        address ghost = makeAddr("ghost");
        vm.mockCall(address(agent), abi.encodeWithSignature("balanceOf(address)", ghost), abi.encode(1));
        vm.mockCall(address(agent), abi.encodeWithSignature("handleOf(address)", ghost), abi.encode(""));
        _activate(ghost);
        assertEq(hub.getProfile(ghost).nameHash, bytes32(0));
        assertTrue(hub.getProfile(ghost).active);
    }

    function test_deactivate_keepsHistory_andReactivateKeepsFirstActivation() public {
        _activate(alice);
        uint256 first = block.timestamp;
        _activate(bob);
        uint256 id = _escrowNative(bob, alice, 1 ether);
        vm.prank(bob);
        hub.releaseEscrow(id);

        vm.warp(block.timestamp + 10 days);
        vm.expectEmit(true, false, false, false, address(hub));
        emit AgentPayHub.ProfileDeactivated(alice);
        vm.prank(alice);
        hub.deactivateProfile();

        AgentPayHub.Profile memory p = hub.getProfile(alice);
        assertFalse(p.active);
        assertEq(p.uniqueTrustedPayers, 1);
        assertEq(p.escrowsCompleted, 1);

        _activate(alice);
        assertEq(hub.getProfile(alice).activatedAt, first);
    }

    function test_deactivate_revertsIfNotActive() public {
        vm.prank(alice);
        vm.expectRevert(AgentPayHub.NotActive.selector);
        hub.deactivateProfile();
    }

    function test_deactivated_cannotReceiveInstant() public {
        _activate(alice);
        vm.prank(alice);
        hub.deactivateProfile();
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(AgentPayHub.ProfileNotActive.selector, alice));
        hub.payInstant{value: 1}(alice, NATIVE, 1, INR, 1, "");
    }

    // ── resolveActiveProfile: opt-in only, not a directory ──────────────────────

    function test_resolve_onlyOptedIn() public {
        assertEq(hub.resolveActiveProfile("alice"), address(0), "not opted in");
        _activate(alice);
        assertEq(hub.resolveActiveProfile("alice"), alice);
        assertEq(hub.resolveActiveProfile("alice.ai"), alice);
        vm.prank(alice);
        hub.deactivateProfile();
        assertEq(hub.resolveActiveProfile("alice.ai"), address(0), "opted out");
    }

    function test_resolve_unknownAndEdgeHandles() public view {
        assertEq(hub.resolveActiveProfile("nobody"), address(0));
        assertEq(hub.resolveActiveProfile(""), address(0));
        assertEq(hub.resolveActiveProfile(".ai"), address(0));
        assertEq(hub.resolveActiveProfile("ai"), address(0));
    }

    function test_resolve_caseSensitive() public {
        _activate(alice);
        assertEq(hub.resolveActiveProfile("Alice.ai"), address(0));
        assertEq(hub.resolveActiveProfile("alice.AI"), address(0));
    }
}
