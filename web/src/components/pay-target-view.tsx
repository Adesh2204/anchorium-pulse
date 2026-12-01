"use client";

import { useState } from "react";
import type { Address } from "viem";
import { shortAddress } from "@/lib/format";
import { FiatAssetBar } from "./form-parts";
import { InstantPayForm } from "./instant-pay-form";
import { RiskNote } from "./risk-note";
import { TrustBadge, VerifiedAgentId } from "./trust-badge";
import { Card, CopyButton, Segmented } from "./ui";
import { UpiPayPanel, type UpiPayee } from "./upi-pay-panel";

export type PayTarget = {
  address: Address;
  handle: string | null;
  trust: number;
  paymentsReceived: number;
  escrowsCompleted: number;
  activatedAt: number;
};

/** /pay/[target] for an opted-in profile: trust badge plus Crypto and (if they added a UPI ID) UPI tabs. */
export function PayTargetView({ target, upi }: { target: PayTarget; upi: UpiPayee | null }) {
  const name = target.handle ? `${target.handle}.ai` : shortAddress(target.address);
  const [tab, setTab] = useState<"crypto" | "upi">("crypto");
  return (
    <div className="mx-auto max-w-xl space-y-5">
      <Card>
        <div className="flex items-center gap-4">
          <span className="grid size-16 shrink-0 place-items-center rounded-2xl bg-pulse-400/[0.14] text-3xl font-semibold text-pulse-200">
            {(target.handle ?? "#").slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-mist-400">Pay</p>
            <h1 className="truncate text-2xl font-semibold tracking-tight text-mist-50">{name}</h1>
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
        {upi ? (
          <Segmented
            label="How to pay"
            value={tab}
            onChange={setTab}
            options={[
              { value: "crypto", label: "Crypto" },
              { value: "upi", label: "UPI" },
            ]}
          />
        ) : null}
        {tab === "upi" && upi ? (
          <UpiPayPanel target={target.handle ?? target.address} payee={upi} label={name} />
        ) : (
          <>
            <FiatAssetBar />
            <InstantPayForm fixedRecipient={{ address: target.address, handle: target.handle, trust: target.trust }} />
            <RiskNote compact tax />
          </>
        )}
      </Card>
      {tab === "crypto" ? (
        <p className="text-center text-xs text-mist-500">Crypto payments are checked on-chain. UPI payments are between your bank and theirs.</p>
      ) : null}
    </div>
  );
}
