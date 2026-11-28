"use client";

import { CalendarDays, ChevronRight, Hourglass, Lock, ShieldCheck, Split, Undo2, UserCheck, Users, X, Zap, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { PULSE_LABEL, RECEIPT_KINDS, usePulseActivity, type PulseKind } from "@/lib/activity";
import { useMyEscrows } from "@/lib/hooks";
import { useChainNow } from "@/lib/orders-client";
import { cx } from "./ui";

export const PULSE_ICON: Record<PulseKind, LucideIcon> = {
  payment: Zap,
  escrow: Lock,
  release: ShieldCheck,
  refund: Undo2,
  cancel: X,
  split: Split,
  share: Users,
  profile: UserCheck,
};

const RANGES = {
  "6h": { back: 5 * 3600, ahead: 3600, tick: 3600, next: "24h" },
  "24h": { back: 20 * 3600, ahead: 4 * 3600, tick: 4 * 3600, next: "6h" },
} as const;
type RangeKey = keyof typeof RANGES;

/** "3:59 pm" / "15:59"; whole hours as "3 pm" / "15:00" (follows the viewer's 12/24-hour clock). */
const timeFmt = (sec: number, withMinutes: boolean) => {
  const text = new Date(sec * 1000)
    .toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    .replace(/\s?([AP])\.?\s?M\.?$/i, (_, m: string) => ` ${m.toLowerCase()}m`);
  return withMinutes ? text : text.replace(/:00(?= [ap]m$)/, "");
};

/** First tick at or after `start`, aligned to the local clock (whole hours, or 4-hour marks). */
function ticksBetween(start: number, end: number, step: number): number[] {
  const d = new Date(start * 1000);
  d.setMinutes(0, 0, 0);
  const hours = step / 3600;
  while (d.getTime() / 1000 < start || d.getHours() % hours !== 0) d.setHours(d.getHours() + 1);
  const out: number[] = [];
  for (let t = d.getTime() / 1000; t <= end && out.length < 30; t += step) out.push(t);
  return out;
}

/**
 * The Live Pulse bar: a gold timeline of the hub's recent on-chain beats with a "now" playhead. Point at (or drag
 * along) the track to scrub; the beat under the playhead opens to show what happened. Your own beats link to their
 * verified receipt; everyone else's stay anonymous.
 */
export function PulseBar({ className }: { className?: string }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const now = useChainNow();
  const { events } = usePulseActivity();
  const escrows = useMyEscrows();
  const [range, setRange] = useState<RangeKey>("6h");
  const trackRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [scrub, setScrub] = useState<number | null>(null);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const r = RANGES[range];
  const start = now - r.back;
  const end = now + r.ahead;
  const span = end - start;
  const xOf = (t: number) => ((t - start) / span) * width;
  const nowX = xOf(now);
  const headX = scrub ?? nowX;
  const headT = scrub !== null && width > 0 ? start + (scrub / width) * span : now;

  const beats = useMemo(
    () => events.filter((e) => e.at >= start && e.at <= end).sort((a, b) => a.at - b.at),
    [events, start, end],
  );
  const deadlines = (escrows.data ?? []).filter((e) => e.deadline > start && e.deadline <= end);
  const ticks = mounted && width > 0 ? ticksBetween(start, end, r.tick) : [];
  const focusKey = useMemo(() => {
    let best: { key: string; d: number } | null = null;
    for (const b of beats) {
      const d = Math.abs(xOf(b.at) - headX);
      if (d <= 18 && (!best || d < best.d)) best = { key: b.key, d };
    }
    return best?.key ?? null;
  }, [beats, headX, width, start, span]);
  // Narrow tracks (phones) keep beats as icons; the playhead bubble names the focused beat instead.
  const compact = width < 420;
  const focused = focusKey ? beats.find((b) => b.key === focusKey) : undefined;
  const bubble =
    compact && focused ? `${focused.mine ? "You · " : ""}${PULSE_LABEL[focused.kind]} · ${timeFmt(focused.at, true)}` : timeFmt(headT, true);
  const frac = width > 0 ? Math.min(Math.max(headX / width, 0), 1) : 0.5;

  function scrubTo(e: ReactPointerEvent<HTMLDivElement>) {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) return;
    setScrub(Math.min(Math.max(e.clientX - rect.left, 0), rect.width));
  }

  const ready = mounted && width > 0;
  return (
    <div
      className={cx(
        "flex h-[52px] items-center gap-2 rounded-full border border-white/[0.08] bg-ink-950/85 p-1.5 shadow-[0_18px_50px_-24px_rgba(0,0,0,0.95)] backdrop-blur-xl sm:h-14 sm:gap-2.5 sm:pl-4",
        className,
      )}
    >
      <div className="hidden shrink-0 items-center gap-2 sm:flex">
        <span className="relative flex size-2" aria-hidden>
          <span className="absolute inline-flex size-full animate-ping-slow rounded-full bg-pulse-400" />
          <span className="relative inline-flex size-2 rounded-full bg-pulse-400" />
        </span>
        <span className="whitespace-nowrap text-sm font-medium text-mist-100">Live Pulse</span>
      </div>
      <span className="hidden h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-white/[0.06] px-3 text-xs font-medium text-mist-200 xl:inline-flex">
        <CalendarDays className="size-3.5 text-pulse-300" aria-hidden />
        {mounted ? new Date(now * 1000).toLocaleDateString([], { day: "numeric", month: "short" }) : "Today"}
      </span>

      <div
        ref={trackRef}
        className="relative h-full min-w-0 flex-1 touch-pan-y select-none"
        onPointerMove={scrubTo}
        onPointerDown={scrubTo}
        onPointerLeave={() => setScrub(null)}
        onPointerCancel={() => setScrub(null)}
        onPointerUp={(e) => {
          if (e.pointerType !== "mouse") setScrub(null);
        }}
        role="group"
        aria-label={`Live Pulse: ${beats.length} on-chain beat${beats.length === 1 ? "" : "s"} in the last ${range === "6h" ? "5 hours" : "20 hours"}`}
      >
        <div className="absolute inset-0 overflow-hidden rounded-full bg-gold">
          {ready ? (
            <div
              className="absolute inset-y-0 right-0 bg-[repeating-linear-gradient(135deg,rgba(5,5,5,0.12)_0_6px,transparent_6px_12px)]"
              style={{ left: nowX }}
              aria-hidden
            />
          ) : null}
        </div>

        {ticks.map((t) => {
          const x = xOf(t);
          if (x < 26 || x > width - 26 || Math.abs(x - headX) < 30) return null;
          return (
            <span
              key={t}
              className="pointer-events-none absolute top-1/2 hidden -translate-x-1/2 -translate-y-1/2 whitespace-nowrap text-[11px] font-semibold text-ink-950/50 md:block"
              style={{ left: x }}
              aria-hidden
            >
              {timeFmt(t, false)}
            </span>
          );
        })}

        {ready
          ? deadlines.map((e) => (
              <span
                key={`dl-${e.id}`}
                className="absolute top-1/2 z-10 grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-ink-950 bg-pulse-100 text-ink-950"
                style={{ left: Math.min(Math.max(xOf(e.deadline), 14), width - 14) }}
                title={`Escrow #${e.id.toString()} deadline · ${timeFmt(e.deadline, true)}`}
              >
                <Hourglass className="size-3" aria-hidden />
                <span className="sr-only">{`Escrow #${e.id.toString()} deadline at ${timeFmt(e.deadline, true)}`}</span>
              </span>
            ))
          : null}

        {ready
          ? beats.map((b) => {
              const Icon = PULSE_ICON[b.kind];
              const x = Math.min(Math.max(xOf(b.at), 16), width - 16);
              const open = !compact && focusKey === b.key;
              const flip = x > width * 0.6;
              const label = `${b.mine ? "You · " : ""}${PULSE_LABEL[b.kind]} · ${timeFmt(b.at, true)}`;
              const chip = (
                <span
                  className={cx(
                    "flex h-8 items-center gap-1.5 rounded-full p-1 shadow-[0_6px_14px_-6px_rgba(0,0,0,0.6)] transition-all duration-500 ease-[var(--ease-out-expo)]",
                    flip && "flex-row-reverse",
                    open ? "bg-mist-50 text-ink-950" : "bg-ink-950 text-pulse-300",
                    b.mine && !open && "ring-2 ring-mist-50/80",
                  )}
                >
                  <span className={cx("grid size-6 shrink-0 place-items-center rounded-full", open ? "bg-ink-950 text-pulse-300" : "bg-white/[0.06]")}>
                    <Icon className="size-3.5" aria-hidden />
                  </span>
                  <span
                    className={cx(
                      "overflow-hidden whitespace-nowrap text-xs font-semibold transition-all duration-500 ease-[var(--ease-out-expo)]",
                      open ? "max-w-56 px-1 opacity-100" : "max-w-0 opacity-0",
                    )}
                  >
                    {label}
                  </span>
                </span>
              );
              const pos = cx(
                "absolute top-1/2 -translate-y-1/2",
                focusKey === b.key ? "z-30" : "z-20",
                flip ? "-translate-x-[calc(100%-16px)]" : "-translate-x-4",
              );
              return b.mine && RECEIPT_KINDS.has(b.kind) ? (
                <Link key={b.key} href={`/receipt?tx=${b.txHash}`} className={cx(pos, "rounded-full")} style={{ left: x }} aria-label={`${label}. View receipt`}>
                  {chip}
                </Link>
              ) : (
                <span key={b.key} className={pos} style={{ left: x }} title={label}>
                  {chip}
                  <span className="sr-only">{label}</span>
                </span>
              );
            })
          : null}

        {ready ? (
          <div
            className="pointer-events-none absolute -top-1 -bottom-1 z-40 w-0"
            style={{ left: headX, transition: scrub === null ? "left 0.7s cubic-bezier(0.16, 1, 0.3, 1)" : "none" }}
            aria-hidden
          >
            <span className="absolute inset-y-0 left-0 w-[2px] -translate-x-1/2 rounded-full bg-ink-950" />
            <span
              className="absolute -top-2.5 left-0 max-w-[min(15rem,calc(100vw-2rem))] truncate whitespace-nowrap rounded-full bg-ink-950 px-2 py-0.5 text-[10px] font-semibold text-pulse-200 ring-1 ring-pulse-400/40"
              style={{ transform: `translateX(${-frac * 100}%)` }}
            >
              {bubble}
            </span>
            <span className="absolute -bottom-0.5 left-0 size-2 -translate-x-1/2 rounded-full bg-ink-950" />
          </div>
        ) : null}
      </div>

      <button
        type="button"
        onClick={() => setRange(r.next)}
        className="flex h-10 shrink-0 items-center gap-1 rounded-full border border-white/[0.08] bg-ink-900 pl-3 pr-2 text-xs font-semibold text-mist-200 transition hover:border-pulse-400/40 hover:text-pulse-200 sm:h-11"
        aria-label={`Showing ${range}. Switch to ${r.next}`}
        title={`Switch to ${r.next}`}
      >
        <span className="tabular">{range}</span>
        <ChevronRight className="size-4" aria-hidden />
      </button>
    </div>
  );
}
