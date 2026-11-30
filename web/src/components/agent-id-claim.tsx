"use client";

import { Bot, ExternalLink, FlaskConical, RefreshCw, Smartphone } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { encodeFunctionData, parseAbi, type Address } from "viem";
import { useConnection } from "wagmi";
import { useSelfAccount, useTxRunner } from "@/lib/hooks";
import { track } from "@/lib/track";
import { useApp } from "./app-context";
import { Button, Field, inputClass } from "./ui";

const mockMintAbi = parseAbi(["function mint(address to, string handle) returns (uint256)"]);

/** Official entry point quoted in the Agentic Wallet docs ("open web3.binance.com/agent-id, which hands off to the App"). */
export const OFFICIAL_CLAIM_URL = "https://web3.binance.com/en/agent-id";
export const OFFICIAL_CLAIM_DOCS = "https://web3.binance.com/en/dev-docs/products/agentic-wallet/ai-pro";
export const TESTNET_FAUCET_URL = "https://www.bnbchain.org/en/testnet-faucet";

/** Same rule as the real Agent ID: 3–15 lowercase letters or digits. */
export const HANDLE_RE = /^[a-z0-9]{3,15}$/;

/** Shown when a connected wallet holds no Agent ID: the official claim steps, or a practice mint on testnet. */
export function GetAgentIdCard() {
  const { cfg } = useApp();
  return cfg.mode === "testnet" ? <PracticeMint /> : <OfficialClaim />;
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
        <p className="text-[15px] font-semibold text-mist-50">Get your free .ai Agent ID</p>
        <p className="mt-1">This wallet doesn&apos;t hold an Agent ID yet. Every payment here is between two Agent ID holders, so you need one first.</p>
      </div>
      <ol className="space-y-2.5">
        {[
          "Update the Binance App to version 3.22.2 or later and create your MPC Wallet in it.",
          "Turn on AI Pro, then open Wallet and tap the Agent ID banner on the home screen.",
          "Pick a name: 3 to 15 lowercase letters or digits. It's yours for good and can't be renamed.",
          "Add a little BNB for the network fee and claim. The name itself is free.",
        ].map((step, i) => (
          <li key={step} className="flex gap-3">
            <span className="tabular mt-px grid size-5 shrink-0 place-items-center rounded-full bg-white/[0.06] text-xs font-semibold text-mist-100">{i + 1}</span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
      <p className="rounded-lg bg-white/[0.03] p-3 text-[13px] leading-relaxed">
        <Bot className="mr-1.5 inline size-4 align-[-3px] text-pulse-300" aria-hidden />
        Your Agent ID lives on your <b className="font-semibold text-mist-100">Agentic Wallet</b>, which signs through your AI agent rather than a website
        button. <Link href="/start#agent" className="text-pulse-300 underline underline-offset-2">Use Anchorium Pulse from your agent</Link> in two minutes.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button variant="secondary" className="flex-1" onClick={() => void self.refetch()} loading={self.isFetching}>
          <RefreshCw className="size-4" aria-hidden /> I&apos;ve claimed it, check again
        </Button>
        <a
          href={OFFICIAL_CLAIM_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-white/[0.12] px-4 text-sm font-medium text-mist-50 hover:bg-white/[0.04]"
        >
          <Smartphone className="size-4" aria-hidden /> Open the claim page <ExternalLink className="size-3.5 opacity-60" aria-hidden />
        </a>
      </div>
      <p className="text-xs text-mist-500">
        Steps from the{" "}
        <a href={OFFICIAL_CLAIM_DOCS} target="_blank" rel="noreferrer" className="underline underline-offset-2">
          official Agentic Wallet guide
        </a>
        . We never ask for your seed phrase or private key.
      </p>
      {cfg.practiceUrl ? (
        <p className="text-xs text-mist-400">
          Just curious?{" "}
          <a href={cfg.practiceUrl} className="text-pulse-300 underline underline-offset-2">
            Try practice mode
          </a>{" "}
          with a free practice ID and test coins, no real money.
        </p>
      ) : null}
    </div>
  );
}

function PracticeMint() {
  const { cfg } = useApp();
  const { address } = useConnection();
  const self = useSelfAccount();
  const tx = useTxRunner();
  const [handle, setHandle] = useState("");
  const valid = HANDLE_RE.test(handle);

  const mint = async () => {
    if (!cfg.agentId || !address || !valid) return;
    track("claim_started", { address, chainId: cfg.chainId });
    const data = encodeFunctionData({ abi: mockMintAbi, functionName: "mint", args: [address as Address, handle] });
    const res = await tx.run([{ label: `Mint practice ID ${handle}.ai`, to: cfg.agentId, data, value: 0n }], null);
    if (res) {
      track("claim_completed", { address, chainId: cfg.chainId });
      await self.refetch();
    }
  };

  return (
    <div className="space-y-4 rounded-xl border border-white/[0.08] bg-ink-950 p-4 text-sm text-mist-300" data-testid="practice-mint">
      <div>
        <p className="flex items-center gap-2 text-[15px] font-semibold text-mist-50">
          <FlaskConical className="size-4 text-pulse-300" aria-hidden /> Mint a practice Agent ID
        </p>
        <p className="mt-1">Practice mode runs on the test network, so nothing here costs real money. Pick a name to try every feature.</p>
      </div>
      <Field label="Practice name" htmlFor="practice-handle" hint={handle && !valid ? "3 to 15 lowercase letters or digits." : "Taken names fail. Try another if it does."}>
        <div className="flex items-center gap-2">
          <input
            id="practice-handle"
            className={inputClass}
            placeholder="yourname"
            value={handle}
            onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 15))}
            autoComplete="off"
            inputMode="text"
          />
          <span className="text-mist-400">.ai</span>
        </div>
      </Field>
      <Button className="w-full" onClick={() => void mint()} disabled={!valid} loading={tx.busy}>
        Mint {valid ? `${handle}.ai` : "my practice ID"}
      </Button>
      <p className="text-xs leading-relaxed text-mist-500">
        Need test coins for gas? Get free tBNB from the{" "}
        <a href={TESTNET_FAUCET_URL} target="_blank" rel="noreferrer" className="text-pulse-300 underline underline-offset-2">
          official testnet faucet
        </a>
        . Practice IDs only exist on the test network.
      </p>
    </div>
  );
}
