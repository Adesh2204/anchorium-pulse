"use client";

import { ArrowUpRight, Bell, ReceiptText } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { agoText, PULSE_LABEL, RECEIPT_KINDS, usePulseActivity } from "@/lib/activity";
import { PULSE_ICON } from "./pulse-bar";
import { cx } from "./ui";

const SEEN_KEY = "anchorium-pulse.pulse-seen";

/** Bell with the hub's latest beats. The gold dot marks beats newer than the last time this browser opened it. */
export function PulseBell() {
  const { events, isPending } = usePulseActivity();
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState<number | null>(null);
  const [nowSec, setNowSec] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const latest = events[0]?.at ?? 0;

  useEffect(() => {
    try {
      setSeen(Number(window.localStorage.getItem(SEEN_KEY) ?? "0") || 0);
    } catch {
      setSeen(0);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setNowSec(Math.floor(Date.now() / 1000));
    if (latest) {
      setSeen(latest);
      try {
        window.localStorage.setItem(SEEN_KEY, String(latest));
      } catch {
        /* storage unavailable */
      }
    }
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
  }, [open, latest]);

  const unread = seen !== null && latest > seen;
  return (
    <div ref={wrap} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={unread ? "On-chain activity (new)" : "On-chain activity"}
        className="relative grid size-11 place-items-center rounded-full border border-white/[0.08] bg-ink-950/85 text-mist-100 backdrop-blur-xl transition hover:border-pulse-400/40 hover:text-pulse-200 sm:size-12"
      >
        <Bell className="size-[18px]" aria-hidden />
        {unread ? (
          <span className="absolute right-2.5 top-2.5 flex size-2.5" aria-hidden>
            <span className="absolute inline-flex size-full animate-ping-slow rounded-full bg-pulse-400" />
            <span className="relative inline-flex size-2.5 rounded-full bg-pulse-400 ring-2 ring-ink-950" />
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label="Recent on-chain activity"
          className="gold-edge absolute right-0 top-[calc(100%+10px)] z-50 w-[min(22rem,calc(100vw-2rem))] animate-pop rounded-[24px] border border-white/10 bg-ink-900/95 p-2 shadow-[0_30px_80px_-24px_rgba(0,0,0,1)] backdrop-blur-xl"
        >
          <div className="flex items-center justify-between px-3 pb-2 pt-2">
            <p className="text-sm font-semibold text-mist-50">Live on-chain beats</p>
            <span className="text-[11px] text-mist-500">AgentPayHub</span>
          </div>
          {isPending ? (
            <p className="px-3 py-6 text-center text-sm text-mist-400">Reading the chain…</p>
          ) : events.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-mist-400">No on-chain activity yet. Make the first payment.</p>
          ) : (
            <ul className="max-h-80 space-y-1 overflow-y-auto">
              {events.slice(0, 8).map((e) => {
                const Icon = PULSE_ICON[e.kind];
                const linked = e.mine && RECEIPT_KINDS.has(e.kind);
                const body = (
                  <>
                    <span className={cx("grid size-9 shrink-0 place-items-center rounded-full", e.mine ? "bg-gold text-ink-950" : "bg-white/[0.05] text-pulse-300")}>
                      <Icon className="size-4" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-mist-50">
                        {PULSE_LABEL[e.kind]}
                        {e.mine ? <span className="ml-1.5 rounded-full bg-pulse-400/15 px-1.5 py-px text-[10px] font-semibold text-pulse-200">You</span> : null}
                      </span>
                      <span className="block text-xs text-mist-500">{nowSec ? agoText(e.at, nowSec) : ""}</span>
                    </span>
                    {linked ? <ReceiptText className="size-4 shrink-0 text-mist-400" aria-hidden /> : null}
                  </>
                );
                return (
                  <li key={e.key}>
                    {linked ? (
                      <Link
                        href={`/receipt?tx=${e.txHash}`}
                        onClick={() => setOpen(false)}
                        className="flex items-center gap-3 rounded-2xl px-2 py-2 transition hover:bg-white/[0.05]"
                        aria-label={`${PULSE_LABEL[e.kind]}, yours. View receipt`}
                      >
                        {body}
                      </Link>
                    ) : (
                      <div className="flex items-center gap-3 rounded-2xl px-2 py-2">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="mt-1 flex items-center justify-between gap-2 border-t border-white/[0.06] px-3 pb-1 pt-3">
            <p className="text-[11px] leading-snug text-mist-500">Other people&apos;s beats stay anonymous.</p>
            <Link
              href="/sponsor"
              onClick={() => setOpen(false)}
              className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-pulse-300 hover:text-pulse-200"
            >
              Sponsor Desk <ArrowUpRight className="size-3.5" aria-hidden />
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
