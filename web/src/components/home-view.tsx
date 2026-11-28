"use client";

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { AgentConsole } from "./dashboard/agent-console";
import { Composer } from "./dashboard/composer";
import { LiveStats, NewMenu, Wordmark } from "./dashboard/header";
import { PulseNotes } from "./dashboard/pulse-notes";
import { PaymentRails } from "./dashboard/rails";
import { DashboardContext, TAB_LABEL, type ComposerTab } from "./dashboard/shared";
import { HowItWorks } from "./how-it-works";
import { MyEscrows } from "./my-escrows";
import { useToast } from "./toast";

const TAB_IDS: readonly ComposerTab[] = ["pay", "escrow", "split"];
const rise = (i: number): CSSProperties => ({ animationDelay: `${i * 0.08}s` });

/**
 * The dashboard. Phones read it top to bottom (overview, composer, rails, escrows, agent session, notes, how it
 * works); from 1280px the composer, agent session and notes move to a right-hand column.
 */
export function HomeView() {
  const toast = useToast();
  const [tab, setTab] = useState<ComposerTab>("pay");

  useEffect(() => {
    const fromHash = window.location.hash.replace("#", "");
    if (TAB_IDS.includes(fromHash as ComposerTab)) setTab(fromHash as ComposerTab);
  }, []);

  const select = useCallback(
    (next: ComposerTab, opts: { scroll?: boolean; announce?: boolean } = {}) => {
      setTab(next);
      window.history.replaceState(null, "", `#${next}`);
      if (opts.scroll) {
        const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        document.getElementById("composer")?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
      }
      if (opts.announce) toast({ kind: "success", title: `Composer → ${TAB_LABEL[next]}` });
    },
    [toast],
  );
  const value = useMemo(() => ({ tab, select }), [tab, select]);

  return (
    <DashboardContext.Provider value={value}>
      <div className="flex flex-col gap-9 xl:grid xl:grid-cols-[minmax(0,1fr)_400px] xl:items-start xl:gap-8 2xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-10">
          <section aria-label="Overview" className="order-1 min-w-0 animate-rise space-y-5" style={rise(0)}>
            <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
                <Wordmark />
                <NewMenu />
              </div>
              <LiveStats />
            </div>
            <div className="max-w-2xl">
              <h1 className="text-xl font-normal leading-snug tracking-tight text-mist-200 sm:text-2xl">
                Pay any <span className="font-serif-accent text-gold text-[1.2em]">verified</span> Agent ID in ₹, $ or €
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-mist-400">
                Instant payments, smart escrow and split bills, settled on-chain. Every sender and recipient holds a soulbound Agent ID.
              </p>
            </div>
          </section>
          <div className="order-3 min-w-0 animate-rise" style={rise(2)}>
            <PaymentRails />
          </div>
          <div className="order-4 min-w-0 animate-rise" style={rise(3)}>
            <MyEscrows />
          </div>
          <div className="order-7 min-w-0 animate-rise" style={rise(6)}>
            <HowItWorks />
          </div>
        </div>
        <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-5">
          <Composer className="order-2 animate-rise" />
          <AgentConsole className="order-5 animate-rise [animation-delay:0.32s]" />
          <PulseNotes className="order-6 animate-rise [animation-delay:0.4s]" />
        </div>
      </div>
    </DashboardContext.Provider>
  );
}
