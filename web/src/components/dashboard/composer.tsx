"use client";

import { Lock, Split as SplitIcon, Zap } from "lucide-react";
import { EscrowForm } from "../escrow-form";
import { FiatAssetBar } from "../form-parts";
import { InstantPayForm } from "../instant-pay-form";
import { SplitForm } from "../split-form";
import { cx } from "../ui";
import { TAB_LABEL, useDashboard, type ComposerTab } from "./shared";

const TABS: { id: ComposerTab; icon: typeof Zap }[] = [
  { id: "pay", icon: Zap },
  { id: "escrow", icon: Lock },
  { id: "split", icon: SplitIcon },
];

/** The payment composer: pick a rail, a fiat label and an asset, then pay, lock or split. */
export function Composer({ className }: { className?: string }) {
  const { tab, select } = useDashboard();
  return (
    <section
      id="composer"
      aria-labelledby="composer-title"
      className={cx(
        "gold-edge @container scroll-mt-28 rounded-[30px] border border-white/[0.07] bg-ink-900/90 p-4 shadow-[0_40px_100px_-50px_rgba(226,176,68,0.35)] backdrop-blur sm:p-5",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-pulse-300/80">New payment</p>
          <h2 id="composer-title" className="mt-1 text-xl font-semibold tracking-tight text-mist-50">
            Send in ₹, $ or €
          </h2>
        </div>
        <span className="mt-1 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-mist-300">
          <span className="size-1.5 animate-pulse rounded-full bg-pulse-400" aria-hidden /> Live rate
        </span>
      </div>

      <div role="tablist" aria-label="Payment type" className="mt-4 grid grid-cols-3 gap-1 rounded-full border border-white/[0.06] bg-ink-950/80 p-1">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              role="tab"
              type="button"
              id={`tab-${t.id}`}
              aria-selected={active}
              aria-controls={`panel-${t.id}`}
              onClick={() => select(t.id)}
              className={cx(
                "flex h-10 min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-1 text-[13px] font-semibold transition duration-300",
                active ? "bg-gold text-ink-950 shadow-[0_8px_20px_-10px_rgba(226,176,68,0.9)]" : "text-mist-300 hover:text-mist-50",
              )}
            >
              <Icon className="hidden size-4 shrink-0 @[22rem]:block" aria-hidden />
              {TAB_LABEL[t.id]}
            </button>
          );
        })}
      </div>

      <div className="mt-4">
        <FiatAssetBar />
      </div>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="mt-5" key={tab}>
        <div className="animate-pop">{tab === "pay" ? <InstantPayForm /> : tab === "escrow" ? <EscrowForm /> : <SplitForm />}</div>
      </div>
    </section>
  );
}
