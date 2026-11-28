"use client";

import { ArrowUpRight, AudioLines, Copy, ExternalLink, FileCode2, ShoppingBag, Target, Terminal } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { shortAddress } from "@/lib/format";
import { useMe, useSelfAccount } from "@/lib/hooks";
import { useApp } from "../app-context";
import { useUi } from "../providers";
import { useToast } from "../toast";
import { TrustBadge } from "../trust-badge";
import { cx, useCopy } from "../ui";

function Tile({ title, sub, art, action }: { title: string; sub: string; art: ReactNode; action: (body: ReactNode, className: string) => ReactNode }) {
  const body = (
    <>
      <span className="relative block aspect-[4/3] overflow-hidden rounded-2xl border border-white/[0.06] bg-ink-950 transition duration-300 group-hover:border-pulse-400/40">
        {art}
      </span>
      <span className="mt-2 block truncate text-xs font-semibold text-mist-100">{title}</span>
      <span className="block truncate text-[11px] text-mist-500">{sub}</span>
    </>
  );
  return <li className="min-w-0">{action(body, "group block w-full text-left")}</li>;
}

function Marker({ label, active }: { label: string; active?: boolean }) {
  return (
    <span className="absolute -left-[27px] top-0.5 flex flex-col items-center gap-1" aria-hidden>
      <span className={cx("size-3 rounded-full ring-4", active ? "bg-pulse-400 ring-pulse-400/20" : "bg-mist-500 ring-white/[0.06]")} />
      <span className="tabular text-[9px] font-semibold text-mist-500">{label}</span>
    </span>
  );
}

/** "Pulse Notes": the contract, the agent guide and the trust goal, on a small timeline. */
export function PulseNotes({ className }: { className?: string }) {
  const { cfg } = useApp();
  const { openGuide } = useUi();
  const me = useMe();
  const self = useSelfAccount();
  const toast = useToast();
  const { copy } = useCopy();
  const explorer = cfg.explorerTxBase && cfg.hub ? `${cfg.explorerTxBase.replace(/tx\/?$/, "address/")}${cfg.hub}` : null;

  return (
    <section aria-labelledby="notes-title" className={cx("rounded-[30px] border border-white/[0.07] bg-ink-900/90 p-4 sm:p-5", className)}>
      <div className="flex items-center gap-3">
        <span className="grid size-10 place-items-center rounded-full border border-white/[0.08] bg-ink-950 text-pulse-300" aria-hidden>
          <AudioLines className="size-[18px]" />
        </span>
        <h2 id="notes-title" className="text-lg font-semibold tracking-tight text-mist-50">
          Pulse Notes
        </h2>
        <Link
          href="/profile"
          aria-label="Open your profile"
          className="ml-auto grid size-10 place-items-center rounded-full border border-white/[0.08] text-mist-200 transition hover:-rotate-45 hover:border-pulse-400/40 hover:text-pulse-200"
        >
          <ArrowUpRight className="size-4" aria-hidden />
        </Link>
      </div>

      <div className="relative mt-5 space-y-4 pl-8">
        <span className="absolute bottom-3 left-[13px] top-2 w-px bg-gradient-to-b from-pulse-400/70 via-white/10 to-white/[0.04]" aria-hidden />

        <div className="relative rounded-[22px] border border-white/[0.06] bg-ink-950/60 p-3.5">
          <Marker label="01" active />
          <p className="flex items-center gap-2 text-sm font-semibold text-mist-50">
            <FileCode2 className="size-4 text-pulse-300" aria-hidden /> On-chain proofs
          </p>
          <ul className="mt-3 grid grid-cols-3 gap-2.5">
            <Tile
              title="AgentPayHub"
              sub={cfg.hub ? shortAddress(cfg.hub) : "Not deployed"}
              art={
                <span className="absolute inset-0 flex flex-col justify-center gap-1.5 px-2.5" aria-hidden>
                  {[70, 46, 84, 38, 62].map((w, i) => (
                    <span key={i} className={cx("h-1 rounded-full", i % 2 ? "bg-white/15" : "bg-pulse-400/70")} style={{ width: `${w}%` }} />
                  ))}
                  <span className="absolute bottom-1.5 right-1.5 rounded bg-pulse-400 px-1 text-[8px] font-bold text-ink-950">.sol</span>
                </span>
              }
              action={(body, className) =>
                explorer ? (
                  <a href={explorer} target="_blank" rel="noopener noreferrer" className={className} aria-label="AgentPayHub on BscScan">
                    {body}
                  </a>
                ) : (
                  <button
                    type="button"
                    className={className}
                    disabled={!cfg.hub}
                    aria-label="Copy the AgentPayHub address"
                    onClick={async () => {
                      if (!cfg.hub) return;
                      await copy(cfg.hub);
                      toast({ kind: "success", title: "Hub address copied", body: cfg.hub });
                    }}
                  >
                    {body}
                  </button>
                )
              }
            />
            <Tile
              title="baw CLI"
              sub="Agent guide"
              art={
                <span className="absolute inset-0 flex flex-col justify-center gap-1 px-2.5 font-mono text-[9px] leading-none text-pulse-300" aria-hidden>
                  <span>$ baw</span>
                  <span className="text-mist-500">› preview</span>
                  <span className="text-mist-500">› execute</span>
                  <Terminal className="absolute bottom-1.5 right-1.5 size-3.5 text-mist-500" />
                </span>
              }
              action={(body, className) => (
                <button type="button" className={className} onClick={openGuide} aria-label="Open the AI Agent CLI & Dev Mode Guide">
                  {body}
                </button>
              )}
            />
            <Tile
              title="Demo Shop"
              sub="Guest flow"
              art={
                <span className="absolute inset-0 grid place-items-center" aria-hidden>
                  <span className="grid size-10 place-items-center rounded-full bg-gold text-ink-950 shadow-[0_0_30px_-4px_rgba(226,176,68,0.7)]">
                    <ShoppingBag className="size-5" />
                  </span>
                </span>
              }
              action={(body, className) => (
                <Link href="/checkout" className={className}>
                  {body}
                </Link>
              )}
            />
          </ul>
          <p className="mt-3 flex items-center gap-1.5 text-[11px] text-mist-500">
            {explorer ? <ExternalLink className="size-3" aria-hidden /> : <Copy className="size-3" aria-hidden />}
            {explorer ? "Verified contract on BscScan" : "Local Anvil: tap the hub to copy its address"}
          </p>
        </div>

        <div className="relative rounded-[22px] border border-white/[0.06] bg-ink-950/60 p-3.5">
          <Marker label="02" />
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-sm font-semibold text-mist-50">
              <Target className="size-4 text-pulse-300" aria-hidden /> Goal
            </p>
            <Link
              href="/profile"
              aria-label="Your trust score"
              className="grid size-8 place-items-center rounded-full border border-white/[0.08] text-mist-300 transition hover:border-pulse-400/40 hover:text-pulse-200"
            >
              <ArrowUpRight className="size-3.5" aria-hidden />
            </Link>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-mist-300">
            <b className="font-semibold text-mist-50">Earn trust that can&apos;t be bought.</b> The first escrow release from each{" "}
            <b className="font-semibold text-pulse-200">new payer</b> adds +1 soulbound trust to the payee.
          </p>
          {me.isConnected && self.data ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-xs text-mist-500">You:</span>
              <TrustBadge score={self.data.profile.uniqueTrustedPayers} size="sm" />
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
