"use client";

import { Bot, ExternalLink, FlaskConical, IndianRupee, ShieldCheck } from "lucide-react";
import Link from "next/link";
import type { GasAction, GasCost } from "@/lib/pricing.server";
import { CLAIM_STEPS, OFFICIAL_AGENTIC_WALLET_DOCS, OFFICIAL_ANNOUNCEMENT_URL } from "./agent-id-claim";
import { useApp } from "./app-context";
import { RiskNote } from "./risk-note";
import { Card, CodeBlock } from "./ui";

const SKILL_INSTALL = [
  "npx skills add binance/binance-skills-hub/skills/binance-web3/binance-agentic-wallet",
  "npx skills add Adesh2204/anchorium-pulse/skill/anchorium-pulse",
].join("\n");

function inr(n: number): string {
  return n < 0.01 ? "under ₹0.01" : `about ₹${n < 1 ? n.toFixed(2) : n.toFixed(1)}`;
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="grid grid-cols-[28px_minmax(0,1fr)] gap-3">
      <span className="tabular grid size-7 place-items-center rounded-full border border-white/[0.12] text-[13px] font-semibold text-mist-100">{n}</span>
      <div className="min-w-0 space-y-2 text-sm leading-relaxed text-mist-300">
        <p className="text-[15px] font-semibold text-mist-50">{title}</p>
        {children}
      </div>
    </li>
  );
}

/** /start: the first-time guide. Get an Agent ID, connect your agent, pay. Real money only (staging shows a banner). */
export function StartGuide({ appUrl, gas }: { appUrl: string; gas: Record<GasAction, GasCost> | null }) {
  const { cfg } = useApp();
  const sym = cfg.nativeSymbol;
  const prompts = [
    `Using Anchorium Pulse at ${appUrl}, activate my profile.`,
    "Pay <their-name>.ai ₹<amount> for <note>.",
    "Split a ₹<total> bill for <note> between <people> people and give me the link.",
  ].join("\n");

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <header>
        <h1 className="text-2xl font-medium tracking-tight text-mist-50">Get started</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-mist-400">
          Get your .ai name, turn on payments, then pay someone or split a bill. Every step shows you exactly what will happen
          before anything is signed.
        </p>
      </header>

      {process.env.NEXT_PUBLIC_CHAIN_MODE === "testnet" ? (
        <p className="flex items-center gap-2 rounded-xl border border-white/[0.08] p-3 text-[13px] text-mist-300">
          <FlaskConical className="size-4 text-pulse-300" aria-hidden /> Staging build on the test network. Mint a test ID on the Profile page.
        </p>
      ) : null}

      <RiskNote tax />

      <Card>
        <h2 id="agent" className="flex scroll-mt-24 items-center gap-2 text-base font-semibold text-mist-50">
          <Bot className="size-4 text-pulse-300" aria-hidden /> With your Agent ID
        </h2>
        <p className="mt-2 text-[13px] leading-relaxed text-mist-400">
          Your Agent ID lives on your Agentic Wallet, a separate wallet in the Binance App that signs through an AI agent on your
          computer. So you&apos;ll talk to your agent instead of tapping a &quot;Connect&quot; button here.
        </p>
        <ol className="mt-5 space-y-6">
          <Step n={1} title="Get your .ai Agent ID">
            <ol className="list-decimal space-y-1 pl-5">
              {CLAIM_STEPS.slice(0, 3).map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
              <a href={OFFICIAL_ANNOUNCEMENT_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-pulse-300 underline underline-offset-2">
                Official announcement <ExternalLink className="size-3.5" aria-hidden />
              </a>
              <a href={OFFICIAL_AGENTIC_WALLET_DOCS} target="_blank" rel="noreferrer" className="text-mist-300 underline underline-offset-2">
                Agentic Wallet docs
              </a>
            </p>
          </Step>
          <Step n={2} title="Give your AI agent the two skills">
            <p>On a computer with Node.js 18+, in any terminal where your agent (for example Claude Code) runs:</p>
            <CodeBlock code={SKILL_INSTALL} label="Copy install commands" />
            <p>
              Then ask your agent to sign in to your Agentic Wallet. Scan the code it shows with the Binance App and confirm the pairing
              code.
            </p>
          </Step>
          <Step n={3} title="Turn on Developer Mode">
            <p>Binance App → Agentic Wallet management page → Settings → Developer Mode. It lets your agent prepare our transactions; you still approve each one.</p>
          </Step>
          <Step n={4} title="Tell your agent what to do">
            <CodeBlock code={prompts} label="Copy example prompts" />
            <p>
              Replace the parts in &lt;angle brackets&gt;. Your agent shows a preview (who, how much in ₹ and in crypto, fees) and waits
              for your &quot;yes&quot;. Afterwards it gives you a receipt or split link to share.
            </p>
          </Step>
        </ol>
      </Card>

      <Card>
        <h2 className="flex items-center gap-2 text-base font-semibold text-mist-50">
          <IndianRupee className="size-4 text-pulse-300" aria-hidden /> Get paid by UPI too (optional)
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-mist-300">
          On your <Link href="/dashboard" className="text-pulse-300 underline underline-offset-2">dashboard</Link> you can add your UPI ID.
          Then people paying your .ai name can choose UPI and pay from their own UPI app straight to your bank. We store your UPI ID only
          if you add it, show it only to people paying you, and you can remove it any time. We never touch UPI money.
        </p>
      </Card>

      <Card>
        <h2 className="flex items-center gap-2 text-base font-semibold text-mist-50">
          <ShieldCheck className="size-4 text-pulse-300" aria-hidden /> What to expect
        </h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed text-mist-300">
          <li>
            You need a little {sym} for network fees.{" "}
            {gas ? (
              <>
                Right now: turning on payments {inr(gas.activate.inr)}, a payment {inr(gas.payNative.inr)} ({inr(gas.payToken.inr)} in USDT), a
                split share {inr(gas.splitShare.inr)}.
              </>
            ) : (
              <>Each action costs a few paise to a rupee.</>
            )}
          </li>
          <li>Payments go straight from your wallet to theirs. Anchorium Pulse never holds your money and charges no fee.</li>
          <li>Nobody from Anchorium Pulse will ever ask for your seed phrase, private key or a screenshot of your wallet.</li>
          <li>Stuck? Tell us in the feedback box after your first payment.</li>
        </ul>
      </Card>

      <p className="text-xs leading-relaxed text-mist-500">
        Privacy: when you sign in we store only the sign-in method (wallet, Google or GitHub), that method&apos;s account id, your wallet
        address in lower case (wallet sign-ins only) and when you first and last signed in. Never your email or your name. If you add a
        UPI ID, we store it and your chosen display name, and show them only on your pay page. We also record which steps of this guide
        people reach with your public wallet address and a random browser id, and keep a short-lived hash of your IP for rate limiting.
        Nothing is sold or shared. Your .ai name appears on the Early testers wall only if you tick the box.{" "}
        <Link href="/privacy" className="underline underline-offset-2 hover:text-mist-300">
          Full privacy note
        </Link>
        .
      </p>
    </div>
  );
}
