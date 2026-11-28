"use client";

import { ArrowUpRight, Bell, ReceiptText } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { agoText, PULSE_LABEL, RECEIPT_KINDS, usePulseActivity } from "@/lib/activity";
import { PULSE_ICON } from "./pulse-bar";
import { cx } from "./ui";

const SEEN_KEY = "anchorium-pulse.pulse-seen";

/** Bell with the hub's latest activity. The gold dot marks activity newer than the last time this browser opened it. */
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
        className="relative grid size-11 place-items-center rounded-xl border border-white/[0.08] bg-ink-900 text-mist-300 transition-colors hover:border-white/20 hover:text-mist-50 sm:size-12"
      >
        <Bell className="size-[18px]" aria-hidden />
        {unread ? <span className="absolute right-2.5 top-2.5 size-2 rounded-full bg-pulse-400 ring-2 ring-ink-900" aria-hidden /> : null}
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label="Recent on-chain activity"
          className="absolute right-0 top-[calc(100%+8px)] z-50 w-[min(22rem,calc(100vw-2rem))] animate-pop rounded-2xl border border-white/10 bg-ink-800 p-1.5 shadow-float"
        >
          <div className="flex items-baseline justify-between px-2.5 pb-1.5 pt-2">
            <p className="text-sm font-medium text-mist-50">Recent activity</p>
            <span className="text-xs text-mist-500">AgentPayHub</span>
          </div>
          {isPending ? (
            <p className="px-3 py-6 text-center text-sm text-mist-400">Reading the chain…</p>
          ) : events.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-mist-400">Nothing on-chain yet. The first payment shows up here.</p>
          ) : (
            <ul className="max-h-80 space-y-1 overflow-y-auto">
              {events.slice(0, 8).map((e) => {
                const Icon = PULSE_ICON[e.kind];
                const linked = e.mine && RECEIPT_KINDS.has(e.kind);
                const body = (
                  <>
                    <span className={cx("grid size-8 shrink-0 place-items-center rounded-lg bg-white/[0.05]", e.mine ? "text-pulse-300" : "text-mist-400")}>
                      <Icon className="size-4" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-mist-50">
                        {PULSE_LABEL[e.kind]}
                        {e.mine ? <span className="ml-1.5 rounded bg-pulse-400/[0.12] px-1 py-px text-[11px] font-medium text-pulse-200">You</span> : null}
                      </span>
                      <span className="block text-xs text-mist-500">{nowSec ? agoText(e.at, nowSec) : ""}</span>
                    </span>
                    {linked ? <ReceiptText className="size-4 shrink-0 text-mist-500" aria-hidden /> : null}
                  </>
                );
                return (
                  <li key={e.key}>
                    {linked ? (
                      <Link
                        href={`/receipt?tx=${e.txHash}`}
                        onClick={() => setOpen(false)}
                        className="flex items-center gap-3 rounded-xl px-2 py-1.5 transition-colors hover:bg-white/[0.05]"
                        aria-label={`${PULSE_LABEL[e.kind]}, yours. View receipt`}
                      >
                        {body}
                      </Link>
                    ) : (
                      <div className="flex items-center gap-3 rounded-xl px-2 py-1.5">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="mt-1 flex items-center justify-between gap-2 border-t border-white/[0.06] px-2.5 pb-1 pt-2.5">
            <p className="text-xs leading-snug text-mist-500">Other people&apos;s activity stays anonymous.</p>
            <Link
              href="/sponsor"
              onClick={() => setOpen(false)}
              className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-pulse-300 hover:text-pulse-200"
            >
              Sponsor Desk <ArrowUpRight className="size-3.5" aria-hidden />
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
