"use client";

import { ArrowRight, ArrowUpRight, Bot, Check, HeartHandshake, Lock, Split as SplitIcon, Zap, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { useUi } from "../providers";
import { cx } from "../ui";
import { SectionHeader, useDashboard, type ComposerTab } from "./shared";

// Build-time flag, declared in this module so the minifier folds it and drops the dead branch (and its strings).
const GUEST_CHECKOUT_ENABLED = process.env.NEXT_PUBLIC_CHAIN_MODE !== "mainnet";

type Rail = {
  id: string;
  name: string;
  line: string;
  detail: string;
  icon: LucideIcon;
  go: { tab: ComposerTab } | { href: string; label: string } | { guide: true } | { soon: true };
};

const RAILS: Rail[] = [
  { id: "pay", name: "Instant Pay", line: "Wallet to wallet in one transaction.", detail: "Final once confirmed", icon: Zap, go: { tab: "pay" } },
  {
    id: "escrow",
    name: "Smart Escrow",
    line: "Lock the money now, release it when the work is done.",
    detail: "First release: +1 trust",
    icon: Lock,
    go: { tab: "escrow" },
  },
  { id: "split", name: "Split Bill", line: "One link; 2 to 50 people each pay a share.", detail: "Closes when all have paid", icon: SplitIcon, go: { tab: "split" } },
  {
    id: "guest",
    name: "Guest Checkout",
    line: "The buyer has no wallet. A verified sponsor pays on-chain.",
    detail: "Buyer settles off-chain",
    icon: HeartHandshake,
    // Not open on mainnet yet: the card stays, without a link.
    go: GUEST_CHECKOUT_ENABLED ? { href: "/checkout", label: "Open the shop" } : { soon: true },
  },
  {
    id: "agent",
    name: "AI Agent CLI",
    line: "The agent previews the call, you say yes, then it executes.",
    detail: "baw CLI + SKILL.md",
    icon: Bot,
    go: { guide: true },
  },
];

const cardClass = "group flex h-full w-full flex-col rounded-2xl border p-4 text-left transition-colors duration-150";

function RailBody({ rail, active, action }: { rail: Rail; active: boolean; action: ReactNode }) {
  const Icon = rail.icon;
  return (
    <>
      <Icon className={cx("size-[18px]", active ? "text-pulse-300" : "text-mist-400 group-hover:text-mist-200")} aria-hidden />
      <span className="mt-3 block text-[15px] font-semibold text-mist-50">{rail.name}</span>
      <span className="mt-1 block text-[13px] leading-snug text-mist-400">{rail.line}</span>
      <span className="mt-auto block pt-4 text-xs text-mist-500">{rail.detail}</span>
      <span className={cx("mt-2 inline-flex items-center gap-1 text-[13px] font-medium", active ? "text-pulse-300" : "text-mist-200 group-hover:text-mist-50")}>
        {action}
      </span>
    </>
  );
}

/** Ways to pay. The three wallet rails fill the composer; the selected one is outlined in gold. */
export function PaymentRails() {
  const { tab, select } = useDashboard();
  const { openGuide } = useUi();

  return (
    <section aria-labelledby="rails-title" className="min-w-0 space-y-4">
      <SectionHeader id="rails-title" title="Payment rails" caption="Every rail settles on AgentPayHub in BNB or USDT." />
      <ul className="scrollbar-none -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:scroll-px-6 sm:px-6 lg:mx-0 lg:grid lg:grid-cols-5 lg:overflow-visible lg:px-0 lg:pb-0">
        {RAILS.map((r) => {
          const active = "tab" in r.go && r.go.tab === tab;
          const idle = "border-white/[0.08] bg-ink-900 hover:border-white/20";
          let control: ReactNode;
          if ("tab" in r.go) {
            const target = r.go.tab;
            control = (
              <button
                type="button"
                onClick={() => select(target, { scroll: true, announce: true })}
                aria-pressed={active}
                className={cx(cardClass, active ? "border-pulse-400/60 bg-pulse-400/[0.05]" : idle)}
              >
                <RailBody
                  rail={r}
                  active={active}
                  action={
                    active ? (
                      <>
                        <Check className="size-3.5" aria-hidden /> In the composer
                      </>
                    ) : (
                      <>
                        Open in composer <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
                      </>
                    )
                  }
                />
              </button>
            );
          } else if ("href" in r.go) {
            control = (
              <Link href={r.go.href} className={cx(cardClass, idle)}>
                <RailBody
                  rail={r}
                  active={false}
                  action={
                    <>
                      {r.go.label} <ArrowUpRight className="size-3.5" aria-hidden />
                    </>
                  }
                />
              </Link>
            );
          } else if ("soon" in r.go) {
            control = (
              <div className={cx(cardClass, "border-white/[0.06] bg-ink-900")} aria-disabled="true">
                <RailBody
                  rail={r}
                  active={false}
                  action={<span className="rounded-full border border-pulse-400/30 px-2 py-0.5 text-xs font-medium text-pulse-300">Coming soon</span>}
                />
              </div>
            );
          } else {
            control = (
              <button type="button" onClick={openGuide} className={cx(cardClass, idle)}>
                <RailBody
                  rail={r}
                  active={false}
                  action={
                    <>
                      Read the guide <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
                    </>
                  }
                />
              </button>
            );
          }
          return (
            <li key={r.id} className="w-[13.5rem] shrink-0 snap-start lg:w-auto">
              {control}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
