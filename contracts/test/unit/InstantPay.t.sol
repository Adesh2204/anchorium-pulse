// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {BaseTest} from "../Base.t.sol";
import {AgentPayHub} from "../../src/AgentPayHub.sol";
import {MockERC20} from "../mocks/MockERC20.sol";

/// @dev Rejects native coin; used to prove TransferFailed.
contract RejectingReceiver {
    receive() external payable {
        revert("no");
    }
}

/// @dev Module 3: instant pay + oracle labelling.
contract InstantPayTest is BaseTest {
    function setUp() public override {
        super.setUp();
        _activate(alice);
    }

    // ── happy paths ──────────────────────────────────────────────────────────────

    function test_payNative_forwardsDirectly() public {
        uint256 amount = 0.1 ether; // $60
        uint256 before = alice.balance;

        vm.expectEmit(true, true, true, true, address(hub));
        emit AgentPayHub.PaymentSent(bob, alice, NATIVE, amount, INR, 5000, 60e8, "chai");
        vm.prank(bob);
        hub.payInstant{value: amount}(alice, NATIVE, amount, INR, 5000, "chai");

        assertEq(alice.balance, before + amount);
        assertEq(address(hub).balance, 0, "hub never holds instant funds");
        assertEq(hub.getProfile(bob).paymentsSent, 1);
        assertEq(hub.getProfile(alice).paymentsReceived, 1);
        assertEq(hub.trustScore(alice), 0, "instant pay never raises trust");
        assertEq(hub.volumeByToken(NATIVE), amount);
        assertEq(hub.totalUsdVolumeE8(), 60e8);
    }

    function test_payUsdt_forwardsDirectly() public {
        uint256 amount = 12.5 ether; // 12.5 USDT
        uint256 before = usdt.balanceOf(alice);

        vm.expectEmit(true, true, true, true, address(hub));
        emit AgentPayHub.PaymentSent(bob, alice, address(usdt), amount, USD, 1250, 12.5e8, "");
        vm.prank(bob);
        hub.payInstant(alice, address(usdt), amount, USD, 1250, "");

        assertEq(usdt.balanceOf(alice), before + amount);
        assertEq(usdt.balanceOf(address(hub)), 0);
    }

    function test_memoExactly64Bytes() public {
        string memory memo = "0123456789012345678901234567890123456789012345678901234567890123";
        assertEq(bytes(memo).length, 64);
        vm.prank(bob);
        hub.payInstant{value: 1}(alice, NATIVE, 1, INR, 1, memo);
    }

    // ── reverts ──────────────────────────────────────────────────────────────────

    function test_revert_selfPayment() public {
        vm.prank(alice);
        vm.expectRevert(AgentPayHub.SelfPayment.selector);
        hub.payInstant{value: 1}(alice, NATIVE, 1, INR, 1, "");
    }

    function test_revert_inactiveRecipient() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(AgentPayHub.ProfileNotActive.selector, bob));
        hub.payInstant{value: 1}(bob, NATIVE, 1, INR, 1, "");
    }

    function test_revert_zeroAmount() public {
        vm.prank(bob);
        vm.expectRevert(AgentPayHub.InvalidAmount.selector);
        hub.payInstant(alice, NATIVE, 0, INR, 1, "");
    }

    function test_revert_wrongMsgValue_native() public {
        vm.startPrank(bob);
        vm.expectRevert(AgentPayHub.WrongMsgValue.selector);
        hub.payInstant{value: 1}(alice, NATIVE, 2, INR, 1, "");
        vm.expectRevert(AgentPayHub.WrongMsgValue.selector);
        hub.payInstant{value: 3}(alice, NATIVE, 2, INR, 1, "");
        vm.stopPrank();
    }

    function test_revert_wrongMsgValue_token() public {
        vm.prank(bob);
        vm.expectRevert(AgentPayHub.WrongMsgValue.selector);
        hub.payInstant{value: 1}(alice, address(usdt), 1 ether, USD, 100, "");
    }

    function test_revert_tokenNotAllowed() public {
        MockERC20 other = new MockERC20("X", "X");
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(AgentPayHub.TokenNotAllowed.selector, address(other)));
        hub.payInstant(alice, address(other), 1, USD, 1, "");
    }

    function test_revert_fiatNotAllowed() public {
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(AgentPayHub.FiatNotAllowed.selector, bytes3("GBP")));
        hub.payInstant{value: 1}(alice, NATIVE, 1, "GBP", 1, "");
    }

    function test_revert_memoTooLong() public {
        string memory memo = "01234567890123456789012345678901234567890123456789012345678901234"; // 65
        vm.prank(bob);
        vm.expectRevert(AgentPayHub.MemoTooLong.selector);
        hub.payInstant{value: 1}(alice, NATIVE, 1, INR, 1, memo);
    }

    function test_revert_transferFailed() public {
        RejectingReceiver r = new RejectingReceiver();
        vm.mockCall(address(agent), abi.encodeWithSignature("balanceOf(address)", address(r)), abi.encode(1));
        vm.mockCall(address(agent), abi.encodeWithSignature("handleOf(address)", address(r)), abi.encode("r"));
        vm.prank(address(r));
        hub.activateProfile();
        vm.prank(bob);
        vm.expectRevert(AgentPayHub.TransferFailed.selector);
        hub.payInstant{value: 1}(address(r), NATIVE, 1, INR, 1, "");
    }

    function test_revert_insufficientAllowance() public {
        vm.prank(bob);
        usdt.approve(address(hub), 0);
        vm.prank(bob);
        vm.expectRevert();
        hub.payInstant(alice, address(usdt), 1 ether, USD, 100, "");
    }

    // ── oracle never blocks ─────────────────────────────────────────────────────

    function test_oracle_stalePrice_zeroButPays() public {
        vm.warp(block.timestamp + STALENESS + 1);
        _payAndExpectUsd(0);
    }

    function test_oracle_atStalenessBoundary_stillPriced() public {
        vm.warp(block.timestamp + STALENESS);
        _payAndExpectUsd(60e8);
    }

    function test_oracle_negativePrice_zeroButPays() public {
        feed.setAnswer(-1);
        _payAndExpectUsd(0);
    }

    function test_oracle_zeroPrice_zeroButPays() public {
        feed.setAnswer(0);
        _payAndExpectUsd(0);
    }

    function test_oracle_futureTimestamp_zeroButPays() public {
        feed.setUpdatedAt(block.timestamp + 1);
        _payAndExpectUsd(0);
    }

    function test_oracle_revertingFeed_zeroButPays() public {
        feed.setShouldRevert(true);
        _payAndExpectUsd(0);
    }

    function test_oracle_malformedReturn_zeroButPays() public {
        vm.mockCall(address(feed), abi.encodeWithSignature("latestRoundData()"), hex"01");
        _payAndExpectUsd(0);
    }

    function test_quoteUsdValue() public {
        assertEq(hub.quoteUsdValueE8(NATIVE, 1 ether), 600e8);
        assertEq(hub.quoteUsdValueE8(address(usdt), 3 ether), 3e8);
        assertEq(hub.quoteUsdValueE8(makeAddr("unknownToken"), 1 ether), 0);
    }

    function _payAndExpectUsd(uint256 expected) internal {
        uint256 amount = 0.1 ether;
        uint256 before = alice.balance;
        vm.expectEmit(true, true, true, true, address(hub));
        emit AgentPayHub.PaymentSent(bob, alice, NATIVE, amount, INR, 1, expected, "");
        vm.prank(bob);
        hub.payInstant{value: amount}(alice, NATIVE, amount, INR, 1, "");
        assertEq(alice.balance, before + amount, "payment still succeeds");
    }

    // ── fuzz ─────────────────────────────────────────────────────────────────────

    function testFuzz_payNative(uint256 amount) public {
        amount = bound(amount, 1, 1_000 ether);
        uint256 before = alice.balance;
        vm.prank(bob);
        hub.payInstant{value: amount}(alice, NATIVE, amount, INR, 1, "");
        assertEq(alice.balance, before + amount);
        assertEq(address(hub).balance, 0);
        assertEq(hub.totalUsdVolumeE8(), amount * 600e8 / 1e18);
    }

    function testFuzz_payUsdt(uint256 amount) public {
        amount = bound(amount, 1, 1_000_000 ether);
        vm.prank(bob);
        hub.payInstant(alice, address(usdt), amount, USD, 1, "");
        assertEq(usdt.balanceOf(address(hub)), 0);
        assertEq(hub.totalUsdVolumeE8(), amount / 1e10);
    }
}
