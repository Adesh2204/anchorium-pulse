// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {AgentPayHub} from "../../src/AgentPayHub.sol";
import {MockAgentID} from "../mocks/MockAgentID.sol";
import {MockERC20} from "../mocks/MockERC20.sol";
import {MockAggregator} from "../mocks/MockAggregator.sol";

/// @dev Drives random sequences of every value-moving action.
contract Handler is Test {
    AgentPayHub internal hub;
    MockERC20 internal usdt;
    address[] internal actors;
    uint256[] internal escrowIds;
    uint256[] internal splitIds;

    /// @dev Ghost: sum of amounts of escrows we believe are open, per token.
    mapping(address => uint256) public ghostOpen;
    /// @dev Ghost: total paid out of escrows + total received into escrows.
    mapping(address => uint256) public ghostIn;
    mapping(address => uint256) public ghostOut;

    constructor(AgentPayHub hub_, MockERC20 usdt_, address[] memory actors_) {
        hub = hub_;
        usdt = usdt_;
        actors = actors_;
    }

    function _actor(uint256 seed) internal view returns (address) {
        return actors[seed % actors.length];
    }

    function _token(bool native) internal view returns (address) {
        return native ? address(0) : address(usdt);
    }

    function createEscrow(uint256 a, uint256 b, uint256 amount, uint256 duration, bool native) external {
        address payer = _actor(a);
        address payee = _actor(b);
        if (payer == payee) payee = _actor(b + 1);
        amount = bound(amount, 1, 10 ether);
        duration = bound(duration, 1 hours, 90 days);
        address token = _token(native);
        vm.prank(payer);
        uint256 id = hub.createEscrow{value: native ? amount : 0}(
            payee, token, amount, uint64(block.timestamp + duration), "USD", 1, ""
        );
        escrowIds.push(id);
        ghostOpen[token] += amount;
        ghostIn[token] += amount;
    }

    function release(uint256 i) external {
        if (escrowIds.length == 0) return;
        AgentPayHub.Escrow memory e = hub.getEscrow(escrowIds[i % escrowIds.length]);
        if (e.status != AgentPayHub.EscrowStatus.Open) return;
        vm.prank(e.payer);
        hub.releaseEscrow(escrowIds[i % escrowIds.length]);
        _closed(e);
    }

    function cancel(uint256 i) external {
        if (escrowIds.length == 0) return;
        AgentPayHub.Escrow memory e = hub.getEscrow(escrowIds[i % escrowIds.length]);
        if (e.status != AgentPayHub.EscrowStatus.Open) return;
        vm.prank(e.payee);
        hub.cancelEscrowByPayee(escrowIds[i % escrowIds.length]);
        _closed(e);
    }

    function refund(uint256 i, uint256 caller) external {
        if (escrowIds.length == 0) return;
        uint256 id = escrowIds[i % escrowIds.length];
        AgentPayHub.Escrow memory e = hub.getEscrow(id);
        if (e.status != AgentPayHub.EscrowStatus.Open) return;
        if (block.timestamp <= e.deadline) vm.warp(uint256(e.deadline) + 1);
        vm.prank(_actor(caller));
        hub.refundExpiredEscrow(id);
        _closed(e);
    }

    function payInstant(uint256 a, uint256 b, uint256 amount, bool native) external {
        address payer = _actor(a);
        address to = _actor(b);
        if (payer == to) to = _actor(b + 1);
        amount = bound(amount, 1, 10 ether);
        vm.prank(payer);
        hub.payInstant{value: native ? amount : 0}(to, _token(native), amount, "INR", 1, "");
    }

    function createSplit(uint256 a, uint256 b, uint256 amount, uint256 shares, bool native) external {
        amount = bound(amount, 1, 1 ether);
        shares = bound(shares, 2, 5);
        vm.prank(_actor(a));
        uint256 id = hub.createSplitBill(
            _actor(b), _token(native), amount, uint16(shares), uint64(block.timestamp + 1 days), "EUR", 1, ""
        );
        splitIds.push(id);
    }

    function paySplit(uint256 i, uint256 a) external {
        if (splitIds.length == 0) return;
        uint256 id = splitIds[i % splitIds.length];
        AgentPayHub.SplitBill memory s = hub.getSplit(id);
        address payer = _actor(a);
        if (s.closed || block.timestamp > s.deadline || payer == s.recipient || hub.hasPaidShare(id, payer)) return;
        vm.prank(payer);
        hub.paySplitShare{value: s.token == address(0) ? s.shareAmount : 0}(id);
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 30 days));
    }

    function _closed(AgentPayHub.Escrow memory e) internal {
        ghostOpen[e.token] -= e.amount;
        ghostOut[e.token] += e.amount;
    }
}

contract SolvencyInvariantTest is Test {
    AgentPayHub internal hub;
    MockERC20 internal usdt;
    Handler internal handler;

    function setUp() public {
        MockAgentID agent = new MockAgentID();
        usdt = new MockERC20("Test USD", "tUSD");
        MockAggregator feed = new MockAggregator(600e8);
        hub = new AgentPayHub(address(agent), address(usdt), address(feed), 24 hours);

        address[] memory actors = new address[](4);
        string[4] memory names = ["a1", "a2", "a3", "a4"];
        for (uint256 i; i < 4; ++i) {
            actors[i] = makeAddr(names[i]);
            agent.mint(actors[i], names[i]);
            vm.deal(actors[i], 1e30);
            usdt.mint(actors[i], 1e30);
            vm.startPrank(actors[i]);
            usdt.approve(address(hub), type(uint256).max);
            hub.activateProfile();
            vm.stopPrank();
        }
        handler = new Handler(hub, usdt, actors);
        targetContract(address(handler));
    }

    /// @dev Core solvency: the hub holds exactly the sum of open escrows, per token.
    function invariant_balanceEqualsTotalEscrowed() public view {
        assertEq(address(hub).balance, hub.totalEscrowed(address(0)), "native");
        assertEq(usdt.balanceOf(address(hub)), hub.totalEscrowed(address(usdt)), "usdt");
    }

    /// @dev Accounting matches an independent ghost ledger (no double finalisation, no leaks).
    function invariant_matchesGhostLedger() public view {
        assertEq(hub.totalEscrowed(address(0)), handler.ghostOpen(address(0)));
        assertEq(hub.totalEscrowed(address(usdt)), handler.ghostOpen(address(usdt)));
        assertEq(handler.ghostIn(address(0)) - handler.ghostOut(address(0)), address(hub).balance);
    }
}
