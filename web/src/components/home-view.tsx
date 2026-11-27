"use client";

import { HandCoins, Lock, ShieldCheck, Split as SplitIcon, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { EscrowForm } from "./escrow-form";
import { FiatAssetBar } from "./form-parts";
import { HowItWorks } from "./how-it-works";
import { InstantPayForm } from "./instant-pay-form";
import { MyEscrows } from "./my-escrows";
import { SplitForm } from "./split-form";
import { Card, cx } from "./ui";

const TABS = [
  { id: "pay", label: "Instant Pay", icon: Zap },
  { id: "escrow", label: "Smart Escrow", icon: Lock },
  { id: "split", label: "Split Bill", icon: SplitIcon },
] as const;
type TabId = (typeof TABS)[number]["id"];

export function HomeView() {
  const [tab, setTab] = useState<TabId>("pay");
  useEffect(() => {
    const fromHash = window.location.hash.replace("#", "");
    if (TABS.some((t) => t.id === fromHash)) setTab(fromHash as TabId);
  }, []);
  const choose = (id: TabId) => {
    setTab(id);
    window.history.replaceState(null, "", `#${id}`);
  };

  return (
    <div className="space-y-6">
      <section className="pt-2">
        <h1 className="max-w-xl text-3xl font-extrabold tracking-tight text-mist-50 sm:text-4xl">
          Pay any verified Agent ID in{" "}
          <span className="bg-gradient-to-r from-pulse-300 to-sky-300 bg-clip-text text-transparent">₹, $ or €</span>
        </h1>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-mist-300 sm:text-base">
          Instant payments, smart escrow and split bills, settled on-chain. Every sender and recipient holds a soulbound Agent ID.
        </p>
      </section>

      <Card className="space-y-5">
        <FiatAssetBar />
        <div role="tablist" aria-label="Payment type" className="grid grid-cols-3 gap-1 rounded-2xl bg-ink-950/60 p-1">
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
                onClick={() => choose(t.id)}
                className={cx(
                  "flex h-11 items-center justify-center gap-1.5 rounded-xl text-[13px] font-semibold transition sm:text-sm",
                  active ? "bg-gradient-to-r from-pulse-400/90 to-sky-400/90 text-ink-950 shadow" : "text-mist-300 hover:text-mist-50",
                )}
              >
                <Icon className="hidden size-4 min-[400px]:block" aria-hidden />
                {t.label}
              </button>
            );
          })}
        </div>
        <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
          {tab === "pay" ? <InstantPayForm /> : tab === "escrow" ? <EscrowForm /> : <SplitForm />}
        </div>
      </Card>

      {tab === "escrow" ? <MyEscrows /> : null}

      <section className="grid gap-3 sm:grid-cols-3" aria-label="How it works">
        {[
          { icon: ShieldCheck, title: "Agent ID gated", body: "Only verified Agent ID holders can send or receive, on every single action." },
          { icon: HandCoins, title: "Fiat in, crypto out", body: "Type ₹, $ or €. We quote the exact Native or USDT amount from live rates." },
          { icon: Lock, title: "Escrow builds trust", body: "Every first release from a new payer adds +1 to the payee's soulbound trust score." },
        ].map((f) => (
          <div key={f.title} className="rounded-2xl border border-white/[0.06] bg-ink-900/50 p-4">
            <f.icon className="size-5 text-pulse-300" aria-hidden />
            <p className="mt-2 text-sm font-semibold text-mist-50">{f.title}</p>
            <p className="mt-1 text-xs leading-relaxed text-mist-400">{f.body}</p>
          </div>
        ))}
      </section>

      <HowItWorks />
    </div>
  );
}
