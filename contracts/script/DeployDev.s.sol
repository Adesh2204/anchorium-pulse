// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {AgentPayHub} from "../src/AgentPayHub.sol";
import {MockAgentID} from "../test/mocks/MockAgentID.sol";
import {MockERC20} from "../test/mocks/MockERC20.sol";
import {MockAggregator} from "../test/mocks/MockAggregator.sol";

/// @title DeployDev (staging and local only)
/// @notice Deploys AgentPayHub with mocks. Never used for mainnet (script/Deploy.s.sol refuses any chain but 56).
///         - 97 (BSC testnet, staging Worker): MockAgentID + MockERC20 ("test USD") + the real Chainlink testnet feed,
///           then mints mock Agent IDs to TESTNET_MINT_TO / TESTNET_MINT_HANDLES.
///         - 31337 (Anvil): all mocks.
/// @dev forge script script/DeployDev.s.sol --rpc-url bsc_testnet --account deployer --broadcast
contract DeployDev is Script {
    /// BSC testnet Chainlink BNB/USD feed (updates less often than mainnet).
    address internal constant TESTNET_FEED = 0x2514895c72f50D8bd4B4F9b1110F0D6bD2c97526;
    uint256 internal constant TESTNET_STALENESS = 24 hours;

    function run() external returns (AgentPayHub hub) {
        uint256 chainId = block.chainid;
        require(chainId == 97 || chainId == 31337, "DeployDev is for 97/31337 only");

        vm.startBroadcast();
        MockAgentID mockAgent = new MockAgentID();
        address usdt = address(new MockERC20("Test USD", "tUSD"));
        address feed = chainId == 97 ? TESTNET_FEED : address(new MockAggregator(600e8));
        _mintTestIds(mockAgent);
        hub = new AgentPayHub(address(mockAgent), usdt, feed, TESTNET_STALENESS);
        vm.stopBroadcast();

        console2.log("AgentPayHub:", address(hub));
        _write(chainId, hub, address(mockAgent), usdt, feed);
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

    function _write(uint256 chainId, AgentPayHub hub, address agentId, address usdt, address feed) internal {
        string memory k = "deployment";
        vm.serializeUint(k, "chainId", chainId);
        vm.serializeAddress(k, "AgentPayHub", address(hub));
        vm.serializeAddress(k, "agentId", agentId);
        vm.serializeAddress(k, "usdt", usdt);
        vm.serializeAddress(k, "nativeUsdFeed", feed);
        vm.serializeUint(k, "maxStaleness", TESTNET_STALENESS);
        vm.serializeAddress(k, "owner", hub.owner());
        string memory json = vm.serializeUint(k, "scriptBlock", block.number);
        vm.writeJson(json, string.concat("deployments/", vm.toString(chainId), ".json"));
    }
}
