"use client";

import { Bot, ExternalLink, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { useConnection } from "wagmi";
import { useSelfAccount } from "@/lib/hooks";
import { track } from "@/lib/track";
import dynamic from "next/dynamic";
import { useApp } from "./app-context";
import { Button } from "./ui";

/**
 * Staging-only test mint. The import() sits behind a build-time check, so a mainnet build never even emits the chunk
 * (a plain static import would keep the module's top-level code; check-prod-bundle.mjs caught exactly that).
 */
const PracticeMint =
  process.env.NEXT_PUBLIC_CHAIN_MODE === "testnet" ? dynamic(() => import("./practice-mint").then((m) => m.PracticeMint)) : () => null;

/**
 * Official sources only (re-checked 2026-12-02 against the announcement below; it names no AI Pro or MPC Wallet requirement): the Binance hackathon announcement says the
 * Agent ID "can only be claimed within the Binance App: Wallet > homepage banner > Agent ID", one per user.
 */
export const OFFICIAL_ANNOUNCEMENT_URL = "https://www.binance.com/en/support/announcement/detail/95f5dbe0ea674a48a739b59e046648bf";
export const OFFICIAL_AGENTIC_WALLET_DOCS = "https://web3.binance.com/en/dev-docs/products/agentic-wallet/introduction";

export const CLAIM_STEPS = [
  "Open the Binance App and go to Wallet.",
  "Tap the Agent ID banner on the Wallet home screen.",
  "Pick your .ai name and claim it. Each person can claim one Agent ID, and it can't be transferred.",
  "Come back here and tap “I've claimed it, check again”.",
];

/** Shown when a connected wallet holds no Agent ID. A staging (testnet) build mints a test ID instead. */
export function GetAgentIdCard() {
  // Build-time constant: a mainnet build compiles this to <OfficialClaim /> and drops the staging mint entirely.
  return process.env.NEXT_PUBLIC_CHAIN_MODE === "testnet" ? <PracticeMint /> : <OfficialClaim />;
}

function OfficialClaim() {
  const { cfg } = useApp();
  const { address } = useConnection();
  const self = useSelfAccount();
  const started = useRef(false);

  useEffect(() => {
    if (!started.current) {
      started.current = true;
      track("claim_started", { address, chainId: cfg.chainId });
    }
  }, [address, cfg.chainId]);

  useEffect(() => {
    if (self.data?.holder) track("claim_completed", { address, chainId: cfg.chainId });
  }, [self.data?.holder, address, cfg.chainId]);

  return (
    <div className="space-y-4 rounded-xl border border-white/[0.08] bg-ink-950 p-4 text-sm text-mist-300" data-testid="get-agent-id">
      <div>
        <p className="text-[15px] font-semibold text-mist-50">Get your .ai Agent ID</p>
        <p className="mt-1">This wallet doesn&apos;t hold an Agent ID yet. It can already send direct wallet payments from Instant Pay. Escrow, split bills, trust scores and a .ai name need an Agent ID.</p>
      </div>
      <ol className="space-y-2.5">
        {CLAIM_STEPS.map((step, i) => (
          <li key={step} className="flex gap-3">
            <span className="tabular mt-px grid size-5 shrink-0 place-items-center rounded-full bg-white/[0.06] text-xs font-semibold text-mist-100">{i + 1}</span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
      <p className="rounded-lg bg-white/[0.03] p-3 text-[13px] leading-relaxed">
        <Bot className="mr-1.5 inline size-4 align-[-3px] text-pulse-300" aria-hidden />
        Your Agent ID lives on your <b className="font-semibold text-mist-100">Agentic Wallet</b>, a separate wallet that signs through your AI agent.{" "}
        <Link href="/start#agent" className="text-pulse-300 underline underline-offset-2">Use Anchorium Pulse from your agent</Link>.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button variant="secondary" className="flex-1" onClick={() => void self.refetch()} loading={self.isFetching}>
          <RefreshCw className="size-4" aria-hidden /> I&apos;ve claimed it, check again
        </Button>
        <a
          href={OFFICIAL_ANNOUNCEMENT_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-white/[0.12] px-4 text-sm font-medium text-mist-50 hover:bg-white/[0.04]"
        >
          Official claim guide <ExternalLink className="size-3.5 opacity-60" aria-hidden />
        </a>
      </div>
      <p className="text-xs text-mist-500">
        Steps from Binance&apos;s official announcement and the{" "}
        <a href={OFFICIAL_AGENTIC_WALLET_DOCS} target="_blank" rel="noreferrer" className="underline underline-offset-2">
          Agentic Wallet docs
        </a>
        . We never ask for your seed phrase or private key.
      </p>
    </div>
  );
}
