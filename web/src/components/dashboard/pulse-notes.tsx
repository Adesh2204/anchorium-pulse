"use client";

import { ArrowRight, ArrowUpRight, Check, Copy } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { shortAddress } from "@/lib/format";
import { useMe, useSelfAccount } from "@/lib/hooks";
import { useApp } from "../app-context";
import { useUi } from "../providers";
import { useToast } from "../toast";
import { TrustBadge } from "../trust-badge";
import { cx, useCopy } from "../ui";

// Build-time flag, declared in this module so the minifier folds it and drops the dead branch (and its strings).
const GUEST_CHECKOUT_ENABLED = process.env.NEXT_PUBLIC_CHAIN_MODE !== "mainnet";

const rowAction = "inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[13px] font-medium text-mist-200 transition-colors hover:bg-white/[0.05] hover:text-mist-50";

function Row({ name, detail, action }: { name: string; detail: ReactNode; action: ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="text-sm text-mist-50">{name}</p>
        <p className="truncate text-[13px] text-mist-400">{detail}</p>
      </div>
      {action}
    </li>
  );
}

/** The contract, the agent guide and the demo shop, then what the trust score means. */
export function PulseNotes({ className }: { className?: string }) {
  const { cfg } = useApp();
  const { openGuide } = useUi();
  const me = useMe();
  const self = useSelfAccount();
  const toast = useToast();
  const { copy, copied } = useCopy();
  const explorer = cfg.explorerTxBase && cfg.hub ? `${cfg.explorerTxBase.replace(/tx\/?$/, "address/")}${cfg.hub}` : null;

  return (
    <section aria-labelledby="notes-title" className={cx("rounded-2xl border border-white/[0.08] bg-ink-900 px-4 pt-4 sm:px-5", className)}>
      <h2 id="notes-title" className="text-lg font-semibold text-mist-50">
        Contract and guides
      </h2>
      <ul className="mt-1 divide-y divide-white/[0.06]">
        <Row
          name="AgentPayHub"
          detail={cfg.hub ? <span className="font-mono text-xs">{shortAddress(cfg.hub)}</span> : "Launching soon"}
          action={
            !cfg.hub ? null : (
              <span className="flex shrink-0 items-center">
              <button
                type="button"
                className={rowAction}
                aria-label="Copy the AgentPayHub address"
                onClick={async () => {
                  if (!cfg.hub) return;
                  await copy(cfg.hub);
                  toast({ kind: "success", title: "Hub address copied", body: cfg.hub });
                }}
              >
                {copied ? <Check className="size-3.5 text-pulse-300" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
                {copied ? "Copied" : "Copy"}
              </button>
              {explorer ? (
                <a href={explorer} target="_blank" rel="noopener noreferrer" className={rowAction} aria-label="AgentPayHub on BscScan">
                  BscScan <ArrowUpRight className="size-3.5" aria-hidden />
                </a>
              ) : null}
              </span>
            )
          }
        />
        <Row
          name="Agent guide"
          detail="baw CLI, SKILL.md and Developer Mode"
          action={
            <button type="button" className={rowAction} onClick={openGuide} aria-label="Open the AI Agent CLI & Dev Mode Guide">
              Open <ArrowRight className="size-3.5" aria-hidden />
            </button>
          }
        />
        {GUEST_CHECKOUT_ENABLED ? (
          <Row
            name="Demo Shop"
            detail="Guest Checkout with no wallet (staging only)"
            action={
              <Link href="/checkout" className={rowAction}>
                Visit <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            }
          />
        ) : null}
      </ul>

      <div className="-mx-4 mt-1 border-t border-white/[0.06] px-4 py-4 sm:-mx-5 sm:px-5">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-medium text-mist-50">Trust score</p>
          {me.isConnected && self.data ? <TrustBadge score={self.data.profile.uniqueTrustedPayers} size="sm" /> : null}
        </div>
        <p className="mt-1.5 text-[13px] leading-relaxed text-mist-400">
          The first escrow release from each new payer adds 1 to the payee&apos;s score. Repeat payers don&apos;t count, and the score is
          soulbound, so it can&apos;t be bought or moved.
        </p>
        <Link href="/profile" className="mt-2 inline-flex items-center gap-1 text-[13px] font-medium text-pulse-300 hover:text-pulse-200">
          Your profile <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </div>
    </section>
  );
}
