// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {AgentPayHub} from "../src/AgentPayHub.sol";
import {MockAgentID} from "./mocks/MockAgentID.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {MockAggregator} from "./mocks/MockAggregator.sol";

/// @dev Shared fixture: three Agent ID holders (alice, bob, carol), one more (dave), one non-holder (eve).
abstract contract BaseTest is Test {
    AgentPayHub internal hub;
    MockAgentID internal agent;
    MockERC20 internal usdt;
    MockAggregator internal feed;

    address internal owner = makeAddr("owner");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal dave = makeAddr("dave");
    address internal eve = makeAddr("eve"); // no Agent ID

    address internal constant NATIVE = address(0);
    bytes3 internal constant INR = "INR";
    bytes3 internal constant USD = "USD";
    int256 internal constant PRICE = 600e8; // $600 per native coin
    uint256 internal constant STALENESS = 15 minutes;

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        agent = new MockAgentID();
        usdt = new MockERC20("Test USD", "tUSD");
        feed = new MockAggregator(PRICE);
        vm.prank(owner);
        hub = new AgentPayHub(address(agent), address(usdt), address(feed), STALENESS);

        agent.mint(alice, "alice");
        agent.mint(bob, "bob");
        agent.mint(carol, "carol");
        agent.mint(dave, "dave");

        address[5] memory users = [alice, bob, carol, dave, eve];
        for (uint256 i; i < users.length; ++i) {
            vm.deal(users[i], 1_000 ether);
            usdt.mint(users[i], 1_000_000 ether);
            vm.prank(users[i]);
            usdt.approve(address(hub), type(uint256).max);
        }
    }

    // ── helpers ──────────────────────────────────────────────────────────────────

    function _activate(address user) internal {
        vm.prank(user);
        hub.activateProfile();
    }

    function _escrowNative(address payer, address payee, uint256 amount) internal returns (uint256 id) {
        vm.prank(payer);
        id = hub.createEscrow{value: amount}(payee, NATIVE, amount, _deadline(1 days), INR, 5000, "job");
    }

    function _escrowUsdt(address payer, address payee, uint256 amount) internal returns (uint256 id) {
        vm.prank(payer);
        id = hub.createEscrow(payee, address(usdt), amount, _deadline(1 days), USD, 100, "job");
    }

    function _deadline(uint256 fromNow) internal view returns (uint64) {
        return uint64(block.timestamp + fromNow);
    }

    function _assertSolvent() internal view {
        assertEq(address(hub).balance, hub.totalEscrowed(NATIVE), "native solvency");
        assertEq(usdt.balanceOf(address(hub)), hub.totalEscrowed(address(usdt)), "usdt solvency");
    }
}
