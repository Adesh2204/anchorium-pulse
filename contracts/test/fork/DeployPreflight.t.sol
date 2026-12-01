// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {Deploy, IERC20Meta, IFeedMeta} from "../../script/Deploy.s.sol";

/// @dev Each Deploy.preflight() check against the REAL BSC mainnet contracts: the real addresses pass, and each
///      check fails with its own message when one fact is mocked wrong. Skipped unless BSC_RPC_URL is set.
///      Run:  forge test --match-path test/fork/DeployPreflight.t.sol -vvv
contract DeployPreflightForkTest is Test {
    address internal constant AGENT_ID = 0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F;
    address internal constant USDT = 0x55d398326f99059fF775485246999027B3197955;
    address internal constant FEED = 0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE;

    Deploy internal d;
    bool internal enabled;
    address internal empty = makeAddr("no-code-here");

    function setUp() public {
        string memory rpc = vm.envOr("BSC_RPC_URL", string(""));
        enabled = bytes(rpc).length != 0;
        if (!enabled) return;
        vm.createSelectFork(rpc);
        d = new Deploy();
    }

    modifier onlyFork() {
        if (!enabled) {
            console2.log("preflight fork test skipped: set BSC_RPC_URL");
            vm.skip(true);
        }
        _;
    }

    function _expectFail(string memory reason) internal {
        vm.expectRevert(bytes(reason));
        d.preflight(AGENT_ID, USDT, FEED);
    }

    /// Mocks latestRoundData() to return `answer` updated at `updatedAt`.
    function _mockRound(int256 answer, uint256 updatedAt) internal {
        vm.mockCall(
            FEED,
            abi.encodeWithSelector(IFeedMeta.latestRoundData.selector),
            abi.encode(uint80(1), answer, updatedAt, updatedAt, uint80(1))
        );
    }

    function test_preflight_realMainnetAddressesPass() public view {
        if (!enabled) return;
        d.preflight(AGENT_ID, USDT, FEED);
        assertEq(IERC20Meta(USDT).symbol(), "USDT"); // BscScan shows "BSC-USD"; the contract's own symbol() is USDT
    }

    function test_preflight_noAgentIdCode() public onlyFork {
        vm.expectRevert(bytes("preflight: no contract at Agent ID address"));
        d.preflight(empty, USDT, FEED);
    }

    function test_preflight_noUsdtCode() public onlyFork {
        vm.expectRevert(bytes("preflight: no contract at USDT address"));
        d.preflight(AGENT_ID, empty, FEED);
    }

    function test_preflight_noFeedCode() public onlyFork {
        vm.expectRevert(bytes("preflight: no contract at Chainlink feed address"));
        d.preflight(AGENT_ID, USDT, empty);
    }

    function test_preflight_usdtWrongDecimals() public onlyFork {
        vm.mockCall(USDT, abi.encodeWithSelector(IERC20Meta.decimals.selector), abi.encode(uint8(6)));
        _expectFail("preflight: USDT must have 18 decimals");
    }

    function test_preflight_usdtWrongSymbol() public onlyFork {
        vm.mockCall(USDT, abi.encodeWithSelector(IERC20Meta.symbol.selector), abi.encode("BSC-USD"));
        _expectFail("preflight: USDT symbol mismatch");
    }

    function test_preflight_feedWrongDecimals() public onlyFork {
        vm.mockCall(FEED, abi.encodeWithSelector(IFeedMeta.decimals.selector), abi.encode(uint8(18)));
        _expectFail("preflight: feed must have 8 decimals (wrong BNB/USD feed?)");
    }

    function test_preflight_feedWrongDescription() public onlyFork {
        vm.mockCall(FEED, abi.encodeWithSelector(IFeedMeta.description.selector), abi.encode("ETH / USD"));
        _expectFail("preflight: feed is not BNB / USD");
    }

    function test_preflight_priceNotPositive() public onlyFork {
        _mockRound(0, block.timestamp);
        _expectFail("preflight: feed price <= 0");
    }

    function test_preflight_timestampZero() public onlyFork {
        _mockRound(600e8, 0);
        _expectFail("preflight: feed timestamp invalid");
    }

    function test_preflight_timestampInFuture() public onlyFork {
        _mockRound(600e8, block.timestamp + 1);
        _expectFail("preflight: feed timestamp invalid");
    }

    function test_preflight_stale() public onlyFork {
        vm.warp(block.timestamp + 16 minutes); // the real feed's last update is now older than 15 minutes
        _expectFail("preflight: feed price is stale");
    }

    function test_preflight_priceTooLow() public onlyFork {
        _mockRound(9e8, block.timestamp);
        _expectFail("preflight: BNB price outside $10-$100,000");
    }

    function test_preflight_priceTooHigh() public onlyFork {
        _mockRound(100_001e8, block.timestamp);
        _expectFail("preflight: BNB price outside $10-$100,000");
    }
}
