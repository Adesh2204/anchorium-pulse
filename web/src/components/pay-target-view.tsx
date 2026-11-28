"use client";

import type { Address } from "viem";
import { shortAddress } from "@/lib/format";
import { FiatAssetBar } from "./form-parts";
import { InstantPayForm } from "./instant-pay-form";
import { TrustBadge, VerifiedAgentId } from "./trust-badge";
import { Card, CopyButton } from "./ui";

export type PayTarget = {
  address: Address;
  handle: string | null;
  trust: number;
  paymentsReceived: number;
  escrowsCompleted: number;
  activatedAt: number;
};

/** /pay/[target] for an opted-in profile: trust badge plus a 1-tap fiat payment card. */
export function PayTargetView({ target }: { target: PayTarget }) {
  const name = target.handle ? `${target.handle}.ai` : shortAddress(target.address);
  return (
    <div className="mx-auto max-w-xl space-y-5">
      <Card>
        <div className="flex items-center gap-4">
          <span className="grid size-16 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-pulse-400 to-bronze-400 text-3xl font-extrabold text-ink-950">
            {(target.handle ?? "#").slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-mist-400">Pay</p>
            <h1 className="truncate text-2xl font-bold tracking-tight text-mist-50">{name}</h1>
            <div className="mt-1 flex items-center gap-2">
              <VerifiedAgentId />
              <CopyButton text={target.address} label="Copy wallet address" iconOnly variant="ghost" />
            </div>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <TrustBadge score={target.trust} />
          <span className="text-xs text-mist-400">
            {target.paymentsReceived} payments received · {target.escrowsCompleted} escrows completed
          </span>
        </div>
      </Card>
      <Card className="@container space-y-5">
        <FiatAssetBar />
        <InstantPayForm fixedRecipient={{ address: target.address, handle: target.handle, trust: target.trust }} />
      </Card>
    </div>
  );
}
