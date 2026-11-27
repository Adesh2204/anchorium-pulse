// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {AgentPayHub} from "../src/AgentPayHub.sol";
import {MockAgentID} from "../test/mocks/MockAgentID.sol";
import {MockERC20} from "../test/mocks/MockERC20.sol";
import {MockAggregator} from "../test/mocks/MockAggregator.sol";

/// @title LocalDev
/// @notice LOCAL ANVIL ONLY (chainId 31337). Deploys MockAgentID, an 18-decimal mock USDT, MockAggregator and
///         AgentPayHub; mints one Agent ID (with a handle) and 10,000 mock USDT to Anvil accounts #0, #1 and #2;
///         writes deployments/31337.json.
/// @dev Run it through script/local-dev.sh, which checks the chain id and syncs web/.env.local.
contract LocalDev is Script {
    uint256 internal constant MOCK_USDT_PER_ACCOUNT = 10_000 ether;
    uint256 internal constant LOCAL_STALENESS = 24 hours;

    function run() external {
        require(block.chainid == 31337, "LocalDev: Anvil (chainId 31337) only");

        // Anvil's default (public, well-known) test accounts #0-#2.
        address[] memory accounts = new address[](3);
        accounts[0] = 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266;
        accounts[1] = 0x70997970C51812dc3A010C7d01b50e0d17dc79C8;
        accounts[2] = 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC;
        string[] memory handles = new string[](3);
        handles[0] = "alice";
        handles[1] = "chai";
        handles[2] = "ravi";

        int256 priceE8 = vm.envOr("LOCAL_NATIVE_USD_PRICE_E8", int256(600e8));
        uint256 startBlock = block.number;

        vm.startBroadcast();
        MockAgentID agent = new MockAgentID();
        MockERC20 usdt = new MockERC20("Mock USDT", "mUSDT");
        MockAggregator feed = new MockAggregator(priceE8);
        AgentPayHub hub = new AgentPayHub(address(agent), address(usdt), address(feed), LOCAL_STALENESS);
        for (uint256 i; i < accounts.length; ++i) {
            agent.mint(accounts[i], handles[i]);
            usdt.mint(accounts[i], MOCK_USDT_PER_ACCOUNT);
        }
        vm.stopBroadcast();

        console2.log("AgentPayHub:", address(hub));

        string memory k = "local";
        vm.serializeUint(k, "chainId", block.chainid);
        vm.serializeAddress(k, "AgentPayHub", address(hub));
        vm.serializeAddress(k, "agentId", address(agent));
        vm.serializeAddress(k, "usdt", address(usdt));
        vm.serializeAddress(k, "nativeUsdFeed", address(feed));
        vm.serializeInt(k, "nativeUsdPriceE8", priceE8);
        vm.serializeUint(k, "maxStaleness", LOCAL_STALENESS);
        vm.serializeAddress(k, "owner", hub.owner());
        vm.serializeUint(k, "deployBlock", startBlock);
        vm.serializeUint(k, "mockUsdtPerAccount", MOCK_USDT_PER_ACCOUNT);
        vm.serializeAddress(k, "testAccountAddresses", accounts);
        string memory json = vm.serializeString(k, "testAccountHandles", handles);
        vm.writeJson(json, "deployments/31337.json");
    }
}
