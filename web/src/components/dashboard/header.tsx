"use client";

import { ChevronDown, HeartHandshake, Lock, Plus, ShoppingBag, Split as SplitIcon, Zap, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useStats } from "@/lib/hooks";
import { useApp } from "../app-context";
import { cx } from "../ui";
import { useCountUp, useDashboard, type ComposerTab } from "./shared";

// Build-time flag, declared in this module so the minifier folds it and drops the dead branch (and its strings).
const GUEST_CHECKOUT_ENABLED = process.env.NEXT_PUBLIC_CHAIN_MODE !== "mainnet";

/** The O of the wordmark: the logo's pulse line inside a gold ring. */
function PulseO() {
  return (
    <svg viewBox="0 0 100 100" className="mx-[0.02em] inline-block h-[0.74em] w-[0.74em] align-baseline" aria-hidden>
      <circle cx="50" cy="50" r="43.5" fill="none" stroke="#e2b044" strokeWidth="13" />
      <path d="M21 53h13l6-15 10 27 7-19 5 7h17" fill="none" stroke="#e2b044" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <p className="flex items-baseline gap-[0.22em] whitespace-nowrap font-display text-[clamp(2.125rem,10vw,4.25rem)] leading-none text-mist-50" role="img" aria-label="Anchorium Pulse">
      <span className="font-semibold tracking-[-0.045em]">
        ANCH
        <PulseO />
        RIUM
      </span>
      <span className="text-[0.46em] font-light tracking-[-0.02em] text-pulse-400">Pulse</span>
    </p>
  );
}

type MenuItem = { label: string; sub: string; icon: LucideIcon } & ({ tab: ComposerTab } | { href: string });

const MENU: MenuItem[] = [
  { label: "Instant Pay", sub: "Pay a verified Agent ID now", icon: Zap, tab: "pay" },
  { label: "Smart Escrow", sub: "Lock now, release when done", icon: Lock, tab: "escrow" },
  { label: "Split Bill", sub: "One link, everyone pays a share", icon: SplitIcon, tab: "split" },
  ...(GUEST_CHECKOUT_ENABLED
    ? ([
        { label: "Guest order", sub: "Shop with no crypto wallet", icon: ShoppingBag, href: "/checkout" },
        { label: "Sponsor an order", sub: "Lock escrow for a guest", icon: HeartHandshake, href: "/sponsor" },
      ] satisfies MenuItem[])
    : []),
];

/** "New": start any flow from the header. */
export function NewMenu() {
  const { select } = useDashboard();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const itemClass = "flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-white/[0.05] focus-visible:bg-white/[0.05]";
  return (
    <div ref={wrap} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="New"
        className="flex size-10 items-center justify-center gap-2 rounded-xl border border-white/[0.12] text-sm font-medium text-mist-50 transition-colors hover:border-white/20 hover:bg-white/[0.04] sm:w-auto sm:pl-3 sm:pr-2.5"
      >
        <Plus className="size-4 text-pulse-300" aria-hidden />
        <span className="hidden sm:inline">New</span>
        <ChevronDown className={cx("hidden size-4 text-mist-400 transition-transform duration-150 sm:block", open && "rotate-180")} aria-hidden />
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="Start something new"
          className="absolute right-0 top-[calc(100%+8px)] z-50 w-72 animate-pop rounded-2xl border border-white/10 bg-ink-800 p-1.5 shadow-float"
        >
          {MENU.map((m, i) => {
            const Icon = m.icon;
            const body = (
              <>
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-white/[0.05] text-mist-300">
                  <Icon className="size-4" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-mist-50">{m.label}</span>
                  <span className="block truncate text-[13px] text-mist-400">{m.sub}</span>
                </span>
              </>
            );
            return (
              <div key={m.label}>
                {i === 3 ? <div className="mx-2.5 my-1.5 h-px bg-white/[0.06]" aria-hidden /> : null}
                {"tab" in m ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={itemClass}
                    onClick={() => {
                      setOpen(false);
                      select(m.tab, { scroll: true, announce: true });
                    }}
                  >
                    {body}
                  </button>
                ) : (
                  <Link role="menuitem" href={m.href} className={itemClass} onClick={() => setOpen(false)}>
                    {body}
                  </Link>
                )}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

const compactUsd = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: n < 1000 ? 2 : 1 }).format(n);

function StatBlock({ value, label, format, delta }: { value: number | null; label: string; format: (n: number) => string; delta: number }) {
  const shown = useCountUp(value);
  return (
    <div className="flex items-baseline gap-2">
      <span className="font-display text-[clamp(1.75rem,3.4vw,2.5rem)] font-light leading-none tracking-[-0.03em] text-mist-50">
        {shown === null ? "–" : format(shown)}
      </span>
      <span className="text-sm text-mist-400">{label}</span>
      {delta > 0 ? (
        <span className="tabular text-xs font-medium text-pulse-300" title="Since you opened the dashboard">
          +{format(delta)}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Live stats with TEAM_WALLETS excluded (Agent IDs, actions, volume), growth since this page opened. Read from the hub
 * and the indexer only: before the contract exists it says so, and a failed read shows dashes, never made-up numbers.
 */
export function LiveStats() {
  const { cfg } = useApp();
  const { data, isError } = useStats();
  const [base, setBase] = useState<{ users: number; actions: number; volume: number } | null>(null);
  useEffect(() => {
    if (data && !base) setBase({ users: data.realUsers ?? 0, actions: data.publicActions ?? 0, volume: data.publicUsdVolume ?? 0 });
  }, [data, base]);
  const whole = (n: number) => Math.round(n).toLocaleString("en-US");
  return (
    <div className="flex flex-wrap items-baseline gap-x-8 gap-y-3" aria-live="polite">
      <StatBlock value={data?.realUsers ?? null} label="Agent IDs" format={whole} delta={base && data ? (data.realUsers ?? 0) - base.users : 0} />
      <StatBlock
        value={data?.publicActions ?? null}
        label={data?.publicActions === 1 ? "on-chain action" : "on-chain actions"}
        format={whole}
        delta={base && data ? (data.publicActions ?? 0) - base.actions : 0}
      />
      <StatBlock value={data?.publicUsdVolume ?? null} label="volume" format={compactUsd} delta={base && data ? (data.publicUsdVolume ?? 0) - base.volume : 0} />
      {!cfg.hub ? (
        <span className="text-[13px] text-mist-500">Live stats start when payments open</span>
      ) : isError && !data ? (
        <span className="text-[13px] text-mist-500">Live stats unavailable right now</span>
      ) : null}
    </div>
  );
}
