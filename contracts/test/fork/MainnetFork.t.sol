// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AgentPayHub} from "../../src/AgentPayHub.sol";
import {IAgentID} from "../../src/interfaces/IAgentID.sol";

/// @dev Runs against REAL BSC mainnet contracts. Skipped unless BSC_RPC_URL, FORK_AGENT_HOLDER and
///      FORK_AGENT_HOLDER_2 are set. Run:  forge test --match-path test/fork/* -vvv
contract MainnetForkTest is Test {
    address internal constant AGENT_ID = 0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F;
    address internal constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address internal constant FEED = 0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE;

    AgentPayHub internal hub;
    address internal payer;
    address internal payee;
    address internal stranger = makeAddr("not-a-holder");
    bool internal enabled;

    function setUp() public {
        string memory rpc = vm.envOr("BSC_RPC_URL", string(""));
        payer = vm.envOr("FORK_AGENT_HOLDER", address(0));
        payee = vm.envOr("FORK_AGENT_HOLDER_2", address(0));
        enabled = bytes(rpc).length != 0 && payer != address(0) && payee != address(0);
        if (!enabled) return;

        vm.createSelectFork(rpc);
        assertEq(block.chainid, 56, "not BSC mainnet");
        hub = new AgentPayHub(AGENT_ID, USDT, FEED, 15 minutes);

        vm.deal(payer, 10 ether);
        vm.deal(payee, 10 ether);
        deal(USDT, payer, 1_000 ether);
        vm.prank(payer);
        IERC20(USDT).approve(address(hub), type(uint256).max);
    }

    modifier onlyFork() {
        if (!enabled) {
            console2.log("fork test skipped: set BSC_RPC_URL, FORK_AGENT_HOLDER, FORK_AGENT_HOLDER_2");
            vm.skip(true);
        }
        _;
    }

    function test_fork_realAgentIdInterface() public onlyFork {
        IAgentID a = IAgentID(AGENT_ID);
        assertEq(a.balanceOf(payer), 1);
        string memory handle = a.handleOf(payer);
        assertGt(bytes(handle).length, 0);
        assertEq(a.ownerOfHandle(handle), payer);
        assertEq(a.balanceOf(stranger), 0);
        console2.log("payer handle:", handle);
    }

    function test_fork_nonHolderRejected() public onlyFork {
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(AgentPayHub.NotAgentIdHolder.selector, stranger));
        hub.activateProfile();
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(AgentPayHub.RecipientNotHolder.selector, stranger));
        hub.createEscrow{value: 1}(stranger, address(0), 1, uint64(block.timestamp + 1 days), "INR", 100, "");
    }

    function test_fork_profileBindsRealHandle() public onlyFork {
        vm.prank(payee);
        hub.activateProfile();
        string memory handle = IAgentID(AGENT_ID).handleOf(payee);
        assertEq(hub.getProfile(payee).nameHash, keccak256(bytes(handle)));
        assertEq(hub.resolveActiveProfile(string.concat(handle, ".ai")), payee);
    }

    function test_fork_payInstant_nativeAndUsdt_withRealOracle() public onlyFork {
        vm.prank(payee);
        hub.activateProfile();

        uint256 q = hub.quoteUsdValueE8(address(0), 1 ether);
        console2.log("1 native coin in USD (e8):", q);
        assertGt(q, 0, "real Chainlink feed should be fresh");

        uint256 b0 = payee.balance;
        vm.prank(payer);
        hub.payInstant{value: 0.002 ether}(payee, address(0), 0.002 ether, "INR", 100, "chai");
        assertEq(payee.balance, b0 + 0.002 ether);

        uint256 u0 = IERC20(USDT).balanceOf(payee);
        vm.prank(payer);
        hub.payInstant(payee, USDT, 1 ether, "USD", 100, "");
        assertEq(IERC20(USDT).balanceOf(payee), u0 + 1 ether);
        assertEq(address(hub).balance, 0);
        assertEq(IERC20(USDT).balanceOf(address(hub)), 0);
    }

    function test_fork_escrow_usdt_createRelease() public onlyFork {
        vm.prank(payer);
        uint256 id = hub.createEscrow(payee, USDT, 5 ether, uint64(block.timestamp + 1 days), "USD", 500, "task");
        assertEq(IERC20(USDT).balanceOf(address(hub)), 5 ether);
        assertEq(hub.totalEscrowed(USDT), 5 ether);
        uint256 u0 = IERC20(USDT).balanceOf(payee);
        vm.prank(payer);
        hub.releaseEscrow(id);
        assertEq(IERC20(USDT).balanceOf(payee), u0 + 5 ether);
        assertEq(hub.trustScore(payee), 1);
        assertEq(IERC20(USDT).balanceOf(address(hub)), 0);
    }

    function test_fork_escrow_native_refundAfterExpiry() public onlyFork {
        vm.prank(payer);
        uint256 id = hub.createEscrow{value: 0.01 ether}(
            payee, address(0), 0.01 ether, uint64(block.timestamp + 1 hours), "INR", 1, ""
        );
        vm.warp(block.timestamp + 1 hours + 1);
        uint256 b0 = payer.balance;
        vm.prank(payee);
        hub.refundExpiredEscrow(id);
        assertEq(payer.balance, b0 + 0.01 ether);
        assertEq(address(hub).balance, 0);
    }

    function test_fork_split_native() public onlyFork {
        vm.prank(payee);
        hub.activateProfile();
        vm.prank(payee);
        uint256 id =
            hub.createSplitBill(payee, address(0), 0.001 ether, 2, uint64(block.timestamp + 1 days), "INR", 10000, "");
        uint256 b0 = payee.balance;
        vm.prank(payer);
        hub.paySplitShare{value: 0.001 ether}(id);
        assertEq(payee.balance, b0 + 0.001 ether);
        assertEq(hub.getSplit(id).sharesPaid, 1);
    }
}
