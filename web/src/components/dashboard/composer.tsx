"use client";

import { EscrowForm } from "../escrow-form";
import { FiatAssetBar } from "../form-parts";
import { InstantPayForm } from "../instant-pay-form";
import { SplitForm } from "../split-form";
import { cx } from "../ui";
import { TAB_LABEL, useDashboard, type ComposerTab } from "./shared";

const TABS: ComposerTab[] = ["pay", "escrow", "split"];

/** The payment composer: pick a rail, a fiat label and a settlement coin, then pay, lock or split. */
export function Composer({ className }: { className?: string }) {
  const { tab, select } = useDashboard();
  return (
    <section
      id="composer"
      aria-labelledby="composer-title"
      className={cx("@container scroll-mt-24 rounded-2xl border border-white/[0.08] bg-ink-900 p-4 sm:p-5", className)}
    >
      <h2 id="composer-title" className="text-lg font-semibold text-mist-50">
        New payment
      </h2>
      <p className="mt-0.5 text-[13px] text-mist-400">Amounts in ₹, $ or €. Settle in any of seven coins, from USDT to BTC.</p>

      <div role="tablist" aria-label="Payment type" className="mt-4 flex gap-5 border-b border-white/[0.08]">
        {TABS.map((id) => {
          const active = tab === id;
          return (
            <button
              key={id}
              role="tab"
              type="button"
              id={`tab-${id}`}
              aria-selected={active}
              aria-controls={`panel-${id}`}
              onClick={() => select(id)}
              className={cx(
                "relative -mb-px h-10 whitespace-nowrap border-b-2 text-sm font-medium transition-colors duration-150",
                active ? "border-pulse-400 text-mist-50" : "border-transparent text-mist-400 hover:text-mist-100",
              )}
            >
              {TAB_LABEL[id]}
            </button>
          );
        })}
      </div>

      <div className="mt-4">
        <FiatAssetBar />
      </div>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="mt-5" key={tab}>
        {tab === "pay" ? <InstantPayForm /> : tab === "escrow" ? <EscrowForm /> : <SplitForm />}
      </div>
    </section>
  );
}
