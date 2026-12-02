"use client";

import { ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { BAW_EXECUTE_COMMAND, BAW_SETTINGS_COMMAND } from "@/lib/hub-calls";
import { useApp } from "./app-context";
import { CodeBlock, Sheet } from "./ui";

// Build-time flag, declared in this module so the minifier drops local-only code (and its strings) from mainnet.
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

const PREVIEW_TEMPLATE =
  "baw contract-call preview --binanceChainId 56 --from <WALLET> --to <HUB> --value <WEI> --inputData <CALLDATA> --json";

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="relative pl-11">
      <span className="absolute left-0 top-0 grid size-8 place-items-center rounded-full border border-white/[0.12] text-sm font-medium text-mist-200">
        {n}
      </span>
      <h3 className="pt-1 text-sm font-semibold text-mist-50">{title}</h3>
      <div className="mt-2 space-y-2 text-sm leading-relaxed text-mist-300">{children}</div>
    </li>
  );
}

/** "AI Agent CLI & Dev Mode Guide": the 3-step Agentic Wallet flow (check → enable → preview/execute). */
export function DevModeDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { cfg } = useApp();
  const hub = cfg.hub ?? "<HUB_ADDRESS>";
  return (
    <Sheet open={open} onClose={onClose} side="right" title="AI Agent CLI & Dev Mode Guide" description="Run Anchorium Pulse from an AI agent with the Agentic Wallet CLI (baw).">
      <ol className="space-y-6">
        <Step n={1} title="Check Developer Mode">
          <p>Run this and confirm the output shows <code className="rounded bg-white/5 px-1 text-pulse-200">devMode.enabled === true</code>.</p>
          <CodeBlock code={BAW_SETTINGS_COMMAND} />
        </Step>
        <Step n={2} title="Enable it if it's off">
          <p>
            In the app that holds your Agentic Wallet: <span className="text-mist-100">Agentic Wallet management page → Settings → Developer Mode → Enable</span>.
            Then run step 1 again.
          </p>
        </Step>
        <Step n={3} title="Preview, verify, then execute">
          <p>Paste the preview command (every “Copy baw CLI” button builds it with the exact calldata and value in wei):</p>
          <CodeBlock code={PREVIEW_TEMPLATE} />
          <p>Check the recipient, amount, value and network in the preview. Only after it succeeds and you say yes:</p>
          <CodeBlock code={BAW_EXECUTE_COMMAND} />
          <p className="text-xs text-mist-400">
            USDT takes two calls: approve the hub for the exact amount (value 0), then the hub call (value 0). Native payments are one call with
            the amount as <code>--value</code>.
          </p>
        </Step>
      </ol>
      <div className="mt-6 space-y-3 rounded-xl border border-white/[0.08] bg-ink-950 p-4 text-xs text-mist-300">
        <p className="flex items-center gap-2 font-semibold text-mist-100">
          <ShieldCheck className="size-4 text-pulse-300" aria-hidden /> Safety
        </p>
        <p>Never share a seed phrase or private key. Anchorium Pulse never asks for one, and the CLI signs inside your wallet.</p>
        <p>
          Hub ({!IS_MAINNET_BUILD && cfg.mode === "local" ? "local Anvil, for reference" : cfg.chainName}): <span className="break-all font-mono text-mist-100">{hub}</span>
        </p>
        {(!IS_MAINNET_BUILD && cfg.mode === "local") ? (
          <p className="text-ember-200/90">
            Local ₹0 mode: baw only talks to BSC mainnet (56). Switch <code>NEXT_PUBLIC_CHAIN_MODE=mainnet</code> to get runnable commands.
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}
