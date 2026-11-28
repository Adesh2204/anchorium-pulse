// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {AgentPayHub} from "../src/AgentPayHub.sol";
import {MockAgentID} from "../test/mocks/MockAgentID.sol";
import {MockERC20} from "../test/mocks/MockERC20.sol";
import {MockAggregator} from "../test/mocks/MockAggregator.sol";

/// @title LocalDev
/// @notice LOCAL ANVIL ONLY (chainId 31337). Deploys MockAgentID, six 18-decimal mock tokens (USDT, USDC, BTC, SOL,
///         NEAR, ETH), MockAggregator and AgentPayHub; allowlists the five extra tokens through the hub's existing
///         `setTokenAllowed`; mints one Agent ID (with a handle) and a test balance of every token to Anvil accounts
///         #0-#4; writes deployments/31337.json. Demo roles: #0 chai.ai is a pre-activated merchant, #1 priya.ai is
///         the Peer Sponsor (holder, not activated), #2 ravi.ai stays unactivated so the opt-in privacy check holds,
///         #3 cloudnode.ai and #4 globalpass.ai are merchants that local-dev.sh activates right after this script.
/// @dev Run it through script/local-dev.sh, which checks the chain id and broadcasts as account #0.
contract LocalDev is Script {
    uint256 internal constant MOCK_USDT_PER_ACCOUNT = 10_000 ether;
    uint256 internal constant LOCAL_STALENESS = 24 hours;

    function run() external {
        require(block.chainid == 31337, "LocalDev: Anvil (chainId 31337) only");

        // Anvil's default (public, well-known) test accounts #0-#4.
        address[] memory accounts = new address[](5);
        accounts[0] = 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266;
        accounts[1] = 0x70997970C51812dc3A010C7d01b50e0d17dc79C8;
        accounts[2] = 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC;
        accounts[3] = 0x90F79bf6EB2c4f870365E785982E1f101E93b906;
        accounts[4] = 0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65;
        string[] memory handles = new string[](5);
        handles[0] = "chai"; // merchant: indie AI tools (pre-activated below)
        handles[1] = "priya"; // Peer Sponsor for Guest Checkout
        handles[2] = "ravi"; // holder that never opts in
        handles[3] = "cloudnode"; // merchant: cloud, VPS and privacy (activated by local-dev.sh)
        handles[4] = "globalpass"; // merchant: eSIMs, gift cards and compute (activated by local-dev.sh)
        string[] memory merchants = new string[](3);
        merchants[0] = "chai";
        merchants[1] = "cloudnode";
        merchants[2] = "globalpass";

        // Extra settlement coins, all 18 decimals like their BSC-pegged counterparts. Test balances per account
        // are sized to the coin's price so every account can settle many demo orders in every coin.
        string[] memory symbols = new string[](5);
        symbols[0] = "USDC";
        symbols[1] = "BTC";
        symbols[2] = "SOL";
        symbols[3] = "NEAR";
        symbols[4] = "ETH";
        uint256[] memory perAccount = new uint256[](5);
        perAccount[0] = 10_000 ether; // USDC
        perAccount[1] = 2 ether; // BTC
        perAccount[2] = 500 ether; // SOL
        perAccount[3] = 20_000 ether; // NEAR
        perAccount[4] = 30 ether; // ETH

        int256 priceE8 = vm.envOr("LOCAL_NATIVE_USD_PRICE_E8", int256(600e8));
        uint256 startBlock = block.number;

        vm.startBroadcast();
        MockAgentID agent = new MockAgentID();
        MockERC20 usdt = new MockERC20("Mock USDT", "mUSDT");
        MockAggregator feed = new MockAggregator(priceE8);
        AgentPayHub hub = new AgentPayHub(address(agent), address(usdt), address(feed), LOCAL_STALENESS);
        address[] memory extra = new address[](symbols.length);
        for (uint256 t; t < symbols.length; ++t) {
            MockERC20 token = new MockERC20(string.concat("Mock ", symbols[t]), string.concat("m", symbols[t]));
            extra[t] = address(token);
            // The hub already supports any allowlisted ERC-20; the owner (account #0) enables each one.
            hub.setTokenAllowed(address(token), true);
        }
        for (uint256 i; i < accounts.length; ++i) {
            agent.mint(accounts[i], handles[i]);
            usdt.mint(accounts[i], MOCK_USDT_PER_ACCOUNT);
            for (uint256 t; t < extra.length; ++t) {
                MockERC20(extra[t]).mint(accounts[i], perAccount[t]);
            }
        }
        // The broadcaster is account #0 (see local-dev.sh), so this opts chai.ai in as a merchant.
        hub.activateProfile();
        vm.stopBroadcast();
        require(hub.getProfile(accounts[0]).active, "LocalDev: broadcast as Anvil account #0");
        for (uint256 t; t < extra.length; ++t) {
            require(hub.allowedToken(extra[t]), "LocalDev: token not allowlisted");
        }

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
        vm.serializeString(k, "demoMerchant", handles[0]);
        vm.serializeString(k, "demoSponsor", handles[1]);
        vm.serializeString(k, "demoMerchants", merchants);
        // local-dev.sh folds these two arrays into a `tokens` map (NATIVE, USDT, USDC, BTC, SOL, NEAR, ETH).
        vm.serializeString(k, "extraTokenSymbols", symbols);
        vm.serializeAddress(k, "extraTokenAddresses", extra);
        vm.serializeAddress(k, "testAccountAddresses", accounts);
        string memory json = vm.serializeString(k, "testAccountHandles", handles);
        vm.writeJson(json, "deployments/31337.json");
    }
}
