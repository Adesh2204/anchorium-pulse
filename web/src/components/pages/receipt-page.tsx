"use client";

import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useApp } from "@/components/app-context";
import { ShareActions } from "@/components/share-actions";
import { Card, Pill } from "@/components/ui";
import { minorToDecimalString } from "@/lib/fiat";
import { formatDateTimeUtc, shortHash } from "@/lib/format";
import { receiptAmountText, receiptTokenText, useReceiptImage } from "@/lib/receipt-canvas";
import { MODE_HEADLINE, receiptQuery, SHAREABLE_MODES } from "@/lib/receipt-shared";

/** /receipt?tx=…: verified on-chain values when the transaction is a hub call, else a clearly marked preview. */
export function ReceiptPage() {
  const { cfg } = useApp();
  const [query, setQuery] = useState<string | null>(null);
  const [origin, setOrigin] = useState(cfg.siteUrl ?? "");
  useEffect(() => {
    setQuery(window.location.search.replace(/^\?/, ""));
    if (!cfg.siteUrl) setOrigin(window.location.origin);
  }, [cfg.siteUrl]);
  const { receipt, imageUrl, error } = useReceiptImage(query);

  if (error) return <Card className="mx-auto max-w-2xl text-sm text-mist-300">Can&apos;t load this receipt right now. Please try again in a moment.</Card>;
  if (!receipt) {
    return (
      <Card className="mx-auto flex max-w-2xl items-center gap-3 text-sm text-mist-300">
        <Loader2 className="size-4 animate-spin text-pulse-300" aria-hidden /> Loading receipt…
      </Card>
    );
  }

  // Canonical link: verified receipts reproduce from on-chain values, previews from the given params.
  const canonical = receipt.verified
    ? receiptQuery({
        tx: receipt.txHash,
        fiat: receipt.fiat,
        amount: receipt.fiatMinor !== null ? minorToDecimalString(BigInt(receipt.fiatMinor)) : null,
        to: receipt.to,
        from: receipt.from,
        mode: SHAREABLE_MODES.includes(receipt.mode) ? receipt.mode : "instant",
        memo: receipt.memo,
      })
    : (query ?? "");
  const shareUrl = `${origin}/receipt?${canonical}`;
  const amount = receiptAmountText(receipt);
  const headline = receipt.verified ? MODE_HEADLINE[receipt.mode] : "receipt preview";
  const token = receiptTokenText(receipt);

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-semibold text-mist-50">
            {amount} {headline}
          </h1>
          {receipt.verified ? <Pill tone="pulse">✓ Verified on-chain</Pill> : <Pill tone="amber">Unverified preview</Pill>}
        </div>
        {imageUrl ? (
          <img src={imageUrl} alt={`${amount} ${headline}`} className="aspect-[1200/630] w-full rounded-xl border border-white/10 bg-ink-950" />
        ) : (
          <div className="aspect-[1200/630] w-full animate-pulse rounded-xl border border-white/10 bg-ink-900" aria-label="Drawing the receipt image" />
        )}
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          {receipt.fromLabel ? (
            <div>
              <dt className="text-xs text-mist-500">From</dt>
              <dd className="font-semibold text-mist-100">{receipt.fromLabel}</dd>
            </div>
          ) : null}
          {receipt.toLabel ? (
            <div>
              <dt className="text-xs text-mist-500">To</dt>
              <dd className="font-semibold text-mist-100">{receipt.toLabel}</dd>
            </div>
          ) : null}
          {token ? (
            <div>
              <dt className="text-xs text-mist-500">Settled</dt>
              <dd className="font-semibold text-mist-100">{token}</dd>
            </div>
          ) : null}
          {receipt.timestamp ? (
            <div>
              <dt className="text-xs text-mist-500">Time</dt>
              <dd className="font-semibold text-mist-100">{formatDateTimeUtc(receipt.timestamp)} UTC</dd>
            </div>
          ) : null}
          {receipt.txHash ? (
            <div className="sm:col-span-2">
              <dt className="text-xs text-mist-500">Transaction · {receipt.chainLabel}</dt>
              <dd className="font-mono text-xs text-mist-200">
                {cfg.explorerTxBase && receipt.verified ? (
                  <a className="underline underline-offset-2" href={`${cfg.explorerTxBase}${receipt.txHash}`} target="_blank" rel="noopener noreferrer">
                    {shortHash(receipt.txHash)}
                  </a>
                ) : (
                  shortHash(receipt.txHash)
                )}
              </dd>
            </div>
          ) : null}
        </dl>
        <ShareActions shareUrl={shareUrl} imageUrl={imageUrl} postText={`${amount} ${headline} with Anchorium Pulse • Verified Agent ID`} />
      </Card>
    </div>
  );
}
