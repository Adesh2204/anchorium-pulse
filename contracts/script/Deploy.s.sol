// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {AgentPayHub} from "../src/AgentPayHub.sol";

interface IERC20Meta {
    function decimals() external view returns (uint8);
    function symbol() external view returns (string memory);
}

interface IFeedMeta {
    function decimals() external view returns (uint8);
    function description() external view returns (string memory);
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80);
}

/// @title Deploy (BSC mainnet only)
/// @notice Deploys AgentPayHub on chain 56 with the real Agent ID, USDT and Chainlink BNB/USD feed.
///         Imports no mocks and mints nothing. Testnet and Anvil use script/DeployDev.s.sol.
///         Every address was checked against an official source on 2026-12-01, see docs/MAINNET_AUDIT.md.
/// @dev Dry run:  forge script script/Deploy.s.sol --rpc-url bsc --account deployer
///      Broadcast: add --broadcast. Then ./script/record-deployment.sh 56
contract Deploy is Script {
    /// SPACE ID Agent ID ("AI"), soulbound ERC-721. Source: Binance hackathon announcement.
    address internal constant MAINNET_AGENT_ID = 0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F;
    /// Tether USD (BEP-20), 18 decimals. Source: BNB Chain explorer asset USDT-6D8.
    address internal constant MAINNET_USDT = 0x55d398326f99059fF775485246999027B3197955;
    /// Chainlink BNB / USD, 8 decimals, 0.1% deviation, 27 s heartbeat. Source: Chainlink feed directory (bnb-usd).
    address internal constant MAINNET_FEED = 0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE;
    /// Price older than this is refused. Generous next to the 27 s heartbeat so an RPC lag never blocks payments.
    uint256 internal constant MAINNET_STALENESS = 15 minutes;

    function run() external returns (AgentPayHub hub) {
        require(block.chainid == 56, "Deploy.s.sol is mainnet-only; use DeployDev.s.sol for 97/31337");
        preflight(MAINNET_AGENT_ID, MAINNET_USDT, MAINNET_FEED);

        vm.startBroadcast();
        hub = new AgentPayHub(MAINNET_AGENT_ID, MAINNET_USDT, MAINNET_FEED, MAINNET_STALENESS);
        vm.stopBroadcast();

        console2.log("AgentPayHub:", address(hub));
        console2.log("owner:", hub.owner());
        // A dry run must not leave a deployments/56.json pointing at a simulated address.
        if (vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume)) {
            _write(hub);
        } else {
            console2.log("dry run: deployments file not written");
        }
    }

    /// @notice Read-only checks against live mainnet before anything is broadcast. Any failure aborts the deploy.
    /// @dev Takes the addresses as arguments (run() passes the constants) so the fork test can make each check fail.
    function preflight(address agentId_, address usdt_, address feed_) public view {
        IERC20Meta usdt = IERC20Meta(usdt_);
        IFeedMeta feed = IFeedMeta(feed_);

        // --- Contracts actually exist at these addresses ---
        require(agentId_.code.length > 0, "preflight: no contract at Agent ID address");
        require(address(usdt).code.length > 0, "preflight: no contract at USDT address");
        require(address(feed).code.length > 0, "preflight: no contract at Chainlink feed address");

        // --- USDT: the hub divides by 1e10 to get USD (18 -> 8 decimals) ---
        require(usdt.decimals() == 18, "preflight: USDT must have 18 decimals");
        require(keccak256(bytes(usdt.symbol())) == keccak256(bytes("USDT")), "preflight: USDT symbol mismatch");

        // --- Chainlink: right feed, right decimals ---
        require(feed.decimals() == 8, "preflight: feed must have 8 decimals (wrong BNB/USD feed?)");
        require(
            keccak256(bytes(feed.description())) == keccak256(bytes("BNB / USD")), "preflight: feed is not BNB / USD"
        );

        // --- Chainlink: live, fresh, sane price ---
        (, int256 answer,, uint256 updatedAt,) = feed.latestRoundData();
        require(answer > 0, "preflight: feed price <= 0");
        require(updatedAt != 0 && updatedAt <= block.timestamp, "preflight: feed timestamp invalid");
        require(block.timestamp - updatedAt <= MAINNET_STALENESS, "preflight: feed price is stale");
        // Wide range on purpose: catches a broken feed, never blocks launch over a market move.
        require(answer >= 10e8 && answer <= 100_000e8, "preflight: BNB price outside $10-$100,000");
    }

    function _write(AgentPayHub hub) internal {
        string memory k = "deployment";
        vm.serializeUint(k, "chainId", block.chainid);
        vm.serializeAddress(k, "AgentPayHub", address(hub));
        vm.serializeAddress(k, "agentId", MAINNET_AGENT_ID);
        vm.serializeAddress(k, "usdt", MAINNET_USDT);
        vm.serializeAddress(k, "nativeUsdFeed", MAINNET_FEED);
        vm.serializeUint(k, "maxStaleness", MAINNET_STALENESS);
        vm.serializeAddress(k, "owner", hub.owner());
        string memory json = vm.serializeUint(k, "scriptBlock", block.number);
        // A local mainnet fork rehearsal (docs/LAUNCH_DAY.md) writes deployments/fork-56.json instead, so it can never
        // be mistaken for the real deployment.
        vm.writeJson(json, vm.envOr("DEPLOYMENTS_OUT", string("deployments/56.json")));
    }
}
