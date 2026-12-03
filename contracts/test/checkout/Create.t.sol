// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {PulseCheckout} from "../../src/PulseCheckout.sol";
import {MockERC20, MockFeeToken} from "../mocks/MockERC20.sol";
import {CheckoutBase} from "./CheckoutBase.t.sol";

contract CheckoutConstructorTest is CheckoutBase {
    function test_constructor_setsEverything() public view {
        assertEq(c.owner(), owner);
        assertEq(c.arbiter(), arbiter);
        assertEq(address(c.agentId()), address(agent));
        assertEq(c.usdt(), address(usdt));
        assertEq(address(c.nativeUsdFeed()), address(feed));
        assertEq(c.maxStaleness(), STALENESS);
        assertEq(c.bondBps(), 10_000);
        assertEq(c.payWindow(), 15 minutes);
        assertEq(c.confirmWindow(), 60 minutes);
        assertEq(c.lapsePenaltyBps(), 1_000);
        assertEq(c.maxOrderUsdE8(), 25e8);
        assertFalse(c.paused());
    }

    function test_constructor_revertsOnBadAddresses() public {
        vm.expectRevert(PulseCheckout.InvalidAddress.selector);
        new PulseCheckout(address(0x1234), address(usdt), address(feed), STALENESS, arbiter);
        vm.expectRevert(PulseCheckout.InvalidAddress.selector);
        new PulseCheckout(address(agent), address(0x1234), address(feed), STALENESS, arbiter);
        vm.expectRevert(PulseCheckout.InvalidAddress.selector);
        new PulseCheckout(address(agent), address(usdt), address(0x1234), STALENESS, arbiter);
        vm.expectRevert(PulseCheckout.InvalidAddress.selector);
        new PulseCheckout(address(agent), address(usdt), address(feed), STALENESS, address(0));
    }

    function test_constructor_revertsOnBadStaleness() public {
        vm.expectRevert(PulseCheckout.OutOfBounds.selector);
        new PulseCheckout(address(agent), address(usdt), address(feed), 1 minutes - 1, arbiter);
        vm.expectRevert(PulseCheckout.OutOfBounds.selector);
        new PulseCheckout(address(agent), address(usdt), address(feed), 24 hours + 1, arbiter);
    }

    function test_noReceive_rejectsPlainBnb() public {
        vm.prank(buyer);
        (bool ok,) = address(c).call{value: 1 ether}("");
        assertFalse(ok);
    }
}

contract CheckoutHelperRegistryTest is CheckoutBase {
    function test_register_emitsHandle() public {
        vm.expectEmit(true, false, false, true, address(c));
        emit PulseCheckout.HelperRegistered(carol, "carol");
        vm.prank(carol);
        c.registerHelper();
        (bool registered, uint256 done, uint256 lost, string memory handle) = c.helperStats(carol);
        assertTrue(registered);
        assertEq(done, 0);
        assertEq(lost, 0);
        assertEq(handle, "carol");
    }

    function test_register_revertsWithoutAgentId() public {
        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(PulseCheckout.NotAgentIdHolder.selector, buyer));
        c.registerHelper();
    }

    function test_register_revertsTwice() public {
        vm.prank(alice);
        vm.expectRevert(PulseCheckout.AlreadyRegistered.selector);
        c.registerHelper();
    }

    function test_register_revertsWhenPaused() public {
        vm.prank(owner);
        c.pause();
        vm.prank(carol);
        vm.expectRevert(bytes4(keccak256("EnforcedPause()")));
        c.registerHelper();
    }

    function test_unregister() public {
        vm.expectEmit(true, false, false, false, address(c));
        emit PulseCheckout.HelperUnregistered(alice);
        vm.prank(alice);
        c.unregisterHelper();
        (bool registered,,,) = c.helperStats(alice);
        assertFalse(registered);
        // Can register again.
        vm.prank(alice);
        c.registerHelper();
    }

    function test_unregister_revertsIfNotRegistered() public {
        vm.prank(carol);
        vm.expectRevert(PulseCheckout.NotRegistered.selector);
        c.unregisterHelper();
    }

    function test_unregister_worksWhilePaused() public {
        vm.prank(owner);
        c.pause();
        vm.prank(alice);
        c.unregisterHelper();
    }
}

contract CheckoutCreateTest is CheckoutBase {
    function test_create_usdt() public {
        uint256 before = usdt.balanceOf(buyer);
        vm.expectEmit(true, true, true, true, address(c));
        emit PulseCheckout.OrderCreated(1, buyer, address(usdt), U_AMOUNT, U_FEE, U_AMOUNT, FIAT, COMMIT, _acceptBy());
        uint256 id = _createUsdt();
        assertEq(id, 1);
        PulseCheckout.Order memory o = c.getOrder(id);
        assertEq(o.buyer, buyer);
        assertEq(o.helper, address(0));
        assertEq(o.token, address(usdt));
        assertEq(o.amount, U_AMOUNT);
        assertEq(o.fee, U_FEE);
        assertEq(o.bond, U_AMOUNT); // 100% bond
        assertEq(o.fiatMinor, FIAT);
        assertEq(o.usdE8, 20e8);
        assertEq(o.vendorCommit, COMMIT);
        assertEq(o.acceptBy, _acceptBy());
        _assertStatus(id, PulseCheckout.Status.OPEN);
        assertEq(usdt.balanceOf(buyer), before - U_AMOUNT - U_FEE);
        assertEq(c.totalLocked(address(usdt)), U_AMOUNT + U_FEE);
        _assertSolvent();
    }

    function test_create_native() public {
        uint256 before = buyer.balance;
        uint256 id = _createNative();
        PulseCheckout.Order memory o = c.getOrder(id);
        assertEq(o.token, NATIVE);
        assertEq(o.usdE8, 18e8); // 0.03 * 600
        assertEq(o.bond, N_AMOUNT);
        assertEq(buyer.balance, before - N_AMOUNT - N_FEE);
        _assertSolvent();
    }

    function test_create_withExactApprove() public {
        vm.startPrank(buyer2);
        usdt.approve(address(c), 0);
        usdt.approve(address(c), U_AMOUNT + U_FEE);
        c.createOrder(address(usdt), U_AMOUNT, U_FEE, FIAT, COMMIT, _acceptBy());
        vm.stopPrank();
        assertEq(usdt.allowance(buyer2, address(c)), 0);
    }

    function test_create_noAgentIdNeeded_andCountsUniqueBuyers() public {
        assertEq(agent.balanceOf(buyer), 0);
        _createUsdt();
        _createNative();
        vm.prank(buyer2);
        c.createOrder(address(usdt), U_AMOUNT, U_FEE, FIAT, COMMIT, _acceptBy());
        (uint256 orders,, uint256 buyers,,) = c.stats();
        assertEq(orders, 3);
        assertEq(buyers, 2);
    }

    function test_create_zeroFeeAllowed() public {
        vm.prank(buyer);
        c.createOrder(address(usdt), U_AMOUNT, 0, FIAT, COMMIT, _acceptBy());
    }

    function test_create_feeCapBoundary() public {
        // Cap is 50% of amount: exactly half passes, one wei more reverts.
        vm.startPrank(buyer);
        c.createOrder(address(usdt), U_AMOUNT, U_AMOUNT / 2, FIAT, COMMIT, _acceptBy());
        vm.expectRevert(PulseCheckout.InvalidFee.selector);
        c.createOrder(address(usdt), U_AMOUNT, U_AMOUNT / 2 + 1, FIAT, COMMIT, _acceptBy());
        c.createOrder{value: N_AMOUNT + N_AMOUNT / 2}(NATIVE, N_AMOUNT, N_AMOUNT / 2, FIAT, COMMIT, _acceptBy());
        vm.expectRevert(PulseCheckout.InvalidFee.selector);
        c.createOrder{value: N_AMOUNT + N_AMOUNT / 2 + 1}(NATIVE, N_AMOUNT, N_AMOUNT / 2 + 1, FIAT, COMMIT, _acceptBy());
        vm.stopPrank();
    }

    function test_create_feeCap_oddAmount() public {
        // amount = 3 wei-units of 1e12: half is 1.5e12, so 1.5e12 passes and 1.5e12 + 1 reverts (no rounding gap).
        uint256 amount = 3e12;
        vm.startPrank(buyer);
        c.createOrder(address(usdt), amount, amount / 2, FIAT, COMMIT, _acceptBy());
        vm.expectRevert(PulseCheckout.InvalidFee.selector);
        c.createOrder(address(usdt), amount, amount / 2 + 1, FIAT, COMMIT, _acceptBy());
        vm.stopPrank();
    }

    function test_create_feeRevertMovesNoFunds() public {
        uint256 before = usdt.balanceOf(buyer);
        vm.prank(buyer);
        vm.expectRevert(PulseCheckout.InvalidFee.selector);
        c.createOrder(address(usdt), U_AMOUNT, U_AMOUNT, FIAT, COMMIT, _acceptBy());
        assertEq(usdt.balanceOf(buyer), before);
        assertEq(c.orderCount(), 0);
    }

    function test_create_revertsOnOtherToken() public {
        MockERC20 other = new MockERC20("Other", "OTH");
        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(PulseCheckout.TokenNotAllowed.selector, address(other)));
        c.createOrder(address(other), U_AMOUNT, U_FEE, FIAT, COMMIT, _acceptBy());
    }

    function test_create_revertsOnZeroAmountOrFiat() public {
        vm.startPrank(buyer);
        vm.expectRevert(PulseCheckout.InvalidAmount.selector);
        c.createOrder(address(usdt), 0, U_FEE, FIAT, COMMIT, _acceptBy());
        vm.expectRevert(PulseCheckout.InvalidAmount.selector);
        c.createOrder(address(usdt), U_AMOUNT, U_FEE, 0, COMMIT, _acceptBy());
        vm.stopPrank();
    }

    function test_create_revertsOnZeroCommit() public {
        vm.prank(buyer);
        vm.expectRevert(PulseCheckout.InvalidCommit.selector);
        c.createOrder(address(usdt), U_AMOUNT, U_FEE, FIAT, bytes32(0), _acceptBy());
    }

    function test_create_acceptByBoundaries() public {
        uint256 t = block.timestamp;
        vm.startPrank(buyer);
        vm.expectRevert(PulseCheckout.InvalidDeadline.selector);
        c.createOrder(address(usdt), U_AMOUNT, U_FEE, FIAT, COMMIT, uint64(t + 5 minutes - 1));
        c.createOrder(address(usdt), U_AMOUNT, U_FEE, FIAT, COMMIT, uint64(t + 5 minutes));
        c.createOrder(address(usdt), U_AMOUNT, U_FEE, FIAT, COMMIT, uint64(t + 2 hours));
        vm.expectRevert(PulseCheckout.InvalidDeadline.selector);
        c.createOrder(address(usdt), U_AMOUNT, U_FEE, FIAT, COMMIT, uint64(t + 2 hours + 1));
        vm.stopPrank();
    }

    function test_create_capBoundaryUsdt() public {
        vm.startPrank(buyer);
        c.createOrder(address(usdt), 25 ether, 0, FIAT, COMMIT, _acceptBy());
        vm.expectRevert(abi.encodeWithSelector(PulseCheckout.OrderTooLarge.selector, 25e8 + 1, 25e8));
        c.createOrder(address(usdt), 25 ether + 1e10, 0, FIAT, COMMIT, _acceptBy());
        vm.stopPrank();
    }

    function test_create_capUsesChainlinkForBnb() public {
        // $25 at $600 = 0.041666... BNB
        uint256 ok = 0.0416 ether;
        uint256 tooBig = 0.0417 ether;
        vm.startPrank(buyer);
        c.createOrder{value: ok}(NATIVE, ok, 0, FIAT, COMMIT, _acceptBy());
        vm.expectRevert(abi.encodeWithSelector(PulseCheckout.OrderTooLarge.selector, 25.02e8, 25e8));
        c.createOrder{value: tooBig}(NATIVE, tooBig, 0, FIAT, COMMIT, _acceptBy());
        vm.stopPrank();
    }

    function test_create_revertsWhenPriceStale() public {
        vm.warp(block.timestamp + STALENESS + 1);
        vm.prank(buyer);
        vm.expectRevert(PulseCheckout.PriceUnavailable.selector);
        c.createOrder{value: N_AMOUNT}(NATIVE, N_AMOUNT, 0, FIAT, COMMIT, _acceptBy());
        // USDT is still fine: valued at $1 without the oracle.
        _createUsdt();
    }

    function test_create_revertsWhenFeedBroken() public {
        feed.setShouldRevert(true);
        vm.prank(buyer);
        vm.expectRevert(PulseCheckout.PriceUnavailable.selector);
        c.createOrder{value: N_AMOUNT}(NATIVE, N_AMOUNT, 0, FIAT, COMMIT, _acceptBy());
        feed.setShouldRevert(false);
        feed.setAnswer(0);
        vm.prank(buyer);
        vm.expectRevert(PulseCheckout.PriceUnavailable.selector);
        c.createOrder{value: N_AMOUNT}(NATIVE, N_AMOUNT, 0, FIAT, COMMIT, _acceptBy());
        feed.setAnswer(PRICE);
        feed.setUpdatedAt(block.timestamp + 1); // future timestamp
        vm.prank(buyer);
        vm.expectRevert(PulseCheckout.PriceUnavailable.selector);
        c.createOrder{value: N_AMOUNT}(NATIVE, N_AMOUNT, 0, FIAT, COMMIT, _acceptBy());
    }

    function test_create_revertsOnDustUsdt() public {
        // Worth less than 1e-8 USD: no meaningful value, no price.
        vm.prank(buyer);
        vm.expectRevert(PulseCheckout.PriceUnavailable.selector);
        c.createOrder(address(usdt), 1e10 - 1, 0, FIAT, COMMIT, _acceptBy());
    }

    function test_create_revertsOnWrongMsgValue() public {
        vm.startPrank(buyer);
        vm.expectRevert(PulseCheckout.WrongMsgValue.selector);
        c.createOrder{value: N_AMOUNT}(NATIVE, N_AMOUNT, N_FEE, FIAT, COMMIT, _acceptBy());
        vm.expectRevert(PulseCheckout.WrongMsgValue.selector);
        c.createOrder{value: 1}(address(usdt), U_AMOUNT, U_FEE, FIAT, COMMIT, _acceptBy());
        vm.stopPrank();
    }

    function test_create_revertsWhenPaused() public {
        vm.prank(owner);
        c.pause();
        vm.prank(buyer);
        vm.expectRevert(bytes4(keccak256("EnforcedPause()")));
        c.createOrder(address(usdt), U_AMOUNT, U_FEE, FIAT, COMMIT, _acceptBy());
    }

    function test_create_revertsOnInsufficientAllowance() public {
        vm.startPrank(buyer2);
        usdt.approve(address(c), U_AMOUNT); // forgot the fee
        vm.expectRevert();
        c.createOrder(address(usdt), U_AMOUNT, U_FEE, FIAT, COMMIT, _acceptBy());
        vm.stopPrank();
    }

    function test_create_rejectsFeeOnTransferToken() public {
        MockFeeToken fot = new MockFeeToken();
        PulseCheckout c2 = new PulseCheckout(address(agent), address(fot), address(feed), STALENESS, arbiter);
        fot.mint(buyer, 100 ether);
        vm.startPrank(buyer);
        fot.approve(address(c2), type(uint256).max);
        vm.expectRevert(PulseCheckout.InvalidAmount.selector);
        c2.createOrder(address(fot), U_AMOUNT, 0, FIAT, COMMIT, _acceptBy());
        vm.stopPrank();
    }

    function test_create_bondFollowsBondBps() public {
        vm.prank(owner);
        c.setBondBps(2_000);
        uint256 id = _createUsdt();
        assertEq(c.getOrder(id).bond, U_AMOUNT / 5);
        // Snapshotted: a later change doesn't touch existing orders.
        vm.prank(owner);
        c.setBondBps(10_000);
        assertEq(c.getOrder(id).bond, U_AMOUNT / 5);
    }
}

contract CheckoutCancelExpireTest is CheckoutBase {
    function test_cancel_refundsInFull() public {
        uint256 id = _createUsdt();
        uint256 before = usdt.balanceOf(buyer);
        vm.expectEmit(true, true, true, true, address(c));
        emit PulseCheckout.OrderCancelled(id, buyer, address(0), PulseCheckout.CancelReason.BUYER);
        vm.prank(buyer);
        c.cancelOrder(id);
        assertEq(usdt.balanceOf(buyer), before + U_AMOUNT + U_FEE);
        _assertStatus(id, PulseCheckout.Status.CANCELLED);
        _assertSolvent();
        assertEq(c.totalLocked(address(usdt)), 0);
    }

    function test_cancel_native() public {
        uint256 id = _createNative();
        uint256 before = buyer.balance;
        vm.prank(buyer);
        c.cancelOrder(id);
        assertEq(buyer.balance, before + N_AMOUNT + N_FEE);
        _assertSolvent();
    }

    function test_cancel_revertsIfNotBuyer() public {
        uint256 id = _createUsdt();
        vm.prank(stranger);
        vm.expectRevert(PulseCheckout.NotBuyer.selector);
        c.cancelOrder(id);
    }

    function test_cancel_revertsAfterAccept() public {
        uint256 id = _createUsdt();
        _accept(id, alice);
        vm.prank(buyer);
        vm.expectRevert(_wrongStatus(PulseCheckout.Status.ACCEPTED));
        c.cancelOrder(id);
    }

    function test_cancel_revertsTwice() public {
        uint256 id = _createUsdt();
        vm.prank(buyer);
        c.cancelOrder(id);
        vm.prank(buyer);
        vm.expectRevert(_wrongStatus(PulseCheckout.Status.CANCELLED));
        c.cancelOrder(id);
    }

    function test_cancel_unknownOrder() public {
        vm.prank(buyer);
        vm.expectRevert(_wrongStatus(PulseCheckout.Status.NONE));
        c.cancelOrder(99);
    }

    function test_cancel_worksWhilePaused() public {
        uint256 id = _createUsdt();
        vm.prank(owner);
        c.pause();
        vm.prank(buyer);
        c.cancelOrder(id);
    }

    function test_expire_boundary() public {
        uint256 id = _createUsdt();
        uint64 acceptBy = c.getOrder(id).acceptBy;
        vm.warp(acceptBy);
        vm.prank(stranger);
        vm.expectRevert(PulseCheckout.TooEarly.selector);
        c.expireOrder(id);
        vm.warp(acceptBy + 1);
        uint256 before = usdt.balanceOf(buyer);
        vm.expectEmit(true, true, true, true, address(c));
        emit PulseCheckout.OrderCancelled(id, buyer, address(0), PulseCheckout.CancelReason.EXPIRED);
        vm.prank(stranger);
        c.expireOrder(id);
        assertEq(usdt.balanceOf(buyer), before + U_AMOUNT + U_FEE);
        _assertStatus(id, PulseCheckout.Status.CANCELLED);
        _assertSolvent();
    }

    function test_expire_revertsIfNotOpen() public {
        uint256 id = _createUsdt();
        _accept(id, alice);
        vm.warp(block.timestamp + 3 hours);
        vm.expectRevert(_wrongStatus(PulseCheckout.Status.ACCEPTED));
        c.expireOrder(id);
    }

    function test_expire_worksWhilePaused() public {
        uint256 id = _createUsdt();
        vm.prank(owner);
        c.pause();
        vm.warp(block.timestamp + 31 minutes);
        c.expireOrder(id);
    }
}
