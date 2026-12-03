// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {PulseCheckout} from "../src/PulseCheckout.sol";

interface IERC20Meta {
    function decimals() external view returns (uint8);
    function symbol() external view returns (string memory);
}

interface IFeedMeta {
    function decimals() external view returns (uint8);
    function description() external view returns (string memory);
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80);
}

interface IAgentIDMeta {
    function balanceOf(address) external view returns (uint256);
    function handleOf(address) external view returns (string memory);
}

/// @title DeployCheckout (BSC mainnet only)
/// @notice Deploys PulseCheckout on chain 56 with the real Agent ID, USDT and Chainlink BNB/USD feed. Imports no
///         mocks. AgentPayHub is not deployed in v1.
/// @dev Signed by a human with a Foundry keystore. Nothing here reads or prints a key.
///      Dry run:   ARBITER_ADDRESS=0x... INR_PER_USD_E2=8840 forge script script/DeployCheckout.s.sol --rpc-url bsc --account deployer
///      Broadcast: add --broadcast --verify   (writes deployments/56-checkout.json)
contract DeployCheckout is Script {
    address internal constant MAINNET_AGENT_ID = 0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F;
    address internal constant MAINNET_USDT = 0x55d398326f99059fF775485246999027B3197955;
    address internal constant MAINNET_FEED = 0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE;
    /// Feed heartbeat ~27-30 s; 40 rounds sampled on 2026-12-03 had gaps of 11-35 s. 5 min = heartbeat + a wide
    /// margin: a brief feed hiccup pauses only NEW BNB orders (USDT, the default, needs no price).
    uint256 internal constant MAINNET_STALENESS = 5 minutes;

    function run() external returns (PulseCheckout c) {
        require(block.chainid == 56, "DeployCheckout is mainnet-only (use an anvil --fork-url of BSC for rehearsals)");
        address arbiter = vm.envAddress("ARBITER_ADDRESS");
        preflight(MAINNET_AGENT_ID, MAINNET_USDT, MAINNET_FEED, arbiter);

        uint256 gasBefore = gasleft();
        vm.startBroadcast();
        c = new PulseCheckout(MAINNET_AGENT_ID, MAINNET_USDT, MAINNET_FEED, MAINNET_STALENESS, arbiter);
        vm.stopBroadcast();
        uint256 gasUsed = gasBefore - gasleft();

        console2.log("PulseCheckout:", address(c));
        console2.log("owner:", c.owner());
        console2.log("arbiter:", c.arbiter());
        _printCost(gasUsed);

        if (vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume)) {
            _write(c);
        } else {
            console2.log("dry run: deployments file not written");
        }
    }

    /// @notice Read-only checks against live mainnet before anything is broadcast. Any failure aborts.
    function preflight(address agentId_, address usdt_, address feed_, address arbiter_) public view {
        require(agentId_.code.length > 0, "preflight: no contract at Agent ID address");
        require(usdt_.code.length > 0, "preflight: no contract at USDT address");
        require(feed_.code.length > 0, "preflight: no contract at Chainlink feed address");
        require(arbiter_ != address(0), "preflight: arbiter is zero");

        // Agent ID answers the two calls the contract relies on (balanceOf, handleOf).
        IAgentIDMeta(agentId_).balanceOf(address(0xdead));
        IAgentIDMeta(agentId_).handleOf(address(0xdead));

        require(IERC20Meta(usdt_).decimals() == 18, "preflight: USDT must have 18 decimals");
        require(
            keccak256(bytes(IERC20Meta(usdt_).symbol())) == keccak256(bytes("USDT")), "preflight: USDT symbol mismatch"
        );

        IFeedMeta feed = IFeedMeta(feed_);
        require(feed.decimals() == 8, "preflight: feed must have 8 decimals");
        require(keccak256(bytes(feed.description())) == keccak256(bytes("BNB / USD")), "preflight: feed is not BNB / USD");
        (, int256 answer,, uint256 updatedAt,) = feed.latestRoundData();
        require(answer > 0, "preflight: feed price <= 0");
        require(updatedAt != 0 && updatedAt <= block.timestamp, "preflight: feed timestamp invalid");
        require(block.timestamp - updatedAt <= MAINNET_STALENESS, "preflight: feed price is stale");
        require(answer >= 10e8 && answer <= 100_000e8, "preflight: BNB price outside $10-$100,000");
    }

    /// @dev Deploy cost from the measured gas, the current gas price and the live Chainlink BNB price. Rupees only
    ///      when INR_PER_USD is given (no made-up FX rate).
    function _printCost(uint256 gasUsed) internal view {
        uint256 gasPrice = tx.gasprice;
        uint256 costWei = gasUsed * gasPrice;
        (, int256 answer,,,) = IFeedMeta(MAINNET_FEED).latestRoundData();
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 usdE8 = (costWei * uint256(answer)) / 1e18;
        console2.log("deploy gas (measured):", gasUsed);
        console2.log("gas price (wei):", gasPrice);
        console2.log("cost (wei of BNB):", costWei);
        console2.log("cost (USD cents):", usdE8 / 1e6);
        uint256 inrPerUsdE2 = vm.envOr("INR_PER_USD_E2", uint256(0));
        if (inrPerUsdE2 == 0) {
            console2.log("cost in INR: set INR_PER_USD_E2 (e.g. 8840 for 88.40) to print it");
        } else {
            console2.log("cost (INR paise):", (usdE8 * inrPerUsdE2) / 1e8);
        }
    }

    function _write(PulseCheckout c) internal {
        string memory k = "checkout";
        vm.serializeUint(k, "chainId", block.chainid);
        vm.serializeAddress(k, "PulseCheckout", address(c));
        vm.serializeAddress(k, "agentId", MAINNET_AGENT_ID);
        vm.serializeAddress(k, "usdt", MAINNET_USDT);
        vm.serializeAddress(k, "nativeUsdFeed", MAINNET_FEED);
        vm.serializeAddress(k, "arbiter", c.arbiter());
        vm.serializeAddress(k, "owner", c.owner());
        string memory json = vm.serializeUint(k, "deployBlock", block.number);
        vm.writeJson(json, vm.envOr("DEPLOYMENTS_OUT", string("deployments/56-checkout.json")));
    }
}
