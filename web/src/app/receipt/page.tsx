import type { Metadata } from "next";
import { ShareActions } from "@/components/share-actions";
import { Card, Pill } from "@/components/ui";
import { getBaseUrl } from "@/lib/base-url.server";
import { getAppConfig } from "@/lib/config.server";
import { minorToDecimalString } from "@/lib/fiat";
import { formatDateTimeUtc, shortHash } from "@/lib/format";
import { SHAREABLE_MODES } from "@/lib/receipt-shared";
import { loadReceipt, MODE_HEADLINE, receiptAmountText, receiptQuery, receiptTokenText } from "@/lib/receipt.server";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

function toParams(sp: Record<string, string | string[] | undefined>): URLSearchParams {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string") q.set(k, v);
  return q;
}

async function load(sp: Props["searchParams"]) {
  const params = toParams(await sp);
  const receipt = await loadReceipt(getAppConfig(), params);
  // Canonical query: verified receipts reproduce from on-chain values, previews from the given params.
  const query = receipt.verified
    ? receiptQuery({
        tx: receipt.txHash,
        fiat: receipt.fiat,
        amount: receipt.fiatMinor !== null ? minorToDecimalString(receipt.fiatMinor) : null,
        to: receipt.to,
        from: receipt.from,
        mode: SHAREABLE_MODES.includes(receipt.mode) ? receipt.mode : "instant",
        memo: receipt.memo,
      })
    : params.toString();
  const base = await getBaseUrl();
  return { receipt, imageUrl: `${base}/api/receipt?${query}`, shareUrl: `${base}/receipt?${query}` };
}

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { receipt, imageUrl } = await load(searchParams);
  const title = `${receiptAmountText(receipt)} ${receipt.verified ? MODE_HEADLINE[receipt.mode] : "receipt preview"}`;
  const description = receipt.verified ? "Settled on-chain between verified Agent IDs on Anchorium Pulse." : "Unverified receipt preview.";
  return {
    title,
    description,
    openGraph: { title, description, images: [{ url: imageUrl, width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title, description, images: [imageUrl] },
  };
}

export default async function ReceiptPage({ searchParams }: Props) {
  const { receipt, imageUrl, shareUrl } = await load(searchParams);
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
        <img src={imageUrl} alt={`${amount} ${headline}`} className="aspect-[1200/630] w-full rounded-xl border border-white/10 bg-ink-950" />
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
                {getAppConfig().explorerTxBase && receipt.verified ? (
                  <a className="underline underline-offset-2" href={`${getAppConfig().explorerTxBase}${receipt.txHash}`} target="_blank" rel="noopener noreferrer">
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
