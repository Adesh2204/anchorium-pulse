"use client";

import { FlaskConical } from "lucide-react";
import type { ReactNode } from "react";
import { useConnect, useConnectors, type Connector } from "wagmi";
import { isAnvilConnector } from "@/lib/wagmi";
import { useApp } from "./app-context";
import { useToast } from "./toast";
import { describeTxError } from "@/lib/errors";
import { Sheet, cx } from "./ui";
import { WalletPicker } from "./wallet-picker";

// Build-time flag, declared in this module so the minifier drops local-only code (and its strings) from mainnet.
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

/** Wallet picker: browser wallets (EIP-6963) and, in local mode, the pre-funded Anvil test accounts. */
export function ConnectSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { cfg } = useApp();
  const connectors = useConnectors();
  const { mutateAsync, isPending, variables } = useConnect();
  const toast = useToast();

  const anvil = connectors.filter((c) => isAnvilConnector(c.id));

  async function connect(connector: Connector) {
    try {
      await mutateAsync({ connector, chainId: cfg.chainId });
      onClose();
    } catch (error) {
      toast({ kind: "error", title: "Couldn't connect", body: describeTxError(error) });
    }
  }

  const row = (c: Connector, icon: ReactNode, sub: string) => {
    const busy = isPending && variables?.connector && "uid" in variables.connector && variables.connector.uid === c.uid;
    return (
      <li key={c.uid}>
        <button
          type="button"
          onClick={() => void connect(c)}
          disabled={isPending}
          className={cx(
            "flex w-full items-center gap-3 rounded-xl border border-white/[0.08] px-3.5 py-3 text-left transition-colors hover:border-white/20 hover:bg-white/[0.03] disabled:opacity-60",
            busy && "border-pulse-400/50",
          )}
        >
          <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-ink-800">{icon}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-mist-50">{c.name}</span>
            <span className="block truncate text-xs text-mist-400">{busy ? "Connecting…" : sub}</span>
          </span>
        </button>
      </li>
    );
  };

  return (
    <Sheet open={open} onClose={onClose} title="Connect a wallet" description="Anchorium Pulse never asks for seed phrases or private keys.">
      <div className="space-y-5">
        {(!IS_MAINNET_BUILD && cfg.mode === "local") && anvil.length ? (
          <div>
            <p className="mb-2 text-[13px] font-medium text-mist-300">Local Anvil test accounts · ₹0</p>
            <ul className="space-y-2">
              {anvil.map((c) =>
                row(c, <FlaskConical className="size-5 text-pulse-300" aria-hidden />, "Pre-funded, holds a mock Agent ID. Signed by Anvil."),
              )}
            </ul>
          </div>
        ) : null}
        <div>
          <p className="mb-2 text-[13px] font-medium text-mist-300">Your wallet</p>
          <WalletPicker
            onPick={(c) => void connect(c)}
            busy={isPending && variables?.connector && "uid" in variables.connector ? { uid: variables.connector.uid, text: "Connecting…" } : null}
            hint={`Uses ${cfg.chainName}. We'll ask your wallet to switch if needed.`}
          />
        </div>
        <p className="text-xs leading-relaxed text-mist-500">
          AI agents use the Agentic Wallet CLI instead. Open the <span className="text-mist-300">AI Agent CLI &amp; Dev Mode Guide</span> in the top bar.
        </p>
      </div>
    </Sheet>
  );
}
