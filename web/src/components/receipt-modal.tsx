"use client";

import { CircleCheck, Download, ExternalLink } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { Address, Hex } from "viem";
import { formatFiatMinor, minorToDecimalString, type Fiat } from "@/lib/fiat";
import { shortHash } from "@/lib/format";
import { MODE_HEADLINE, receiptQuery, xIntentUrl, type ReceiptMode } from "@/lib/receipt-shared";
import { useApp } from "./app-context";
import { CopyButton, Sheet } from "./ui";

// Build-time flag, declared in this module so the minifier drops local-only code (and its strings) from mainnet.
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

export type ReceiptInfo = {
  hash: Hex;
  mode: Extract<ReceiptMode, "instant" | "escrow" | "split" | "release">;
  fiat: Fiat;
  fiatMinor: bigint;
  from: Address;
  to: Address;
  memo: string;
  tokenText: string;
  extra?: ReactNode;
};

export function receiptLinks(r: ReceiptInfo, origin: string) {
  const query = receiptQuery({
    tx: r.hash,
    fiat: r.fiat,
    amount: minorToDecimalString(r.fiatMinor),
    to: r.to,
    from: r.from,
    mode: r.mode,
    memo: r.memo,
  });
  return { imageUrl: `/api/receipt?${query}`, shareUrl: `${origin}/receipt?${query}` };
}

export function ReceiptModal({ receipt, onClose }: { receipt: ReceiptInfo | null; onClose: () => void }) {
  const { cfg } = useApp();
  const [origin, setOrigin] = useState(cfg.siteUrl ?? "");
  useEffect(() => {
    if (!cfg.siteUrl) setOrigin(window.location.origin);
  }, [cfg.siteUrl]);
  if (!receipt) return null;

  const { imageUrl, shareUrl } = receiptLinks(receipt, origin);
  const amount = formatFiatMinor(receipt.fiatMinor, receipt.fiat);
  const headline = MODE_HEADLINE[receipt.mode];
  const postText = `${amount} ${headline} with Anchorium Pulse • Verified Agent ID`;

  return (
    <Sheet open onClose={onClose} title="Receipt" description="Verified from the transaction on-chain.">
      <div className="space-y-4">
        <div className="flex flex-col items-center text-center">
          <span className="grid size-14 place-items-center rounded-full bg-pulse-400/15 ring-1 ring-pulse-400/40">
            <CircleCheck className="size-8 text-pulse-300" aria-hidden />
          </span>
          <p className="tabular mt-3 text-4xl font-semibold tracking-tight text-mist-50">{amount}</p>
          <p className="mt-1 text-sm font-medium text-mist-200">
            {headline} <span className="text-pulse-400">•</span> Verified Agent ID
          </p>
          <p className="mt-1 text-xs text-mist-400">{receipt.tokenText}</p>
        </div>
        <img
          src={imageUrl}
          alt={`Receipt: ${amount} ${headline}`}
          className="aspect-[1200/630] w-full rounded-xl border border-white/10 bg-ink-950 object-cover"
        />
        <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-ink-950 px-3 py-2 text-xs text-mist-300">
          <span className="truncate font-mono">tx {shortHash(receipt.hash)}</span>
          <span className="flex items-center gap-1">
            {cfg.explorerTxBase ? (
              <a
                href={`${cfg.explorerTxBase}${receipt.hash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1 rounded-xl px-2 font-semibold text-mist-100 hover:bg-white/5"
              >
                BscScan <ExternalLink className="size-3.5" aria-hidden />
              </a>
            ) : null}
            <CopyButton text={receipt.hash} label="Copy transaction hash" iconOnly variant="ghost" />
          </span>
        </div>
        {receipt.extra}
        <a
          href={xIntentUrl(postText, shareUrl)}
          target="_blank"
          rel="noopener noreferrer"
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-mist-50 px-4 py-2 text-center text-sm font-medium leading-tight text-ink-950 transition-colors hover:bg-white"
        >
          <svg viewBox="0 0 24 24" className="size-4 shrink-0" aria-hidden>
            <path fill="currentColor" d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
          </svg>
          <span>Post Receipt on X</span>
        </a>
        <div className="grid grid-cols-2 gap-2">
          <CopyButton text={shareUrl} label="Copy link" size="md" />
          <a
            href={imageUrl}
            download="anchorium-pulse-receipt.png"
            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-white/[0.12] text-sm font-medium text-mist-50 transition-colors hover:border-white/20 hover:bg-white/[0.04]"
          >
            <Download className="size-4" aria-hidden /> Download PNG
          </a>
        </div>
        {(!IS_MAINNET_BUILD && cfg.mode === "local") ? (
          <p className="text-center text-xs text-mist-500">Local mode: X can&apos;t preview localhost links. Set NEXT_PUBLIC_SITE_URL on a public deploy.</p>
        ) : null}
      </div>
    </Sheet>
  );
}
