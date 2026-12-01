"use client";

import { ArrowUpRight, BookOpen, Bot, Check, CircleAlert, ExternalLink, FlaskConical, LogOut, Power, Receipt, Wallet } from "lucide-react";
import { signOut } from "next-auth/react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useConnect, useDisconnect, type Connector } from "wagmi";
import { agoText, PULSE_LABEL, RECEIPT_KINDS, usePulseActivity } from "@/lib/activity";
import { describeTxError } from "@/lib/errors";
import { shortAddress } from "@/lib/format";
import { txPhaseLabel, useMe, useNow, useSelfAccount, useTxRunner } from "@/lib/hooks";
import { hubCalldata } from "@/lib/hub-calls";
import { GetAgentIdCard } from "./agent-id-claim";
import { UpiSettings } from "./upi-settings";
import { useApp } from "./app-context";
import { Composer } from "./dashboard/composer";
import { DashboardContext, type ComposerTab } from "./dashboard/shared";
import { MyEscrows } from "./my-escrows";
import { PayCode } from "./pay-code";
import { useToast } from "./toast";
import { Button, Card, CopyButton, Pill, Skeleton, cx } from "./ui";
import { SwitchChainButton } from "./wallet-button";
import { WalletPicker } from "./wallet-picker";

const PROVIDER_LABEL: Record<string, string> = { wallet: "your wallet", google: "Google", github: "GitHub" };
const TAB_IDS: readonly ComposerTab[] = ["pay", "escrow", "split"];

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

/** Step 1: connect any wallet. Wallet sign-ins usually arrive already connected. */
function ConnectStep() {
  const { cfg } = useApp();
  const { connectAsync } = useConnect();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const connect = useCallback(
    async (c: Connector) => {
      setBusy(c.uid);
      try {
        await connectAsync({ connector: c, chainId: cfg.chainId });
      } catch (error) {
        toast({ kind: "error", title: "Couldn't connect", body: describeTxError(error) });
      } finally {
        setBusy(null);
      }
    },
    [connectAsync, cfg.chainId, toast],
  );
  return (
    <StepCard step={1} title="Connect your wallet" body="Payments are signed in your own wallet. We never see your keys and never hold your money.">
      <WalletPicker onPick={(c) => void connect(c)} busy={busy ? { uid: busy, text: "Check your wallet…" } : null} hint={`Connects on ${cfg.chainName}`} />
    </StepCard>
  );
}

/** Connected wallet chip with network state and a disconnect button. */
function WalletChip() {
  const { cfg } = useApp();
  const me = useMe();
  const { disconnect } = useDisconnect();
  if (!me.address) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.08] bg-ink-900 px-3.5 py-2.5">
      <Wallet className="size-4 text-pulse-300" aria-hidden />
      <span className="font-mono text-sm text-mist-50">{shortAddress(me.address)}</span>
      <span className="text-[13px] text-mist-400">{me.connector?.name ?? "Wallet"}</span>
      <span className="flex items-center gap-1.5 text-[13px] text-mist-300">
        <span className={cx("size-1.5 rounded-full", me.wrongChain ? "bg-rose-400" : "bg-emerald-400")} aria-hidden />
        {me.wrongChain ? "Wrong network" : cfg.chainName}
      </span>
      <button
        type="button"
        onClick={() => disconnect()}
        className="ml-auto rounded-lg px-2 py-1 text-[13px] text-mist-400 transition-colors hover:bg-white/[0.05] hover:text-mist-50"
      >
        Disconnect
      </button>
    </div>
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
 * The signed-in dashboard, top to bottom: who you are → connect a wallet → Agent ID → turn on payments → pay, split or
 * escrow, with your pay link and activity. Each person only sees the next step they need; nothing else competes.
 */
export function DashboardView({ session }: { session: Session }) {
  const { cfg } = useApp();
  const me = useMe();
  const self = useSelfAccount();
  const [tab, setTab] = useState<ComposerTab>("pay");
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    const fromHash = window.location.hash.replace("#", "");
    if (TAB_IDS.includes(fromHash as ComposerTab)) setTab(fromHash as ComposerTab);
    const fromQuery = new URLSearchParams(window.location.search).get("tab");
    if (TAB_IDS.includes(fromQuery as ComposerTab)) setTab(fromQuery as ComposerTab);
  }, []);
  const select = useCallback((next: ComposerTab, opts: { scroll?: boolean } = {}) => {
    setTab(next);
    window.history.replaceState(null, "", `#${next}`);
    if (opts.scroll) document.getElementById("composer")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);
  const dash = useMemo(() => ({ tab, select }), [tab, select]);

  const who = session.provider === "wallet" && session.address ? shortAddress(session.address) : (session.name ?? "there");
  const via = session.provider ? (PROVIDER_LABEL[session.provider] ?? session.provider) : "your account";
  const hubReady = !!cfg.hub;
  const connected = me.isConnected && !!me.address;
  const data = self.data;
  const holder = !!data?.holder;
  const active = !!data?.profile.active;
  const handle = data?.handle ?? null;

  return (
    <DashboardContext.Provider value={dash}>
      <div className="mx-auto flex max-w-3xl flex-col gap-4">
        {/* Account bar */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-2xl font-semibold tracking-tight text-mist-50 sm:text-[28px]">
              {handle && connected ? `Hi, ${handle}.ai` : `Hi, ${who}`}
            </h1>
            <p className="text-sm text-mist-400">Signed in with {via}.</p>
          </div>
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
              void signOut({ redirectTo: "/" });
            }}
            className="inline-flex h-9 items-center gap-2 rounded-xl border border-white/[0.12] px-3 text-[13px] font-medium text-mist-200 transition-colors hover:border-white/20 hover:text-mist-50 disabled:opacity-60"
          >
            <LogOut className="size-4" aria-hidden /> {leaving ? "Signing out…" : "Sign out"}
          </button>
        </div>

        {!hubReady ? (
          <Card className="flex gap-3 border-ember-400/30">
            <CircleAlert className="mt-0.5 size-5 shrink-0 text-ember-300" aria-hidden />
            <div>
              <p className="font-semibold text-mist-50">Payments open very soon</p>
              <p className="mt-1 text-sm text-mist-400">
                The payment contract for {cfg.chainName} is being deployed. You can connect your wallet now; sending will switch on automatically.
              </p>
            </div>
          </Card>
        ) : null}

        {/* Step 1 — wallet */}
        {!connected ? <ConnectStep /> : <WalletChip />}
        {connected && me.wrongChain ? (
          <StepCard step={1} title={`Switch to ${cfg.chainName}`} body="Your wallet is on another network. One tap switches it (and adds the network if it's missing).">
            <SwitchChainButton size="lg" />
          </StepCard>
        ) : null}

        {/* Steps 2–3 — Agent ID and payments switch */}
        {connected && !me.wrongChain && hubReady ? (
          self.isPending ? (
            <Card>
              <Skeleton className="h-16" />
            </Card>
          ) : self.isError ? (
            <Card className="text-sm text-mist-300">Couldn&apos;t read your account from the network. Check your connection; it retries automatically.</Card>
          ) : !holder ? (
            <StepCard step={2} title="Get your .ai Agent ID" body="Every payer and payee holds a free, verified Agent ID. Once you have it, come back here.">
              <GetAgentIdCard />
            </StepCard>
          ) : !active ? (
            <ActivateStep />
          ) : null
        ) : null}

        {connected && !me.wrongChain && holder && active && me.address ? <PayLinkCard handle={handle} address={me.address} /> : null}
        {/* Optional UPI ID for the pay page; only once payments are on, since the pay page needs an active profile. */}
        {connected && !me.wrongChain && holder && active ? <UpiSettings walletSignIn={session.provider === "wallet"} /> : null}

        {/* Pay / split / escrow. Its button explains whatever is still missing (wallet, network, Agent ID). */}
        {hubReady ? <Composer /> : null}

        {connected && hubReady ? (
          <>
            <RecentActivity />
            <MyEscrows />
          </>
        ) : null}

        <nav aria-label="More" className="mt-2 grid gap-2 sm:grid-cols-3">
          {[
            { href: "/start", icon: BookOpen, t: "60-second guide" },
            { href: "/agents", icon: Bot, t: "Pay with an AI agent" },
            { href: "/profile", icon: Power, t: "Profile & settings" },
          ].map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className="flex items-center gap-2.5 rounded-xl border border-white/[0.08] px-3.5 py-3 text-sm text-mist-200 transition-colors hover:border-white/20 hover:text-mist-50"
            >
              <l.icon className="size-4 text-mist-400" aria-hidden /> {l.t} <ArrowUpRight className="ml-auto size-4 text-mist-500" aria-hidden />
            </Link>
          ))}
        </nav>
      </div>
    </DashboardContext.Provider>
  );
}
