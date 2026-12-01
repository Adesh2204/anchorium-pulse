"use client";

import { Bot, FlaskConical, ShieldCheck, Smartphone } from "lucide-react";
import Link from "next/link";
import type { GasAction, GasCost } from "@/lib/pricing.server";
import { OFFICIAL_CLAIM_DOCS, OFFICIAL_CLAIM_URL, TESTNET_FAUCET_URL } from "./agent-id-claim";
import { useApp } from "./app-context";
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

/** /start: the 60-second tester guide. Mainnet path = your AI agent + Agentic Wallet; practice path = browser wallet on testnet. */
export function StartGuide({ appUrl, gas }: { appUrl: string; gas: Record<GasAction, GasCost> | null }) {
  const { cfg } = useApp();
  const practice = cfg.mode === "testnet";
  const practiceUrl = practice ? null : cfg.practiceUrl;
  const sym = cfg.nativeSymbol;
  const prompts = [
    `Using Anchorium Pulse at ${appUrl}, activate my profile.`,
    "Pay <friend>.ai ₹10 for chai.",
    "Split ₹40 for chai between 4 people and give me the link.",
  ].join("\n");

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <header>
        <h1 className="text-2xl font-medium tracking-tight text-mist-50">Start in 60 seconds</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-mist-400">
          Get your .ai name, turn on payments, then pay a friend ₹10 or join a split. Every step shows you exactly what will
          happen before anything is signed.
        </p>
      </header>

      {practice ? (
        <Card>
          <h2 className="flex items-center gap-2 text-base font-semibold text-mist-50">
            <FlaskConical className="size-4 text-pulse-300" aria-hidden /> Practice mode: no real money
          </h2>
          <ol className="mt-4 space-y-5">
            <Step n={1} title="Open this page in your wallet">
              <p>On a phone, open this link inside MetaMask, Trust Wallet or any wallet with a built-in browser. On a computer, use a wallet extension.</p>
            </Step>
            <Step n={2} title="Get free test coins">
              <p>
                Copy your wallet address and request test coins from the{" "}
                <a href={TESTNET_FAUCET_URL} target="_blank" rel="noreferrer" className="text-pulse-300 underline underline-offset-2">
                  official testnet faucet
                </a>
                . They have no value.
              </p>
            </Step>
            <Step n={3} title="Mint a practice ID, then try everything">
              <p>
                Tap <Link href="/profile" className="text-pulse-300 underline underline-offset-2">Profile</Link>, mint a practice name, turn on
                payments, then pay, split or open an escrow from the <Link href="/dashboard" className="text-pulse-300 underline underline-offset-2">dashboard</Link>.
              </p>
            </Step>
          </ol>
          {cfg.liveUrl ? (
            <p className="mt-5 text-[13px] text-mist-400">
              Ready for the real thing? <a href={cfg.liveUrl} className="text-pulse-300 underline underline-offset-2">Go to the live app</a>.
            </p>
          ) : null}
        </Card>
      ) : (
        <Card>
          <h2 id="agent" className="flex scroll-mt-24 items-center gap-2 text-base font-semibold text-mist-50">
            <Bot className="size-4 text-pulse-300" aria-hidden /> With your Agent ID (real money, small amounts)
          </h2>
          <p className="mt-2 text-[13px] leading-relaxed text-mist-400">
            Your Agent ID lives on your Agentic Wallet in the Binance App. That wallet signs through an AI agent on your computer,
            so you&apos;ll talk to your agent instead of tapping a &quot;Connect&quot; button here.
          </p>
          <ol className="mt-5 space-y-6">
            <Step n={1} title="Get your free .ai Agent ID">
              <p>
                In the Binance App (3.22.2 or later), turn on AI Pro, create your MPC Wallet, then tap the Agent ID banner on the Wallet home
                screen. Pick 3 to 15 lowercase letters or digits. The name is free; the network fee is {gas ? inr(gas.activate.inr) : "a few paise"}.
              </p>
              <p className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                <a href={OFFICIAL_CLAIM_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-pulse-300 underline underline-offset-2">
                  <Smartphone className="size-3.5" aria-hidden /> Official claim page
                </a>
                <a href={OFFICIAL_CLAIM_DOCS} target="_blank" rel="noreferrer" className="text-mist-300 underline underline-offset-2">
                  Official guide
                </a>
              </p>
            </Step>
            <Step n={2} title="Give your AI agent the two skills">
              <p>On a computer with Node.js 18+, in any terminal where your agent (for example Claude Code) runs:</p>
              <CodeBlock code={SKILL_INSTALL} label="Copy install commands" />
              <p>
                Then ask your agent to sign in to your Agentic Wallet. Scan the code it shows with the Binance App and confirm the
                6-character pairing code.
              </p>
            </Step>
            <Step n={3} title="Turn on Developer Mode">
              <p>Binance App → Agentic Wallet management page → Settings → Developer Mode. It lets your agent prepare our transactions; you still approve each one.</p>
            </Step>
            <Step n={4} title="Tell your agent what to do">
              <CodeBlock code={prompts} label="Copy example prompts" />
              <p>
                Your agent shows a preview (who, how much in ₹ and in crypto, fees) and waits for your &quot;yes&quot;. Afterwards it gives you a
                receipt or split link to share.
              </p>
            </Step>
          </ol>
          {practiceUrl ? (
            <p className="mt-6 border-t border-white/[0.06] pt-4 text-[13px] text-mist-400">
              No Agent ID yet, or just curious? <a href={practiceUrl} className="text-pulse-300 underline underline-offset-2">Try practice mode</a> with a free practice ID
              and test coins in any browser wallet.
            </p>
          ) : null}
        </Card>
      )}

      <Card>
        <h2 className="flex items-center gap-2 text-base font-semibold text-mist-50">
          <ShieldCheck className="size-4 text-pulse-300" aria-hidden /> What to expect
        </h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed text-mist-300">
          {practice ? (
            <li>Practice mode uses test coins only. Nothing you do here costs real money or shows up on the live app.</li>
          ) : (
            <>
              <li>
                This is a hackathon project on mainnet with <b className="font-semibold text-mist-100">real money</b>. It isn&apos;t audited, so
                use small amounts: ₹10 to ₹50.
              </li>
              <li>
                You need a little {sym} for network fees.{" "}
                {gas ? (
                  <>
                    Right now: turning on payments {inr(gas.activate.inr)}, a payment {inr(gas.payNative.inr)} ({inr(gas.payToken.inr)} in USDT), a
                    split share {inr(gas.splitShare.inr)}. ₹20 of {sym} covers dozens of actions.
                  </>
                ) : (
                  <>Each action costs a few paise to a rupee; ₹20 of {sym} covers dozens of actions.</>
                )}
              </li>
            </>
          )}
          <li>Payments go straight from your wallet to theirs. Anchorium Pulse never holds your money and charges no fee.</li>
          <li>Nobody from Anchorium Pulse will ever ask for your seed phrase, private key or a screenshot of your wallet.</li>
          <li>Stuck? Reply to the message that brought you here, or tell us in the feedback box after your first payment.</li>
        </ul>
      </Card>

      <p className="text-xs leading-relaxed text-mist-500">
        Privacy: when you sign in we store only the sign-in method (wallet, Google or GitHub), that method&apos;s account id, your wallet
        address in lower case (wallet sign-ins only) and when you first and last signed in. Never your email, a hash of it, or your name:
        your name stays in the session cookie in your own browser. We also record which steps of this guide people reach with your public
        wallet address, a random browser id and the invite name you came from, and keep a short-lived hash of your IP for rate limiting.
        Nothing is sold or shared. Your .ai name appears on the Early testers wall only if you tick the box.{" "}
        <Link href="/privacy" className="underline underline-offset-2 hover:text-mist-300">
          Full privacy note
        </Link>
        .
      </p>
    </div>
  );
}
