import { createConfig, createConnector, fallback, http, injected, mock, type CreateConnectorFn } from "wagmi";
import { chainFromConfig } from "./chains";
import type { AppConfig, TestAccount } from "./config-types";

// Build-time flag, declared in this module so the minifier drops local-only code (and its strings) from mainnet.
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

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

/**
 * `injected()` that tolerates broken wallet providers. Some browser extensions expose `window.ethereum` as a Proxy
 * that throws on property reads ("'get' on proxy: property 'removeListener' is a read-only and non-configurable data
 * property…"). wagmi calls `connector.setup()` without awaiting it, so that throw became an unhandled rejection on
 * every page load (shown twice in dev, because Strict Mode builds the config twice). A provider that can't be read is
 * treated as "no injected wallet"; wallets announced through EIP-6963 still get their own connectors.
 */
function safeInjected(): CreateConnectorFn {
  const base = injected();
  return createConnector((config) => {
    const connector = base(config);
    return {
      ...connector,
      async getProvider(...args: Parameters<typeof connector.getProvider>) {
        try {
          return await connector.getProvider(...args);
        } catch {
          return undefined;
        }
      },
      async setup() {
        try {
          await connector.setup?.();
        } catch {
          /* unreadable provider: nothing to listen to */
        }
      },
    };
  });
}

/** True if the basic EIP-1193 members of `provider` can be read without throwing. */
function isReadableProvider(provider: unknown): boolean {
  if (!provider || typeof provider !== "object") return false;
  try {
    const p = provider as Record<string, unknown>;
    void p.request;
    void p.on;
    void p.removeListener;
    return true;
  } catch {
    return false;
  }
}

let announceGuardInstalled = false;

/**
 * Drops EIP-6963 wallet announcements whose provider can't even be read, before wagmi's discovery sees them (a
 * capture listener on window runs ahead of wagmi's own). wagmi would otherwise build a connector for that provider,
 * and its un-awaited setup() would reject on every page load. Such a wallet couldn't connect anyway.
 */
function guardWalletAnnouncements() {
  if (announceGuardInstalled || typeof window === "undefined") return;
  announceGuardInstalled = true;
  window.addEventListener(
    "eip6963:announceProvider",
    (event) => {
      if (!isReadableProvider((event as CustomEvent<{ provider?: unknown } | undefined>).detail?.provider)) event.stopImmediatePropagation();
    },
    { capture: true },
  );
}

export function makeWagmiConfig(cfg: AppConfig) {
  guardWalletAnnouncements();
  const chain = chainFromConfig(cfg);
  const connectors: CreateConnectorFn[] = [safeInjected()];
  if (!IS_MAINNET_BUILD && cfg.mode === "local") connectors.push(...cfg.testAccounts.map(anvilAccount));
  return createConfig({
    chains: [chain],
    connectors,
    // Primary RPC first; on a timeout or error viem retries the next public endpoint.
    transports: {
      [chain.id]: fallback(
        cfg.rpcUrls.map((url) => http(url, { batch: { batchSize: 50 }, timeout: 10_000 })),
        { rank: false, retryCount: 1 },
      ),
    },
    multiInjectedProviderDiscovery: true,
    ssr: true,
  });
}

export const isAnvilConnector = (id: string | undefined) => !IS_MAINNET_BUILD && !!id && id.startsWith("anvil-");
