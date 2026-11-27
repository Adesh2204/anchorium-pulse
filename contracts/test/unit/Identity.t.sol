// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BaseTest} from "../Base.t.sol";
import {AgentPayHub} from "../../src/AgentPayHub.sol";
import {MockAgentID} from "../mocks/MockAgentID.sol";

/// @dev Module 1: every state-changing user function is gated by Agent ID.
contract IdentityTest is BaseTest {
    function setUp() public override {
        super.setUp();
        _activate(alice);
    }

    function test_isAgentHolder() public view {
        assertTrue(hub.isAgentHolder(alice));
        assertFalse(hub.isAgentHolder(eve));
    }

    function test_agentIdIsSoulbound() public {
        uint256 tokenId = uint256(keccak256("alice"));
        vm.prank(alice);
        vm.expectRevert(MockAgentID.Soulbound.selector);
        agent.transferFrom(alice, eve, tokenId);
    }

    function test_nonHolderBlockedEverywhere() public {
        bytes memory err = abi.encodeWithSelector(AgentPayHub.NotAgentIdHolder.selector, eve);
        vm.startPrank(eve);

        vm.expectRevert(err);
        hub.activateProfile();
        vm.expectRevert(err);
        hub.deactivateProfile();
        vm.expectRevert(err);
        hub.payInstant{value: 1}(alice, NATIVE, 1, INR, 1, "");
        vm.expectRevert(err);
        hub.createEscrow{value: 1}(alice, NATIVE, 1, _deadline(1 days), INR, 1, "");
        vm.expectRevert(err);
        hub.releaseEscrow(0);
        vm.expectRevert(err);
        hub.cancelEscrowByPayee(0);
        vm.expectRevert(err);
        hub.refundExpiredEscrow(0);
        vm.expectRevert(err);
        hub.createSplitBill(alice, NATIVE, 1, 2, _deadline(1 days), INR, 1, "");
        vm.expectRevert(err);
        hub.paySplitShare(0);
        vm.expectRevert(err);
        hub.closeSplitBill(0);

        vm.stopPrank();
    }

    function test_nonHolderRecipientRejected() public {
        bytes memory err = abi.encodeWithSelector(AgentPayHub.RecipientNotHolder.selector, eve);
        vm.startPrank(alice);
        vm.expectRevert(err);
        hub.payInstant{value: 1}(eve, NATIVE, 1, INR, 1, "");
        vm.expectRevert(err);
        hub.createEscrow{value: 1}(eve, NATIVE, 1, _deadline(1 days), INR, 1, "");
        vm.expectRevert(err);
        hub.createSplitBill(eve, NATIVE, 1, 2, _deadline(1 days), INR, 1, "");
        vm.stopPrank();
    }

    function test_constructor_rejectsAddressesWithoutCode() public {
        vm.expectRevert(AgentPayHub.InvalidAddress.selector);
        new AgentPayHub(address(0), address(usdt), address(feed), STALENESS);
        vm.expectRevert(AgentPayHub.InvalidAddress.selector);
        new AgentPayHub(address(agent), makeAddr("eoa"), address(feed), STALENESS);
        vm.expectRevert(AgentPayHub.InvalidAddress.selector);
        new AgentPayHub(address(agent), address(usdt), address(0), STALENESS);
    }

    function test_constructor_defaults() public view {
        assertEq(address(hub.agentId()), address(agent));
        assertEq(hub.usdt(), address(usdt));
        assertEq(address(hub.nativeUsdFeed()), address(feed));
        assertEq(hub.maxStaleness(), STALENESS);
        assertTrue(hub.allowedToken(NATIVE));
        assertTrue(hub.allowedToken(address(usdt)));
        assertTrue(hub.allowedFiat("INR"));
        assertTrue(hub.allowedFiat("USD"));
        assertTrue(hub.allowedFiat("EUR"));
        assertFalse(hub.allowedFiat("GBP"));
        assertEq(hub.owner(), owner);
    }
}
