// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {AgentPayHub} from "../src/AgentPayHub.sol";
import {MockAgentID} from "../test/mocks/MockAgentID.sol";
import {MockERC20} from "../test/mocks/MockERC20.sol";
import {MockAggregator} from "../test/mocks/MockAggregator.sol";

/// @title Deploy
/// @notice Deploys AgentPayHub.
///         - 56 (BSC mainnet): real Agent ID, USDT and Chainlink feed. No mocks.
///         - 97 (BSC testnet): MockAgentID + MockERC20 ("test USD") + the real Chainlink testnet feed, then
///           mints mock Agent IDs to TESTNET_MINT_TO / TESTNET_MINT_HANDLES.
///         - 31337 (anvil): all mocks.
///         Writes deployments/<chainId>.json. Then run script/record-deployment.sh to add tx hash + block.
/// @dev forge script script/Deploy.s.sol --rpc-url bsc --account deployer --broadcast --verify
contract Deploy is Script {
    // BSC mainnet (verified on-chain 2026-11-27, see docs/DESIGN_NOTES.md)
    address internal constant MAINNET_AGENT_ID = 0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F;
    address internal constant MAINNET_USDT = 0x55d398326f99059fF775485246999027B3197955;
    address internal constant MAINNET_FEED = 0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE;
    uint256 internal constant MAINNET_STALENESS = 15 minutes; // feed heartbeat ~60s

    // BSC testnet Chainlink native/USD feed (updates less often than mainnet)
    address internal constant TESTNET_FEED = 0x2514895c72f50D8bd4B4F9b1110F0D6bD2c97526;
    uint256 internal constant TESTNET_STALENESS = 24 hours;

    function run() external returns (AgentPayHub hub) {
        uint256 chainId = block.chainid;
        address agentId;
        address usdt;
        address feed;
        uint256 staleness;

        vm.startBroadcast();
        if (chainId == 56) {
            (agentId, usdt, feed, staleness) = (MAINNET_AGENT_ID, MAINNET_USDT, MAINNET_FEED, MAINNET_STALENESS);
        } else if (chainId == 97 || chainId == 31337) {
            MockAgentID mockAgent = new MockAgentID();
            agentId = address(mockAgent);
            usdt = address(new MockERC20("Test USD", "tUSD"));
            feed = chainId == 97 ? TESTNET_FEED : address(new MockAggregator(600e8));
            staleness = TESTNET_STALENESS;
            _mintTestIds(mockAgent);
        } else {
            revert("unsupported chain");
        }
        hub = new AgentPayHub(agentId, usdt, feed, staleness);
        vm.stopBroadcast();

        console2.log("AgentPayHub:", address(hub));
        console2.log("owner:", hub.owner());
        _write(chainId, hub, agentId, usdt, feed, staleness);
    }

    function _mintTestIds(MockAgentID mockAgent) internal {
        address[] memory to = vm.envOr("TESTNET_MINT_TO", ",", new address[](0));
        string[] memory handles = vm.envOr("TESTNET_MINT_HANDLES", ",", new string[](0));
        require(to.length == handles.length, "TESTNET_MINT_TO / TESTNET_MINT_HANDLES length mismatch");
        for (uint256 i; i < to.length; ++i) {
            mockAgent.mint(to[i], handles[i]);
            console2.log("minted mock Agent ID", handles[i], to[i]);
        }
    }

    function _write(uint256 chainId, AgentPayHub hub, address agentId, address usdt, address feed, uint256 staleness)
        internal
    {
        string memory k = "deployment";
        vm.serializeUint(k, "chainId", chainId);
        vm.serializeAddress(k, "AgentPayHub", address(hub));
        vm.serializeAddress(k, "agentId", agentId);
        vm.serializeAddress(k, "usdt", usdt);
        vm.serializeAddress(k, "nativeUsdFeed", feed);
        vm.serializeUint(k, "maxStaleness", staleness);
        vm.serializeAddress(k, "owner", hub.owner());
        string memory json = vm.serializeUint(k, "scriptBlock", block.number);
        vm.writeJson(json, string.concat("deployments/", vm.toString(chainId), ".json"));
    }
}
