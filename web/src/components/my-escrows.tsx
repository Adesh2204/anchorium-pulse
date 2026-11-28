"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowUpRight, CalendarDays, HeartHandshake, Lock, RefreshCw, ShieldCheck, Terminal, Undo2, Wallet, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { cliClipboardText } from "@/lib/cli-copy";
import { formatFiatMinor } from "@/lib/fiat";
import { formatTokenAmount, sameAddress, shortAddress, timeLeft, tokenLabel } from "@/lib/format";
import { txPhaseLabel, useMe, useMyEscrows, useNow, usePublicLabel, useTxRunner, type EscrowRow } from "@/lib/hooks";
import { hubCalldata, NATIVE_TOKEN, type TxStep } from "@/lib/hub-calls";
import { apiJson } from "@/lib/orders-client";
import type { DeskResponse } from "@/lib/orders-shared";
import { useApp } from "./app-context";
import { useDashboard, useFlip, SectionHeader } from "./dashboard/shared";
import { useUi } from "./providers";
import { ReceiptModal, type ReceiptInfo } from "./receipt-modal";
import { useToast } from "./toast";
import { FilterPills, IconButton, Skeleton, cx, useCopy } from "./ui";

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
  gold,
  busy,
  disabled,
  phase,
  onAct,
  onCopy,
}: {
  row: EscrowRow;
  now: number;
  gold: boolean;
  busy: (kind: "release" | "cancel" | "refund") => boolean;
  disabled: boolean;
  phase: string | null;
  onAct: (kind: "release" | "cancel" | "refund") => void;
  onCopy: () => void;
}) {
  const name = useCounterpartyLabel(row);
  const isNative = sameAddress(row.token, NATIVE_TOKEN);
  const expired = now > row.deadline;
  const soon = !expired && row.deadline - now <= SOON_SEC;
  const amount = row.fiat ? formatFiatMinor(row.fiatMinor, row.fiat) : `${formatTokenAmount(row.amount)} ${tokenLabel(isNative)}`;
  const sub = gold ? "text-ink-950/65" : "text-mist-400";
  const RoleIcon = row.role === "payer" ? ArrowUpRight : ArrowDownLeft;
  const primary =
    row.role === "payer"
      ? { kind: "release" as const, label: row.firstRelease ? "Release (+1 Soulbound Trust Score)" : "Release", icon: ShieldCheck }
      : { kind: "cancel" as const, label: "Cancel (Payee)", icon: X };
  return (
    <li data-flip={row.id.toString()} className="relative w-[262px] shrink-0 snap-start">
      <div
        className={cx(
          "bite-card flex h-full flex-col rounded-[26px] p-4 transition-colors duration-500",
          gold ? "bg-gold text-ink-950" : "border border-white/[0.07] bg-ink-900/90 text-mist-50",
        )}
      >
        <div className="flex items-center gap-3 pr-10">
          <span className={cx("grid size-11 shrink-0 place-items-center rounded-full text-base font-bold", gold ? "bg-ink-950 text-pulse-300" : "bg-gold text-ink-950")}>
            {name.replace(/^0x/, "").slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{name}</p>
            <p className={cx("truncate text-xs", sub)}>
              {row.role === "payer" ? "Payee · you pay" : "Payer · you receive"} · #{row.id.toString()}
            </p>
          </div>
        </div>
        <p className="mt-4 flex items-center gap-2 text-[22px] font-semibold leading-none tracking-tight">
          <Lock className={cx("size-5 shrink-0", gold ? "text-ink-950" : "text-pulse-300")} aria-hidden />
          <span className="tabular truncate">{amount}</span>
        </p>
        <p className={cx("mt-1.5 truncate text-sm", gold ? "text-ink-950/75" : "text-mist-300")}>
          {row.memo ? `“${row.memo}”` : `${formatTokenAmount(row.amount)} ${tokenLabel(isNative)} locked`}
        </p>
        <p className={cx("mt-2 flex items-center gap-1.5 text-xs", sub)}>
          <CalendarDays className="size-3.5" aria-hidden /> Deadline {deadlineText(row.deadline)}
        </p>
        <p className={cx("mt-3 text-[11px] font-medium", gold ? "text-ink-950/55" : "text-mist-500")}>Status</p>
        <div className="mt-1.5 flex items-center gap-2">
          <span
            className={cx(
              "tabular flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full px-3 text-xs font-semibold",
              gold ? "bg-ink-950/10" : "bg-white/[0.05]",
            )}
          >
            <span
              className={cx("size-2 shrink-0 rounded-full", expired ? "bg-rose-400" : soon ? "bg-ember-400" : gold ? "bg-ink-950" : "bg-pulse-400")}
              aria-hidden
            />
            <span className="truncate">{timeLeft(row.deadline, now)}</span>
          </span>
          <IconButton label="Copy baw CLI" size="sm" tone={gold ? "dark" : "glass"} onClick={onCopy}>
            <Terminal className="size-4" aria-hidden />
          </IconButton>
          {expired ? (
            <IconButton label="Refund Expired" size="sm" tone={gold ? "dark" : "light"} onClick={() => onAct("refund")} disabled={disabled}>
              {busy("refund") ? <RefreshCw className="size-4 animate-spin" aria-hidden /> : <Undo2 className="size-4" aria-hidden />}
            </IconButton>
          ) : null}
          <IconButton label={primary.label} size="sm" tone={gold ? "dark" : "gold"} onClick={() => onAct(primary.kind)} disabled={disabled}>
            {busy(primary.kind) ? <RefreshCw className="size-4 animate-spin" aria-hidden /> : <primary.icon className="size-4" aria-hidden />}
          </IconButton>
        </div>
        {phase ? <p className={cx("mt-2 text-xs", sub)}>{phase}</p> : null}
      </div>
      <span
        className={cx(
          "absolute right-[6px] top-[6px] grid size-10 place-items-center rounded-full border",
          gold ? "border-pulse-400/50 bg-ink-950 text-pulse-200" : "border-white/[0.08] bg-ink-900 text-mist-200",
        )}
        title={row.role === "payer" ? "You pay" : "You receive"}
      >
        <RoleIcon className="size-4" aria-hidden />
        <span className="sr-only">{row.role === "payer" ? "You pay" : "You receive"}</span>
      </span>
    </li>
  );
}

function PromptCard({
  icon: Icon,
  title,
  body,
  action,
  gold,
}: {
  icon: typeof Lock;
  title: string;
  body: string;
  action: ReactNode;
  gold?: boolean;
}) {
  return (
    <li className="relative w-[262px] shrink-0 snap-start">
      <div
        className={cx(
          "bite-card flex h-full min-h-[232px] flex-col rounded-[26px] p-5",
          gold ? "bg-gold text-ink-950" : "border border-white/[0.07] bg-ink-900/90 text-mist-50",
        )}
      >
        <span className={cx("grid size-11 place-items-center rounded-full", gold ? "bg-ink-950 text-pulse-300" : "bg-gold text-ink-950")}>
          <Icon className="size-5" aria-hidden />
        </span>
        <p className="mt-4 text-lg font-semibold leading-tight tracking-tight">{title}</p>
        <p className={cx("mt-1.5 flex-1 text-sm leading-relaxed", gold ? "text-ink-950/70" : "text-mist-400")}>{body}</p>
        <div className="mt-4">{action}</div>
      </div>
      <span
        className={cx(
          "absolute right-[6px] top-[6px] grid size-10 place-items-center rounded-full border",
          gold ? "border-pulse-400/50 bg-ink-950 text-pulse-200" : "border-white/[0.08] bg-ink-900 text-mist-300",
        )}
        aria-hidden
      >
        <ArrowUpRight className="size-4" />
      </span>
    </li>
  );
}

/** Guest orders waiting for a sponsor right now (public part of the Sponsor Desk). */
function useOpenGuestOrders() {
  return useQuery({
    queryKey: ["desk-open-count"],
    refetchInterval: 30_000,
    retry: 0,
    queryFn: async () => (await apiJson<DeskResponse>("/api/orders?scope=desk")).open.length,
  });
}

const pillDark = "inline-flex h-10 items-center justify-center gap-2 rounded-full bg-ink-950 px-4 text-sm font-semibold text-mist-50 transition hover:bg-ink-800";
const pillGold = "inline-flex h-10 items-center justify-center gap-2 rounded-full bg-gold px-4 text-sm font-semibold text-ink-950 transition hover:brightness-110";

/** "Your escrows": open escrows where the connected wallet pays or receives, as session cards with one-tap actions. */
export function MyEscrows() {
  const { cfg } = useApp();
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
  const [query, setQuery] = useState("");

  const rows = escrows.data ?? [];
  const counts = {
    all: rows.length,
    pay: rows.filter((r) => r.role === "payer").length,
    receive: rows.filter((r) => r.role === "payee").length,
    soon: rows.filter((r) => r.deadline >= now && r.deadline - now <= SOON_SEC).length,
    expired: rows.filter((r) => r.deadline < now).length,
  };
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      const byFilter =
        filter === "all" ||
        (filter === "pay" && r.role === "payer") ||
        (filter === "receive" && r.role === "payee") ||
        (filter === "soon" && r.deadline >= now && r.deadline - now <= SOON_SEC) ||
        (filter === "expired" && r.deadline < now);
      const text = `${r.memo} #${r.id} ${r.payer} ${r.payee}`.toLowerCase();
      return byFilter && (!q || text.includes(q));
    });
  }, [rows, filter, query, now]);
  const urgent = shown.find((r) => r.role === "payer" && r.deadline >= now)?.id ?? null;
  const listRef = useFlip<HTMLUListElement>(`${me.isConnected}:${shown.map((r) => r.id.toString()).join()}`);

  async function act(row: EscrowRow, kind: "release" | "cancel" | "refund") {
    if (!cfg.hub || !me.address) return;
    const data =
      kind === "release"
        ? hubCalldata.releaseEscrow(row.id)
        : kind === "cancel"
          ? hubCalldata.cancelEscrowByPayee(row.id)
          : hubCalldata.refundExpiredEscrow(row.id);
    const labels = { release: "Release escrow", cancel: "Cancel escrow", refund: "Refund expired escrow" } as const;
    setBusyId(`${row.id}:${kind}`);
    const result = await tx.run([{ label: labels[kind], to: cfg.hub, data, value: 0n }]);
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
        tokenText: `${formatTokenAmount(row.amount)} ${tokenLabel(sameAddress(row.token, NATIVE_TOKEN))}`,
        extra: row.firstRelease ? (
          <p className="rounded-2xl border border-pulse-400/30 bg-pulse-400/10 p-3 text-center text-sm text-pulse-100">
            +1 Soulbound Trust Score for the payee. Trust counts unique payers, so it can&apos;t be farmed.
          </p>
        ) : undefined,
      });
    } else {
      toast({
        kind: "success",
        title: kind === "release" ? `Escrow #${row.id} released` : kind === "cancel" ? `Escrow #${row.id} → Cancelled` : `Escrow #${row.id} → Refunded`,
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

  const guestCard = (
    <PromptCard
      icon={HeartHandshake}
      title={guests.data === undefined ? "Guest orders" : `${guests.data} guest order${guests.data === 1 ? "" : "s"} waiting`}
      body="Buyers with no crypto wallet need a verified sponsor to lock escrow for the merchant."
      action={
        <Link href="/sponsor" className={pillGold}>
          Open Sponsor Desk <ArrowUpRight className="size-4" aria-hidden />
        </Link>
      }
    />
  );

  let body: ReactNode;
  if (!me.isConnected) {
    body = (
      <>
        <PromptCard
          gold
          icon={Wallet}
          title="Connect a wallet"
          body="Your open escrows land here with a live countdown and one-tap release."
          action={
            <button type="button" onClick={openConnect} className={pillDark}>
              <Wallet className="size-4" aria-hidden /> Connect Wallet
            </button>
          }
        />
        <PromptCard
          icon={Lock}
          title="Lock your first escrow"
          body="Funds wait in AgentPayHub until you release them. The first release from you adds +1 trust to the payee."
          action={
            <button type="button" onClick={() => select("escrow", { scroll: true, announce: true })} className={pillGold}>
              <Lock className="size-4" aria-hidden /> Smart Escrow
            </button>
          }
        />
        {guestCard}
      </>
    );
  } else if (escrows.isPending) {
    body = [0, 1, 2].map((i) => (
      <li key={i} className="w-[262px] shrink-0">
        <Skeleton className="h-[232px] w-full rounded-[26px]" />
      </li>
    ));
  } else if (escrows.isError) {
    body = (
      <PromptCard
        icon={RefreshCw}
        title="Couldn't read your escrows"
        body="The chain didn't answer. Try again in a moment."
        action={
          <button type="button" onClick={() => void escrows.refetch()} className={pillGold}>
            <RefreshCw className="size-4" aria-hidden /> Retry
          </button>
        }
      />
    );
  } else if (!rows.length) {
    body = (
      <>
        <PromptCard
          gold
          icon={Lock}
          title="No open escrows"
          body="Lock one and it shows up here with its deadline, a countdown and one-tap release."
          action={
            <button type="button" onClick={() => select("escrow", { scroll: true, announce: true })} className={pillDark}>
              <Lock className="size-4" aria-hidden /> Smart Escrow
            </button>
          }
        />
        {guestCard}
      </>
    );
  } else if (!shown.length) {
    body = (
      <li className="w-full rounded-[26px] border border-dashed border-white/10 p-8 text-center text-sm text-mist-400">
        No escrow matches this filter.{" "}
        <button
          type="button"
          className="font-semibold text-pulse-300 hover:text-pulse-200"
          onClick={() => {
            setFilter("all");
            setQuery("");
          }}
        >
          Show all
        </button>
      </li>
    );
  } else {
    body = shown.map((row) => (
      <EscrowCard
        key={row.id.toString()}
        row={row}
        now={now}
        gold={row.id === urgent}
        busy={(k) => busyId === `${row.id}:${k}`}
        disabled={tx.busy}
        phase={tx.busy && busyId?.startsWith(`${row.id}:`) ? txPhaseLabel(tx.state) : null}
        onAct={(k) => void act(row, k)}
        onCopy={() => void copyCli(row)}
      />
    ));
  }

  return (
    <section aria-labelledby="escrows-title" className="min-w-0 space-y-4">
      <SectionHeader
        id="escrows-title"
        title="Your escrows"
        countLabel={me.isConnected ? `${rows.length} open` : "wallet not connected"}
        search={me.isConnected ? query : undefined}
        onSearch={me.isConnected ? setQuery : undefined}
        onReset={
          me.isConnected
            ? () => {
                setFilter("all");
                setQuery("");
              }
            : undefined
        }
        resetDisabled={filter === "all" && !query}
      >
        {me.isConnected ? (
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
        ) : null}
      </SectionHeader>
      <ul ref={listRef} className="edge-fade scrollbar-none -mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-2 pt-1">
        {body}
      </ul>
      <ReceiptModal receipt={receipt} onClose={() => setReceipt(null)} />
    </section>
  );
}
