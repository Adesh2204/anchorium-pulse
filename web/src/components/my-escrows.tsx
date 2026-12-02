"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Lock, RefreshCw, ShieldCheck, Terminal, Undo2, Wallet, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { cliClipboardText } from "@/lib/cli-copy";
import { formatFiatMinor } from "@/lib/fiat";
import { coinAmountText, coinForAddress } from "@/lib/coins";
import { shortAddress, timeLeft } from "@/lib/format";
import { fetchPublicProfile, txPhaseLabel, useMe, useMyEscrows, useNow, usePublicLabel, useTxRunner, type EscrowRow } from "@/lib/hooks";
import { hubCalldata, type TxStep } from "@/lib/hub-calls";
import { apiJson } from "@/lib/orders-client";
import type { DeskResponse } from "@/lib/orders-shared";
import { useApp } from "./app-context";
import { SectionHeader, useDashboard } from "./dashboard/shared";
import { useUi } from "./providers";
import { ReceiptModal, type ReceiptInfo } from "./receipt-modal";
import { useToast } from "./toast";
import { Button, FilterPills, IconButton, Skeleton, cx, useCopy } from "./ui";

// Build-time flag, declared in this module so the minifier folds it and drops the dead branch (and its strings).
const GUEST_CHECKOUT_ENABLED = process.env.NEXT_PUBLIC_CHAIN_MODE !== "mainnet";

type Filter = "all" | "pay" | "receive" | "soon" | "expired";
const SOON_SEC = 3600;

function deadlineText(sec: number): string {
  return new Date(sec * 1000)
    .toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    .replace(/\s?([AP])M$/i, (_, m: string) => ` ${m.toLowerCase()}m`);
}

function useCounterpartyLabel(row: EscrowRow): string {
  const other = row.role === "payer" ? row.payee : row.payer;
  const label = usePublicLabel(other);
  return label.data ?? shortAddress(other);
}

function EscrowCard({
  row,
  now,
  busy,
  disabled,
  phase,
  onAct,
  onCopy,
}: {
  row: EscrowRow;
  now: number;
  busy: (kind: "release" | "cancel" | "refund") => boolean;
  disabled: boolean;
  phase: string | null;
  onAct: (kind: "release" | "cancel" | "refund") => void;
  onCopy: () => void;
}) {
  const name = useCounterpartyLabel(row);
  const { cfg } = useApp();
  const coinText = coinAmountText(row.amount, coinForAddress(cfg.tokens, row.token));
  const expired = now > row.deadline;
  const soon = !expired && row.deadline - now <= SOON_SEC;
  const amount = row.fiat ? formatFiatMinor(row.fiatMinor, row.fiat) : coinText;
  const payer = row.role === "payer";
  const spin = <RefreshCw className="size-4 animate-spin" aria-hidden />;
  return (
    <li className="w-[17rem] shrink-0 snap-start lg:w-auto">
      <div className="flex h-full flex-col rounded-2xl border border-white/[0.08] bg-ink-900 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-[15px] font-medium text-mist-50">{name}</p>
            <p className="mt-0.5 flex items-center gap-1 text-[13px] text-mist-400">
              {payer ? <ArrowUpRight className="size-3.5" aria-hidden /> : <ArrowDownLeft className="size-3.5" aria-hidden />}
              {payer ? "You pay" : "You receive"}
            </p>
          </div>
          <span className="tabular shrink-0 text-xs text-mist-500">#{row.id.toString()}</span>
        </div>
        <p className="tabular mt-4 truncate text-2xl font-semibold tracking-tight text-mist-50">{amount}</p>
        <p className="mt-1 truncate text-[13px] text-mist-300">
          {row.memo ? `“${row.memo}”` : `${coinText} locked`}
        </p>
        <p className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
          <span className={cx("inline-flex items-center gap-1.5 font-medium", expired ? "text-rose-300" : soon ? "text-ember-200" : "text-mist-100")}>
            <span className={cx("size-1.5 rounded-full", expired ? "bg-rose-400" : soon ? "bg-ember-400" : "bg-pulse-400")} aria-hidden />
            <span className="tabular">{timeLeft(row.deadline, now)}</span>
          </span>
          <span className="text-mist-500">· {deadlineText(row.deadline)}</span>
        </p>
        <div className="mt-auto flex items-center gap-2 pt-4">
          {payer ? (
            <Button size="sm" className="flex-1" onClick={() => onAct("release")} disabled={disabled}>
              {busy("release") ? spin : <ShieldCheck className="size-4" aria-hidden />} Release
            </Button>
          ) : (
            <Button size="sm" variant="secondary" className="flex-1" onClick={() => onAct("cancel")} disabled={disabled}>
              {busy("cancel") ? spin : <X className="size-4" aria-hidden />} Cancel escrow
            </Button>
          )}
          {expired ? (
            <Button size="sm" variant="secondary" onClick={() => onAct("refund")} disabled={disabled} title="Refund Expired">
              {busy("refund") ? spin : <Undo2 className="size-4" aria-hidden />} Refund
            </Button>
          ) : null}
          <IconButton label="Copy baw CLI" size="sm" onClick={onCopy}>
            <Terminal className="size-4" aria-hidden />
          </IconButton>
        </div>
        {phase ? (
          <p className="mt-2 text-xs text-mist-400">{phase}</p>
        ) : payer && row.firstRelease ? (
          <p className="mt-2 text-xs text-mist-500">Your first release to them adds +1 trust to their profile.</p>
        ) : null}
      </div>
    </li>
  );
}

/** A plain message panel for the empty, signed-out and error states. */
function Notice({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
      <p className="max-w-md text-sm leading-relaxed text-mist-300">{children}</p>
      {actions ? <div className="flex shrink-0 flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

/** Guest orders waiting for a sponsor right now (public part of the Sponsor Desk). */
function useOpenGuestOrders() {
  return useQuery({
    queryKey: ["desk-open-count"],
    enabled: GUEST_CHECKOUT_ENABLED,
    refetchInterval: 30_000,
    retry: 0,
    queryFn: async () => (await apiJson<DeskResponse>("/api/orders?scope=desk")).open.length,
  });
}

/** "Your escrows": open escrows where the connected wallet pays or receives, with their deadlines and one-tap actions. */
export function MyEscrows() {
  const { cfg, publicClient } = useApp();
  const me = useMe();
  const escrows = useMyEscrows();
  const now = useNow();
  const tx = useTxRunner();
  const toast = useToast();
  const { copy } = useCopy();
  const { openConnect } = useUi();
  const { select } = useDashboard();
  const guests = useOpenGuestOrders();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ReceiptInfo | null>(null);
  const [filter, setFilter] = useState<Filter>("all");

  const rows = escrows.data ?? [];
  const counts = {
    all: rows.length,
    pay: rows.filter((r) => r.role === "payer").length,
    receive: rows.filter((r) => r.role === "payee").length,
    soon: rows.filter((r) => r.deadline >= now && r.deadline - now <= SOON_SEC).length,
    expired: rows.filter((r) => r.deadline < now).length,
  };
  const shown = useMemo(
    () =>
      rows.filter(
        (r) =>
          filter === "all" ||
          (filter === "pay" && r.role === "payer") ||
          (filter === "receive" && r.role === "payee") ||
          (filter === "soon" && r.deadline >= now && r.deadline - now <= SOON_SEC) ||
          (filter === "expired" && r.deadline < now),
      ),
    [rows, filter, now],
  );

  async function act(row: EscrowRow, kind: "release" | "cancel" | "refund") {
    if (!cfg.hub || !me.address) return;
    const data =
      kind === "release"
        ? hubCalldata.releaseEscrow(row.id)
        : kind === "cancel"
          ? hubCalldata.cancelEscrowByPayee(row.id)
          : hubCalldata.refundExpiredEscrow(row.id);
    const labels = { release: "Release escrow", cancel: "Cancel escrow", refund: "Refund expired escrow" } as const;
    const labelFor = async (account: EscrowRow["payee"]) => {
      try {
        const p = await fetchPublicProfile(publicClient, cfg, account);
        return p.active && p.handle ? `${p.handle}.ai` : null;
      } catch {
        return null;
      }
    };
    setBusyId(`${row.id}:${kind}`);
    const coinText = coinAmountText(row.amount, coinForAddress(cfg.tokens, row.token));
    // Releasing pays the payee, so it goes through the Touch ID / PIN gate; cancel and refund only return funds to the payer.
    const summary =
      kind === "release"
        ? {
            action: `Release escrow #${row.id.toString()}`,
            recipient: (await labelFor(row.payee)) ?? shortAddress(row.payee),
            fiatTotal: row.fiat ? formatFiatMinor(row.fiatMinor, row.fiat) : null,
            coin: coinText,
          }
        : null;
    const result = await tx.run([{ label: labels[kind], to: cfg.hub, data, value: 0n }], summary);
    setBusyId(null);
    if (!result) return;
    if (kind === "release" && row.fiat) {
      setReceipt({
        hash: result.hash,
        mode: "release",
        fiat: row.fiat,
        fiatMinor: row.fiatMinor,
        from: row.payer,
        to: row.payee,
        memo: row.memo,
        tokenText: coinText,
        extra: row.firstRelease ? (
          <p className="rounded-xl border border-pulse-400/30 bg-pulse-400/[0.08] p-3 text-center text-sm text-pulse-100">
            +1 Soulbound Trust Score for the payee. Trust counts unique payers, so it can&apos;t be farmed.
          </p>
        ) : undefined,
      });
    } else {
      toast({
        kind: "success",
        title: kind === "release" ? `Escrow #${row.id} released` : kind === "cancel" ? `Escrow #${row.id} cancelled` : `Escrow #${row.id} refunded`,
        body: kind === "release" ? "The payee has the funds." : "The funds went back to the payer.",
      });
    }
  }

  async function copyCli(row: EscrowRow) {
    if (!cfg.hub) return;
    const kind = row.role === "payer" ? "release" : "cancel";
    const data = kind === "release" ? hubCalldata.releaseEscrow(row.id) : hubCalldata.cancelEscrowByPayee(row.id);
    const step: TxStep = { label: `${kind} escrow #${row.id}`, to: cfg.hub, data, value: 0n };
    await copy(cliClipboardText(cfg, [step], me.address));
    toast({ kind: "success", title: "baw CLI copied", body: `Escrow #${row.id}: preview, check, then execute.` });
  }

  const lockEscrow = () => select("escrow", { scroll: true, announce: true });
  const guestLine = !GUEST_CHECKOUT_ENABLED ? (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-white/[0.06] px-5 py-3 text-[13px]">
      <span className="text-mist-400">Guest Checkout and the Sponsor Desk open after launch.</span>
      <span className="rounded-full border border-pulse-400/30 px-2 py-0.5 text-xs font-medium text-pulse-300">Coming soon</span>
    </div>
  ) : (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-white/[0.06] px-5 py-3 text-[13px]">
      <span className="text-mist-400">
        {guests.data === undefined
          ? "Guest orders that need a sponsor wait on the Sponsor Desk."
          : `${guests.data} guest order${guests.data === 1 ? " is" : "s are"} waiting for a sponsor.`}
      </span>
      <Link href="/sponsor" className="inline-flex items-center gap-1 font-medium text-pulse-300 hover:text-pulse-200">
        Sponsor Desk <ArrowRight className="size-3.5" aria-hidden />
      </Link>
    </div>
  );
  const panel = (children: ReactNode) => <div className="rounded-2xl border border-white/[0.08] bg-ink-900">{children}</div>;

  let body: ReactNode;
  if (!me.isConnected) {
    body = panel(
      <>
        <Notice
          actions={
            <>
              <Button size="sm" variant="secondary" onClick={openConnect}>
                <Wallet className="size-4" aria-hidden /> Connect wallet
              </Button>
              <Button size="sm" variant="secondary" onClick={lockEscrow}>
                <Lock className="size-4" aria-hidden /> Lock an escrow
              </Button>
            </>
          }
        >
          Connect a wallet to see the escrows you pay or receive, each with its deadline and a one-tap release.
        </Notice>
        {guestLine}
      </>,
    );
  } else if (!cfg.hub) {
    body = panel(
      <>
        <Notice>Your escrows show up here once payments open: each with its deadline and a one-tap release.</Notice>
        {guestLine}
      </>,
    );
  } else if (escrows.isPending) {
    body = (
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Loading escrows">
        {[0, 1, 2].map((i) => (
          <li key={i} className={cx(i === 2 && "hidden lg:block")}>
            <Skeleton className="h-[218px] w-full rounded-2xl" />
          </li>
        ))}
      </ul>
    );
  } else if (escrows.isError) {
    body = panel(
      <Notice
        actions={
          <Button size="sm" variant="secondary" onClick={() => void escrows.refetch()}>
            <RefreshCw className="size-4" aria-hidden /> Retry
          </Button>
        }
      >
        Couldn&apos;t read your escrows. The chain didn&apos;t answer; try again in a moment.
      </Notice>,
    );
  } else if (!rows.length) {
    body = panel(
      <>
        <Notice
          actions={
            <Button size="sm" onClick={lockEscrow}>
              <Lock className="size-4" aria-hidden /> Lock an escrow
            </Button>
          }
        >
          No open escrows. Lock one and it shows up here with its deadline, a countdown and a one-tap release.
        </Notice>
        {guestLine}
      </>,
    );
  } else if (!shown.length) {
    body = (
      <p className="rounded-2xl border border-dashed border-white/[0.12] p-6 text-center text-sm text-mist-400">
        No escrow matches this filter.{" "}
        <button type="button" className="font-medium text-pulse-300 hover:text-pulse-200" onClick={() => setFilter("all")}>
          Show all
        </button>
      </p>
    );
  } else {
    body = (
      <ul className="scrollbar-none -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 sm:-mx-6 sm:scroll-px-6 sm:px-6 lg:mx-0 lg:grid lg:grid-cols-3 lg:overflow-visible lg:px-0">
        {shown.map((row) => (
          <EscrowCard
            key={row.id.toString()}
            row={row}
            now={now}
            busy={(k) => busyId === `${row.id}:${k}`}
            disabled={tx.busy}
            phase={tx.busy && busyId?.startsWith(`${row.id}:`) ? txPhaseLabel(tx.state) : null}
            onAct={(k) => void act(row, k)}
            onCopy={() => void copyCli(row)}
          />
        ))}
      </ul>
    );
  }

  return (
    <section aria-labelledby="escrows-title" className="min-w-0 space-y-4">
      <SectionHeader
        id="escrows-title"
        title="Your escrows"
        caption={me.isConnected ? (escrows.data ? `${rows.length} open` : undefined) : "Escrows you pay or receive, with live deadlines."}
        aside={
          me.isConnected && rows.length ? (
            <FilterPills
              label="Filter escrows"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "All", count: counts.all },
                { value: "pay", label: "You pay", count: counts.pay },
                { value: "receive", label: "You receive", count: counts.receive },
                { value: "soon", label: "Expiring", count: counts.soon },
                { value: "expired", label: "Expired", count: counts.expired },
              ]}
            />
          ) : null
        }
      />
      {body}
      <ReceiptModal receipt={receipt} onClose={() => setReceipt(null)} />
    </section>
  );
}
