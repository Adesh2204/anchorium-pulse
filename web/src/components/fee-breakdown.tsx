"use client";

import { Info } from "lucide-react";
import type { ReactNode } from "react";
import type { OrderFees } from "@/lib/orders-shared";
import { Pill, cx } from "./ui";

function Row({ label, value, caption, testId, strong }: { label: string; value: ReactNode; caption?: ReactNode; testId?: string; strong?: boolean }) {
  return (
    <div className="px-4 py-3" data-testid={testId}>
      <div className="flex items-baseline justify-between gap-4">
        <dt className={cx("min-w-0", strong ? "text-sm font-semibold text-mist-50" : "text-sm text-mist-300")}>{label}</dt>
        <dd className={cx("tabular shrink-0 text-right", strong ? "text-xl font-semibold tracking-tight text-mist-50" : "text-sm font-semibold text-mist-50")}>{value}</dd>
      </div>
      {caption ? <p className="mt-1 text-xs leading-relaxed text-mist-400">{caption}</p> : null}
    </div>
  );
}

/**
 * The Settlement Breakdown: item, the sponsor's convenience fee (paid to them directly, off-chain), the chain fee the
 * sponsor covers, ₹0 platform tax and ₹0 protocol fee, and the total the buyer sends their sponsor.
 * Shared by the checkout confirmation (before the order exists) and the order page.
 */
export function FeeBreakdownList({
  fees,
  itemFormatted,
  itemCaption,
  totalLabel = "Total you pay your sponsor",
  className,
}: {
  fees: OrderFees;
  itemFormatted: string;
  /** e.g. "0.000142 BTC locked on-chain for cloudnode.ai · $10.00". */
  itemCaption?: ReactNode;
  totalLabel?: string;
  className?: string;
}) {
  const zero = fees.protocolFeeFormatted;
  return (
    <div className={cx("space-y-3", className)} data-testid="fee-breakdown">
      <dl className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-ink-950">
        <Row label="Item price" value={itemFormatted} caption={itemCaption} testId="fee-item" />
        <Row
          label="Sponsor Convenience Fee"
          value={`+${fees.sponsorFeeFormatted}`}
          caption="Paid directly to your verified peer sponsor, off-chain. Anchorium Pulse never receives it."
          testId="fee-sponsor"
        />
        <Row
          label="On-Chain Network Fee"
          value={zero}
          caption={
            <>
              <span className="block text-mist-300">Covered by Sponsor · {zero} Gas Fee for Buyer</span>
              {fees.networkFeeFormatted ? (
                <span className="block">Estimated {fees.networkFeeFormatted} at today&apos;s gas price, paid by your sponsor.</span>
              ) : null}
            </>
          }
          testId="fee-network"
        />
        <Row label="Platform Tax / GST" value={fees.platformTaxFormatted} testId="fee-tax" />
        <Row label={totalLabel} value={fees.totalBuyerPayableFormatted} caption="Item price + sponsor convenience fee." testId="fee-total" strong />
      </dl>
      <div className="flex flex-wrap items-center gap-2" data-testid="protocol-fee-badge">
        <Pill tone="pulse" className="tabular">
          Anchorium Pulse Protocol Fee: {zero}
        </Pill>
      </div>
      <p className="flex gap-2 text-xs leading-relaxed text-mist-500" data-testid="tax-note">
        <Info className="mt-0.5 size-3.5 shrink-0 text-mist-500" strokeWidth={1.75} aria-hidden />
        <span>{fees.taxNote}</span>
      </p>
    </div>
  );
}
