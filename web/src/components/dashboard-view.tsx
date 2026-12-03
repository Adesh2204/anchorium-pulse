"use client";

import { Check, ExternalLink, FlaskConical, LogOut, Power, Receipt } from "lucide-react";
import { signOut } from "@/lib/session-client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { agoText, PULSE_LABEL, RECEIPT_KINDS, usePulseActivity } from "@/lib/activity";
import { shortAddress } from "@/lib/format";
import { txPhaseLabel, useMe, useNow, useSelfAccount, useTxRunner } from "@/lib/hooks";
import { hubCalldata } from "@/lib/hub-calls";
import { GetAgentIdCard } from "./agent-id-claim";
import { UpiSettings } from "./upi-settings";
import { useApp } from "./app-context";
import { HomeView } from "./home-view";
import { PayCode } from "./pay-code";
import { Button, Card, CopyButton, Pill, Skeleton, cx } from "./ui";
import { SwitchChainButton } from "./wallet-button";

const PROVIDER_LABEL: Record<string, string> = { wallet: "your wallet", google: "Google", github: "GitHub" };

type Session = { name: string | null; provider: string | null; address: string | null };

/* ───────────────────────── step cards ───────────────────────── */

function StepCard({ step, title, body, children, done }: { step: number; title: string; body?: string; children?: React.ReactNode; done?: boolean }) {
  return (
    <Card className={cx("animate-rise", done && "border-pulse-400/30")}>
      <div className="flex items-start gap-3">
        <span
          className={cx(
            "tabular grid size-7 shrink-0 place-items-center rounded-full text-[13px] font-semibold",
            done ? "bg-pulse-400 text-ink-950" : "border border-white/[0.14] text-mist-100",
          )}
        >
          {done ? <Check className="size-4" aria-hidden /> : step}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-mist-50">{title}</h2>
          {body ? <p className="mt-1 text-sm leading-relaxed text-mist-400">{body}</p> : null}
          {children ? <div className="mt-4">{children}</div> : null}
        </div>
      </div>
    </Card>
  );
}

/** Step 3: turn on payments (activateProfile). */
function ActivateStep() {
  const { cfg } = useApp();
  const tx = useTxRunner();
  return (
    <StepCard
      step={3}
      title="Turn on payments"
      body="One transaction makes your .ai name payable. Only people who know your name can find you, and you can turn it off any time on Profile. It moves no money; you only pay a small network fee."
    >
      <Button
        size="lg"
        loading={tx.busy}
        onClick={() => void tx.run([{ label: "Turn on payments", to: cfg.hub!, data: hubCalldata.activateProfile(), value: 0n }], null)}
      >
        <Power className="size-4" aria-hidden /> {tx.busy ? txPhaseLabel(tx.state) : "Turn on payments"}
      </Button>
    </StepCard>
  );
}

/** Your pay link, QR and share buttons. */
function PayLinkCard({ handle, address }: { handle: string | null; address: string }) {
  const { cfg } = useApp();
  const [origin, setOrigin] = useState(cfg.siteUrl ?? "");
  useEffect(() => {
    if (!cfg.siteUrl) setOrigin(window.location.origin);
  }, [cfg.siteUrl]);
  const target = handle ? `${handle}.ai` : address;
  const payLink = `${origin}/pay/${target}`;
  return (
    <Card className="animate-rise">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
        <PayCode value={payLink} label={`Scan to pay ${handle ? `${handle}.ai` : "me"}`} size={140} />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] text-mist-400">Your pay link</p>
          <p className="mt-1 truncate text-xl font-semibold text-mist-50">{handle ? `${handle}.ai` : shortAddress(address)}</p>
          <p className="mt-1 break-all font-mono text-[12.5px] text-mist-300">{payLink}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <CopyButton text={payLink} label="Copy link" size="md" variant="primary" />
            <a
              href={`https://wa.me/?text=${encodeURIComponent(`Pay me by name on Anchorium Pulse: ${payLink}`)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-white/[0.12] px-4 text-sm font-medium text-mist-50 transition-colors hover:border-white/20 hover:bg-white/[0.04]"
            >
              Share on WhatsApp
            </a>
          </div>
        </div>
      </div>
    </Card>
  );
}

/** The connected wallet's own recent on-chain activity, with receipts and explorer links. */
function RecentActivity() {
  const { cfg } = useApp();
  const { events, isPending, isError } = usePulseActivity();
  const now = Math.floor(useNow(30_000) / 1000);
  const mine = events.filter((e) => e.mine).slice(0, 8);
  return (
    <Card className="animate-rise">
      <h2 className="text-base font-semibold text-mist-50">Recent activity</h2>
      {isPending ? (
        <div className="mt-4 space-y-2">
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
        </div>
      ) : isError ? (
        <p className="mt-3 text-sm text-mist-400">Couldn&apos;t reach the network just now. It retries on its own.</p>
      ) : mine.length === 0 ? (
        <p className="mt-3 text-sm text-mist-400">Nothing yet. Your payments, escrows and splits will show up here with a receipt for each.</p>
      ) : (
        <ul className="mt-3 divide-y divide-white/[0.06]">
          {mine.map((e) => (
            <li key={e.key} className="flex items-center gap-3 py-2.5 text-sm">
              <span className="min-w-0 flex-1 truncate text-mist-100">{PULSE_LABEL[e.kind]}</span>
              <span className="shrink-0 text-[13px] text-mist-500">{agoText(e.at, now)}</span>
              {RECEIPT_KINDS.has(e.kind) ? (
                <Link href={`/receipt?tx=${e.txHash}`} className="shrink-0 rounded-lg p-1.5 text-mist-400 hover:bg-white/[0.05] hover:text-mist-50" aria-label="Receipt">
                  <Receipt className="size-4" aria-hidden />
                </Link>
              ) : null}
              {cfg.explorerTxBase ? (
                <a
                  href={`${cfg.explorerTxBase}${e.txHash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 rounded-lg p-1.5 text-mist-400 hover:bg-white/[0.05] hover:text-mist-50"
                  aria-label="View on BscScan"
                >
                  <ExternalLink className="size-4" aria-hidden />
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/* ───────────────────────── page ───────────────────────── */

/**
 * The signed-in dashboard: the full dashboard (hero, live stats, rails, escrows, composer, agent session, contract and
 * guides), with a slim account block on top: who you are, then only the next setup step you need (network, Agent ID,
 * turn on payments), your pay link and recent activity once payments are on.
 */
export function DashboardView({ session }: { session: Session | null }) {
  const { cfg } = useApp();
  const me = useMe();
  const self = useSelfAccount();
  const [leaving, setLeaving] = useState(false);

  const who = session?.provider === "wallet" && session.address ? shortAddress(session.address) : (session?.name ?? "there");
  const via = session?.provider ? (PROVIDER_LABEL[session.provider] ?? session.provider) : "your account";
  const hubReady = !!cfg.hub;
  const connected = me.isConnected && !!me.address;
  const data = self.data;
  const holder = !!data?.holder;
  const active = !!data?.profile.active;
  const handle = data?.handle ?? null;

  const account = (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 truncate text-sm text-mist-300">
          {session ? (
            <>
              <span className="font-medium text-mist-50">{handle && connected ? `Hi, ${handle}.ai` : `Hi, ${who}`}</span> · Signed in with {via}.
            </>
          ) : (
            <span className="text-mist-500">Checking your sign-in…</span>
          )}
        </p>
        {cfg.mode !== "mainnet" ? (
          <Pill tone="amber">
            <FlaskConical className="size-3.5" aria-hidden /> {cfg.mode === "testnet" ? "Staging · test network" : "Local test chain"}
          </Pill>
        ) : null}
        <button
          type="button"
          disabled={leaving}
          onClick={() => {
            setLeaving(true);
            void signOut("/");
          }}
          className="inline-flex h-9 items-center gap-2 rounded-xl border border-white/[0.12] px-3 text-[13px] font-medium text-mist-200 transition-colors hover:border-white/20 hover:text-mist-50 disabled:opacity-60"
        >
          <LogOut className="size-4" aria-hidden /> {leaving ? "Signing out…" : "Sign out"}
        </button>
      </div>

      {connected && me.wrongChain ? (
        <StepCard step={1} title={`Switch to ${cfg.chainName}`} body="Your wallet is on another network. One tap switches it (and adds the network if it's missing).">
          <SwitchChainButton size="lg" />
        </StepCard>
      ) : null}

      {connected && !me.wrongChain && hubReady ? (
        self.isPending ? (
          <Card>
            <Skeleton className="h-16" />
          </Card>
        ) : self.isError ? (
          <Card className="text-sm text-mist-300">Couldn&apos;t read your account from the network. Check your connection; it retries automatically.</Card>
        ) : !holder ? (
          <StepCard step={2} title="Pay anyone from this wallet now" body="Instant Pay below sends BNB or USDT straight to any wallet address. A free .ai Agent ID adds escrow, split bills, a trust score and a name people can pay.">
            <GetAgentIdCard />
          </StepCard>
        ) : !active ? (
          <ActivateStep />
        ) : null
      ) : null}

      {connected && !me.wrongChain && holder && active && me.address ? <PayLinkCard handle={handle} address={me.address} /> : null}
      {connected && !me.wrongChain && holder && active ? <UpiSettings walletSignIn={session?.provider === "wallet"} /> : null}
      {connected && hubReady ? <RecentActivity /> : null}
    </div>
  );

  return <HomeView account={account} />;
}
