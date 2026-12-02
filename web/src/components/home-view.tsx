"use client";

import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useApp } from "./app-context";
import { AgentConsole } from "./dashboard/agent-console";
import { Composer } from "./dashboard/composer";
import { LiveStats, NewMenu, Wordmark } from "./dashboard/header";
import { PulseNotes } from "./dashboard/pulse-notes";
import { PaymentRails } from "./dashboard/rails";
import { DashboardContext, TAB_LABEL, type ComposerTab } from "./dashboard/shared";
import { HowItWorks } from "./how-it-works";
import { MyEscrows } from "./my-escrows";
import { HeroActions, TestersWall, ThreeSteps } from "./start-strip";
import { useToast } from "./toast";

const TAB_IDS: readonly ComposerTab[] = ["pay", "escrow", "split"];
const rise = (i: number): CSSProperties => ({ animationDelay: `${i * 0.06}s` });

/**
 * The dashboard. Phones read it top to bottom (overview, composer, rails, escrows, agent session, notes, how it
 * works); from 1280px the composer, agent session and notes move to a right-hand column.
 */
export function HomeView({ account }: { account?: ReactNode } = {}) {
  const { cfg } = useApp();
  const toast = useToast();
  const [tab, setTab] = useState<ComposerTab>("pay");

  useEffect(() => {
    const fromHash = window.location.hash.replace("#", "");
    const fromQuery = new URLSearchParams(window.location.search).get("tab");
    const wanted = TAB_IDS.includes(fromQuery as ComposerTab) ? fromQuery : fromHash;
    if (TAB_IDS.includes(wanted as ComposerTab)) setTab(wanted as ComposerTab);
  }, []);

  const select = useCallback(
    (next: ComposerTab, opts: { scroll?: boolean; announce?: boolean } = {}) => {
      setTab(next);
      window.history.replaceState(null, "", `#${next}`);
      if (opts.scroll) {
        const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        document.getElementById("composer")?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
      }
      if (opts.announce) toast({ kind: "info", title: `${TAB_LABEL[next]} is open in the composer` });
    },
    [toast],
  );
  const value = useMemo(() => ({ tab, select }), [tab, select]);

  return (
    <DashboardContext.Provider value={value}>
      <div className="flex flex-col gap-10 xl:grid xl:grid-cols-[minmax(0,1fr)_400px] xl:items-start xl:gap-8 2xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-12">
          {account ? (
            <div className="order-0 min-w-0 animate-rise xl:-mb-6" style={rise(0)}>
              {account}
            </div>
          ) : null}
          <section aria-label="Overview" className="order-1 min-w-0 animate-rise" style={rise(0)}>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
              <Wordmark />
              <NewMenu />
            </div>
            <h1 className="mt-5 text-2xl font-medium tracking-tight text-mist-50 sm:text-3xl">Pay any .ai name in rupees, safely.</h1>
            <p className="mt-2 max-w-2xl text-pretty text-sm leading-relaxed text-mist-400 sm:text-[15px]">
              Instant payments, escrow for jobs and split bills between verified Agent IDs, settled on-chain in seconds. Also in $ and €.
            </p>
            <HeroActions />
            {/* Hidden until payments open: never "offline", never placeholder numbers. */}
            {cfg.hub ? (
              <div className="mt-7 border-t border-white/[0.06] pt-5">
                <LiveStats />
              </div>
            ) : null}
            <div className="mt-7 border-t border-white/[0.06] pt-5">
              <ThreeSteps />
              <TestersWall />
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
        <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-6">
          <Composer className="order-2 animate-rise [animation-delay:0.06s]" />
          <AgentConsole className="order-5 animate-rise [animation-delay:0.24s]" />
          <PulseNotes className="order-6 animate-rise [animation-delay:0.3s]" />
        </div>
      </div>
    </DashboardContext.Provider>
  );
}
