"use client";

import { ExternalLink, Wallet } from "lucide-react";
import Link from "next/link";
import { formatFiatMinor, minorToDecimalString, type Fiat } from "@/lib/fiat";
import { STATUS_META, type OrderStatus } from "@/lib/shop-shared";
import { buildUpiLink } from "@/lib/upi";
import { PayCode } from "../pay-code";
import { Card, CopyButton, Pill } from "../ui";

export function fiatText(fiat: Fiat, minor: string | bigint): string {
  return formatFiatMinor(BigInt(minor), fiat);
}

export function inrText(paise: string | bigint): string {
  return formatFiatMinor(BigInt(paise), "INR");
}

export function StatusPill({ status }: { status: OrderStatus }) {
  const m = STATUS_META[status];
  return <Pill tone={m.tone}>{m.label}</Pill>;
}

/** For pages that act for a wallet: a link to sign in with it, coming back here afterwards. */
export function WalletSignInCard({ title, body, callbackUrl, button = "Sign in with your wallet" }: { title: string; body: string; callbackUrl: string; button?: string }) {
  return (
    <Card className="mx-auto max-w-xl text-center">
      <span className="mx-auto grid size-11 place-items-center rounded-2xl bg-pulse-400/[0.12] text-pulse-200">
        <Wallet className="size-5" aria-hidden />
      </span>
      <h1 className="mt-3 text-lg font-semibold text-mist-50">{title}</h1>
      <p className="mt-2 text-sm text-mist-400">{body}</p>
      <Link
        href={`/login?callbackUrl=${encodeURIComponent(callbackUrl)}`}
        className="mt-5 inline-flex h-11 items-center justify-center rounded-xl bg-pulse-400 px-5 text-sm font-semibold text-ink-950 transition-colors hover:bg-pulse-300"
      >
        {button}
      </Link>
    </Card>
  );
}

/**
 * Pay a UPI ID from any UPI app: the standard upi://pay link (opens the app on a phone), its QR code (scan from another
 * device) and the UPI ID to copy. Marked "confirmed by payer": we never see bank payments.
 */
export function UpiPayBlock({ vpa, name, paise, note }: { vpa: string; name: string; paise: string; note: string }) {
  const amount = minorToDecimalString(BigInt(paise));
  const link = buildUpiLink({ vpa, name, amount, note });
  return (
    <div className="space-y-4 rounded-2xl border border-white/[0.08] bg-ink-950 p-4">
      <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
        {link ? <PayCode value={link} label={`UPI QR code: pay ${inrText(paise)} to ${name}`} size={152} /> : null}
        <div className="min-w-0 flex-1 space-y-2 text-sm">
          <p className="text-mist-400">
            Pay <span className="tabular font-semibold text-mist-50">{inrText(paise)}</span> to
          </p>
          <p className="truncate font-semibold text-mist-50">{name}</p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 truncate rounded-lg bg-white/[0.05] px-2 py-1 text-[13px] text-mist-100">{vpa}</code>
            <CopyButton text={vpa} label="Copy UPI ID" iconOnly variant="ghost" />
          </div>
          <Pill tone="amber">UPI · confirmed by payer</Pill>
        </div>
      </div>
      {link ? (
        <a
          href={link}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-pulse-400 text-[15px] font-semibold text-ink-950 transition-colors hover:bg-pulse-300"
        >
          Open my UPI app <ExternalLink className="size-4" aria-hidden />
        </a>
      ) : null}
      <p className="text-xs text-mist-500">On a phone the button opens Google Pay, PhonePe, Paytm or your bank app. On a computer, scan the code with your phone.</p>
    </div>
  );
}
