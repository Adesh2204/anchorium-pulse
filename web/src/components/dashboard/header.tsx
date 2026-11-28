"use client";

import { ChevronDown, HeartHandshake, Lock, Plus, ShoppingBag, Split as SplitIcon, Zap, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useStats } from "@/lib/hooks";
import { cx } from "../ui";
import { useCountUp, useDashboard, type ComposerTab } from "./shared";

/** The "O" of the wordmark: a gold-rimmed record that keeps spinning, with the pulse mark on its label. */
function RecordO() {
  return (
    <span
      className="relative mx-[0.03em] inline-block size-[0.74em] rounded-full bg-ink-950 align-baseline shadow-[0_0_0_0.055em_#e2b044,0_0.18em_0.5em_-0.12em_rgba(226,176,68,0.6)]"
      aria-hidden
    >
      <span className="absolute inset-0 animate-coin rounded-full">
        <span className="absolute inset-[6%] rounded-full bg-[repeating-radial-gradient(circle,rgba(242,205,114,0.16)_0_1px,transparent_1.5px_5px)]" />
        <span className="absolute inset-0 rounded-full bg-[conic-gradient(from_20deg,transparent_0deg,rgba(255,244,214,0.22)_32deg,transparent_70deg,transparent_190deg,rgba(255,244,214,0.12)_222deg,transparent_262deg)]" />
        <span className="absolute inset-[30%] grid place-items-center rounded-full bg-gold">
          <svg viewBox="0 0 24 24" className="size-[70%]" aria-hidden>
            <path d="M2.5 12.5h4l1.8-4.6 3.4 9.4 2.4-6.4 1.6 1.6h5.8" fill="none" stroke="#0b0b0b" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </span>
    </span>
  );
}

export function Wordmark() {
  return (
    <div className="flex items-end gap-2.5 sm:gap-3">
      <p
        className="whitespace-nowrap font-display text-[clamp(2.45rem,10.5vw,5rem)] font-semibold leading-[0.86] tracking-[-0.055em] text-mist-50"
        role="img"
        aria-label="Anchorium"
      >
        ANCH
        <RecordO />
        RIUM
      </p>
      <span className="font-serif-accent text-gold pb-[0.12em] text-[clamp(1.5rem,5vw,2.4rem)] leading-none" aria-hidden>
        Pulse
      </span>
    </div>
  );
}

type MenuItem = { label: string; sub: string; icon: LucideIcon } & ({ tab: ComposerTab } | { href: string });

const MENU: MenuItem[] = [
  { label: "Instant Pay", sub: "Pay a verified Agent ID now", icon: Zap, tab: "pay" },
  { label: "Smart Escrow", sub: "Lock now, release when done", icon: Lock, tab: "escrow" },
  { label: "Split Bill", sub: "One link, everyone pays a share", icon: SplitIcon, tab: "split" },
  { label: "Guest order", sub: "Shop with no crypto wallet", icon: ShoppingBag, href: "/checkout" },
  { label: "Sponsor an order", sub: "Lock escrow for a guest", icon: HeartHandshake, href: "/sponsor" },
];

/** "+ New": start any flow from the header. */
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

  const itemClass = "flex w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left transition hover:bg-white/[0.06] focus-visible:bg-white/[0.06]";
  return (
    <div ref={wrap} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex h-12 items-center gap-2.5 rounded-full border border-pulse-400/30 bg-ink-950 py-1.5 pl-1.5 pr-4 text-sm font-semibold text-mist-50 shadow-[0_14px_34px_-18px_rgba(226,176,68,0.7)] transition hover:border-pulse-400/60"
      >
        <span className="grid size-9 place-items-center rounded-full bg-gold text-ink-950">
          <Plus className="size-4" strokeWidth={2.6} aria-hidden />
        </span>
        New
        <ChevronDown className={cx("size-4 text-mist-400 transition", open && "rotate-180")} aria-hidden />
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="Start something new"
          className="gold-edge absolute left-0 top-[calc(100%+10px)] z-50 w-72 animate-pop rounded-[24px] border border-white/10 bg-ink-900/95 p-2 shadow-[0_30px_80px_-24px_rgba(0,0,0,1)] backdrop-blur-xl"
        >
          {MENU.map((m, i) => {
            const Icon = m.icon;
            const body = (
              <>
                <span className={cx("grid size-9 shrink-0 place-items-center rounded-full", "tab" in m ? "bg-gold text-ink-950" : "bg-white/[0.06] text-pulse-300")}>
                  <Icon className="size-4" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-mist-50">{m.label}</span>
                  <span className="block truncate text-xs text-mist-400">{m.sub}</span>
                </span>
              </>
            );
            return (
              <div key={m.label}>
                {i === 3 ? <div className="my-1.5 h-px bg-white/[0.06]" aria-hidden /> : null}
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
    <div className="relative flex items-baseline gap-2 pr-6">
      <span className="font-display text-[clamp(2rem,4.2vw,2.75rem)] font-light leading-none tracking-[-0.04em] text-mist-50">
        {shown === null ? "–" : format(shown)}
      </span>
      <span className="text-sm text-mist-400">{label}</span>
      {delta > 0 ? (
        <span
          className="tabular absolute -top-2.5 right-0 rounded-md bg-pulse-400/15 px-1.5 py-0.5 text-[10px] font-semibold text-pulse-200 ring-1 ring-pulse-400/30"
          title="Since you opened the dashboard"
        >
          ↑{format(delta)}
        </span>
      ) : null}
    </div>
  );
}

/** Live AgentPayHub stats (Agent IDs, actions, volume) with growth since this page opened. */
export function LiveStats() {
  const { data, isError } = useStats();
  const [base, setBase] = useState<{ users: number; actions: number; volume: number } | null>(null);
  useEffect(() => {
    if (data && !base) setBase({ users: data.uniqueUsers, actions: data.totalActions, volume: data.totalUsdVolume });
  }, [data, base]);
  const whole = (n: number) => Math.round(n).toLocaleString("en-US");
  return (
    <div className="flex flex-wrap items-end gap-x-8 gap-y-4" aria-live="polite">
      <StatBlock value={data?.uniqueUsers ?? null} label={data?.uniqueUsers === 1 ? "Agent ID" : "Agent IDs"} format={whole} delta={data && base ? data.uniqueUsers - base.users : 0} />
      <StatBlock value={data?.totalActions ?? null} label={data?.totalActions === 1 ? "on-chain action" : "on-chain actions"} format={whole} delta={data && base ? data.totalActions - base.actions : 0} />
      <StatBlock value={data?.totalUsdVolume ?? null} label="volume" format={compactUsd} delta={data && base ? data.totalUsdVolume - base.volume : 0} />
      {isError && !data ? <span className="text-xs text-mist-500">Live stats offline</span> : null}
    </div>
  );
}
