"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Coffee, FlaskConical } from "lucide-react";
import Link from "next/link";
import { useApp } from "./app-context";

/** Hero actions under the landing headline: the one main "Try it" button, plus Split-a-chai and practice mode. */
export function HeroActions() {
  const { cfg } = useApp();
  return (
    <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
      <Link
        href="/start"
        data-testid="try-it"
        className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-pulse-400 px-6 text-[15px] font-medium text-ink-950 transition-colors hover:bg-pulse-300"
      >
        Try it <ArrowRight className="size-4" aria-hidden />
      </Link>
      <Link href="/dashboard?preset=chai#split" className="inline-flex items-center gap-2 text-sm text-mist-200 underline-offset-4 hover:text-mist-50 hover:underline">
        <Coffee className="size-4 text-pulse-300" aria-hidden /> Split a chai (₹40 for 4)
      </Link>
      {cfg.mode === "mainnet" && cfg.practiceUrl ? (
        <a href={cfg.practiceUrl} className="inline-flex items-center gap-2 text-sm text-mist-400 underline-offset-4 hover:text-mist-100 hover:underline">
          <FlaskConical className="size-4" aria-hidden /> Practice mode, no real money
        </a>
      ) : null}
    </div>
  );
}

const STEPS = [
  { title: "Get your .ai name", body: "Claim a free Agent ID in the Binance App. It's your on-chain name, like priya.ai." },
  { title: "Turn on payments", body: "One opt-in so friends can pay you by name. You can turn it off any time." },
  { title: "Pay or split in ₹", body: "Type rupees, see the exact crypto amount, confirm. Share the receipt or the split link." },
];

/** The 3-step "how it works", kept short enough to read in one glance on a phone. */
export function ThreeSteps() {
  return (
    <ol className="grid gap-3 sm:grid-cols-3" aria-label="How it works">
      {STEPS.map((s, i) => (
        <li key={s.title} className="flex gap-3 sm:block">
          <span className="tabular grid size-7 shrink-0 place-items-center rounded-full border border-white/[0.12] text-[13px] font-semibold text-mist-100 sm:mb-2">{i + 1}</span>
          <span>
            <span className="block text-sm font-semibold text-mist-50">{s.title}</span>
            <span className="mt-0.5 block text-[13px] leading-relaxed text-mist-400">{s.body}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Opt-in "Early testers" wall: only names whose owners ticked consent (and the team confirmed). */
export function TestersWall() {
  const { data } = useQuery({
    queryKey: ["testers"],
    queryFn: async () => ((await (await fetch("/api/testers")).json()) as { names?: string[] }).names ?? [],
    staleTime: 60_000,
  });
  if (!data?.length) return null;
  return (
    <section aria-label="Early testers" className="mt-5">
      <p className="text-[13px] font-medium text-mist-300">Early testers</p>
      <ul className="mt-2 flex flex-wrap gap-1.5">
        {data.map((n) => (
          <li key={n} className="rounded-full border border-white/[0.08] px-2.5 py-1 text-[13px] text-mist-200">
            {n}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-mist-500">Shown only with each tester&apos;s consent.</p>
    </section>
  );
}
