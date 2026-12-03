// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PulseCheckout} from "../../src/PulseCheckout.sol";
import {IAgentID} from "../../src/interfaces/IAgentID.sol";
import {DeployCheckout} from "../../script/DeployCheckout.s.sol";

/// @dev PulseCheckout against REAL BSC mainnet contracts: Agent ID, USDT, Chainlink BNB/USD.
///      Helpers are two real Agent ID holders found from recent mint (Transfer from 0x0) events, so no third-party
///      address is committed to the repo. The buyer is a fresh EOA with no Agent ID (the phone-buyer case).
///      Skipped unless BSC_RPC_URL is set. Run:  BSC_RPC_URL=... forge test --match-path test/fork/CheckoutFork* -vv
contract CheckoutForkTest is Test {
    address internal constant AGENT_ID = 0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F;
    address internal constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address internal constant FEED = 0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE;
    bytes32 internal constant TRANSFER = keccak256("Transfer(address,address,uint256)");

    PulseCheckout internal c;
    address internal helper1;
    address internal helper2;
    address internal buyer = makeAddr("phone-buyer");
    address internal arbiter = makeAddr("team-arbiter");
    bytes32 internal constant COMMIT = keccak256(abi.encode(bytes32("salt"), "shop@okaxis"));
    bool internal enabled;

    function setUp() public {
        string memory rpc = vm.envOr("BSC_RPC_URL", string(""));
        if (bytes(rpc).length == 0) return;
        vm.createSelectFork(rpc);
        assertEq(block.chainid, 56, "not BSC mainnet");
        (helper1, helper2) = _findHolders();
        enabled = true;

        c = new PulseCheckout(AGENT_ID, USDT, FEED, 5 minutes, arbiter); // same as DeployCheckout
        vm.prank(helper1);
        c.registerHelper();
        vm.prank(helper2);
        c.registerHelper();

        address[3] memory people = [buyer, helper1, helper2];
        for (uint256 i; i < people.length; ++i) {
            vm.deal(people[i], 5 ether);
            deal(USDT, people[i], 500 ether);
            vm.prank(people[i]);
            IERC20(USDT).approve(address(c), type(uint256).max);
        }
    }

    modifier onlyFork() {
        if (!enabled) {
            console2.log("fork test skipped: set BSC_RPC_URL");
            vm.skip(true);
        }
        _;
    }

    /// @dev Two distinct EOAs that minted an Agent ID recently and still hold it with a handle.
    function _findHolders() internal returns (address a, address b) {
        bytes32[] memory topics = new bytes32[](2);
        topics[0] = TRANSFER;
        topics[1] = bytes32(0); // from = 0x0: mints
        uint256 to = block.number;
        for (uint256 step; step < 20 && b == address(0); ++step) {
            uint256 from = to - 4_999;
            Vm.EthGetLogs[] memory logs = vm.eth_getLogs(from, to, AGENT_ID, topics);
            for (uint256 i; i < logs.length && b == address(0); ++i) {
                address h = address(uint160(uint256(logs[i].topics[2])));
                if (h == a || h.code.length != 0) continue;
                if (IAgentID(AGENT_ID).balanceOf(h) != 1 || bytes(IAgentID(AGENT_ID).handleOf(h)).length == 0) continue;
                if (a == address(0)) a = h;
                else b = h;
            }
            to = from - 1;
        }
        require(b != address(0), "fork: could not find two Agent ID holders");
    }

    function _create(address token, uint256 amount) internal returns (uint256 id) {
        uint256 fee = amount / 50;
        vm.prank(buyer);
        id = c.createOrder{value: token == address(0) ? amount + fee : 0}(
            token, amount, fee, 50_000, COMMIT, uint64(block.timestamp + 30 minutes)
        );
    }

    function _accept(uint256 id, address h) internal {
        PulseCheckout.Order memory o = c.getOrder(id);
        vm.prank(h);
        c.accept{value: o.token == address(0) ? o.bond : 0}(id);
    }

    function _paid(address token, uint256 amount, address h) internal returns (uint256 id) {
        id = _create(token, amount);
        _accept(id, h);
        vm.prank(h);
        c.markPaid(id, keccak256(abi.encode(id, "412345678901")));
    }

    function _bal(address token, address who) internal view returns (uint256) {
        return token == address(0) ? who.balance : IERC20(token).balanceOf(who);
    }

    function _solvent() internal view {
        assertEq(address(c).balance, c.totalLocked(address(0)), "native");
        assertEq(IERC20(USDT).balanceOf(address(c)), c.totalLocked(USDT), "usdt");
    }

    // ── tests ────────────────────────────────────────────────────────────────────

    function test_fork_realHelpers() public onlyFork {
        assertEq(IAgentID(AGENT_ID).balanceOf(buyer), 0, "buyer needs no Agent ID");
        (bool reg,,, string memory handle) = c.helperStats(helper1);
        assertTrue(reg);
        console2.log("helper1 handle:", handle);
        (,,, handle) = c.helperStats(helper2);
        console2.log("helper2 handle:", handle);
    }

    function test_fork_realChainlinkCap() public onlyFork {
        uint256 usd = c.quoteUsdValueE8(address(0), 1 ether);
        assertGt(usd, 10e8);
        console2.log("1 BNB in USD (e8):", usd);
        // $30 of BNB is over the $25 cap.
        uint256 tooMuch = (30e8 * 1e18) / usd;
        vm.prank(buyer);
        vm.expectRevert();
        c.createOrder{value: tooMuch}(address(0), tooMuch, 0, 1, COMMIT, uint64(block.timestamp + 30 minutes));
    }

    function test_fork_happyPath_usdt() public onlyFork {
        uint256 id = _paid(USDT, 6 ether, helper1);
        uint256 before = _bal(USDT, helper1);
        vm.prank(buyer);
        c.confirm(id);
        assertEq(_bal(USDT, helper1) - before, 6 ether + 0.12 ether + 6 ether);
        (, uint256 done,,) = c.helperStats(helper1);
        assertEq(done, 1);
        _solvent();
    }

    function test_fork_happyPath_bnb() public onlyFork {
        uint256 amount = 0.01 ether;
        uint256 id = _paid(address(0), amount, helper1);
        vm.warp(block.timestamp + 61 minutes); // buyer silent
        uint256 before = _bal(address(0), helper1);
        c.finalize(id);
        assertEq(_bal(address(0), helper1) - before, amount + amount / 50 + amount);
        _solvent();
    }

    function test_fork_cancel_and_expire() public onlyFork {
        uint256 a = _create(USDT, 5 ether);
        uint256 b = _create(address(0), 0.01 ether);
        uint256 u0 = _bal(USDT, buyer);
        vm.prank(buyer);
        c.cancelOrder(a);
        assertEq(_bal(USDT, buyer) - u0, 5.1 ether);
        vm.warp(block.timestamp + 31 minutes);
        uint256 n0 = _bal(address(0), buyer);
        c.expireOrder(b);
        assertEq(_bal(address(0), buyer) - n0, 0.0102 ether);
        _solvent();
    }

    function test_fork_lapse_thenSecondHelper() public onlyFork {
        // BNB first: each round warps 16 min, which makes the frozen fork's Chainlink price stale for new BNB orders
        // (createOrder fails closed on a stale price, as it should). USDT needs no price.
        for (uint256 i; i < 2; ++i) {
            address token = i == 0 ? address(0) : USDT;
            uint256 amount = i == 0 ? 0.01 ether : 10 ether;
            uint256 id = _create(token, amount);
            _accept(id, helper1);
            vm.warp(block.timestamp + 16 minutes);
            uint256 b0 = _bal(token, buyer);
            c.lapse(id);
            assertEq(_bal(token, buyer) - b0, amount / 10, "penalty to buyer");
            _accept(id, helper2);
            vm.prank(helper2);
            c.markPaid(id, keccak256(abi.encode(id, "412345678901")));
            vm.prank(buyer);
            c.confirm(id);
            assertEq(uint8(c.getOrder(id).status), uint8(PulseCheckout.Status.COMPLETED));
        }
        _solvent();
    }

    function test_fork_dispute_helperWins_bnb() public onlyFork {
        uint256 id = _paid(address(0), 0.01 ether, helper1);
        vm.prank(buyer);
        c.dispute(id);
        uint256 before = _bal(address(0), helper1);
        vm.prank(arbiter);
        c.resolve(id, true);
        assertEq(_bal(address(0), helper1) - before, 0.0202 ether);
        _solvent();
    }

    function test_fork_dispute_buyerWins_usdt() public onlyFork {
        uint256 id = _paid(USDT, 10 ether, helper1);
        vm.prank(buyer);
        c.dispute(id);
        uint256 before = _bal(USDT, buyer);
        vm.prank(arbiter);
        c.resolve(id, false);
        assertEq(_bal(USDT, buyer) - before, 20.2 ether);
        (,, uint256 lost,) = c.helperStats(helper1);
        assertEq(lost, 1);
        _solvent();
    }

    function test_fork_dispute_timeout() public onlyFork {
        uint256 id = _paid(USDT, 10 ether, helper2);
        vm.prank(buyer);
        c.dispute(id);
        vm.warp(block.timestamp + 72 hours + 1);
        uint256 b0 = _bal(USDT, buyer);
        uint256 h0 = _bal(USDT, helper2);
        c.resolveTimeout(id);
        assertEq(_bal(USDT, buyer) - b0, 10.2 ether);
        assertEq(_bal(USDT, helper2) - h0, 10 ether);
        _solvent();
    }

    function test_fork_twoHelpersRace() public onlyFork {
        uint256 id = _create(USDT, 5 ether);
        _accept(id, helper1);
        vm.prank(helper2);
        vm.expectRevert(abi.encodeWithSelector(PulseCheckout.WrongStatus.selector, PulseCheckout.Status.ACCEPTED));
        c.accept(id);
    }

    function test_fork_deployPreflight() public onlyFork {
        DeployCheckout d = new DeployCheckout();
        d.preflight(AGENT_ID, USDT, FEED, arbiter);
        vm.expectRevert(bytes("preflight: no contract at Agent ID address"));
        d.preflight(address(0x1234), USDT, FEED, arbiter);
        vm.expectRevert(bytes("preflight: feed is not BNB / USD"));
        d.preflight(AGENT_ID, USDT, 0x9ef1B8c0E4F7dc8bF5719Ea496883DC6401d5b2e, arbiter); // ETH/USD
        vm.expectRevert(bytes("preflight: arbiter is zero"));
        d.preflight(AGENT_ID, USDT, FEED, address(0));
    }
}
