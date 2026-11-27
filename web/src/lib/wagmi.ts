import { createConfig, createConnector, http, injected, mock, type CreateConnectorFn } from "wagmi";
import { chainFromConfig } from "./chains";
import type { AppConfig, TestAccount } from "./config-types";

/**
 * Local-only connector for a pre-funded Anvil account. It forwards eth_sendTransaction to Anvil, which signs with
 * its own unlocked dev account, so the web app never sees or stores a private key.
 */
function anvilAccount(account: TestAccount): CreateConnectorFn {
  const base = mock({ accounts: [account.address], features: { reconnect: true } });
  const id = `anvil-${account.index}`;
  return createConnector((config) => {
    const connector = base(config);
    return {
      ...connector,
      id,
      name: `Anvil #${account.index}${account.handle ? ` · ${account.handle}.ai` : ""}`,
      // Reconnect after a reload only if this was the last account used.
      async isAuthorized() {
        try {
          return (await config.storage?.getItem("recentConnectorId")) === id;
        } catch {
          return false;
        }
      },
      async disconnect() {
        await connector.disconnect();
        try {
          await config.storage?.removeItem("recentConnectorId");
        } catch {
          /* storage unavailable */
        }
      },
    };
  });
}

export function makeWagmiConfig(cfg: AppConfig) {
  const chain = chainFromConfig(cfg);
  const connectors: CreateConnectorFn[] = [injected()];
  if (cfg.mode === "local") connectors.push(...cfg.testAccounts.map(anvilAccount));
  return createConfig({
    chains: [chain],
    connectors,
    transports: { [chain.id]: http(cfg.rpcUrl, { batch: { batchSize: 50 } }) },
    multiInjectedProviderDiscovery: true,
    ssr: true,
  });
}

export const isAnvilConnector = (id: string | undefined) => !!id && id.startsWith("anvil-");
