"use client";

import { CircleCheck, CircleX, Hourglass, Terminal, Users } from "lucide-react";
import { useState } from "react";
import { cliClipboardText } from "@/lib/cli-copy";
import { formatFiatMinor } from "@/lib/fiat";
import { formatDateTime, formatTokenAmount, sameAddress, shortAddress, timeLeft, tokenLabel } from "@/lib/format";
import { readUsdtAllowance, txPhaseLabel, useMe, useNow, useSplit, useTxRunner } from "@/lib/hooks";
import { hubCalldata, NATIVE_TOKEN, withApproval, type TxStep } from "@/lib/hub-calls";
import { useApp } from "./app-context";
import { ActionGate } from "./form-parts";
import { ReceiptModal, type ReceiptInfo } from "./receipt-modal";
import { useToast } from "./toast";
import { Button, Card, CopyButton, Pill, Skeleton, useCopy } from "./ui";

export function SplitView({ id }: { id: bigint }) {
  const { cfg, publicClient } = useApp();
  const me = useMe();
  const split = useSplit(id);
  const now = useNow();
  const tx = useTxRunner();
  const toast = useToast();
  const { copy } = useCopy();
  const [receipt, setReceipt] = useState<ReceiptInfo | null>(null);

  if (split.isPending) {
    return (
      <Card className="mx-auto max-w-xl space-y-3">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-24" />
        <Skeleton className="h-12" />
      </Card>
    );
  }
  if (split.isError) return <Card className="mx-auto max-w-xl text-sm text-rose-300">Couldn&apos;t load this split from the chain.</Card>;
  const s = split.data;
  if (!s) {
    return (
      <Card className="mx-auto max-w-xl text-center">
        <h1 className="text-xl font-bold text-mist-50">Split #{id.toString()} not found</h1>
        <p className="mt-1 text-sm text-mist-400">Check the link. Split ids start at 0.</p>
      </Card>
    );
  }

  const isNative = sameAddress(s.token, NATIVE_TOKEN);
  const expired = now > s.deadline;
  const full = s.sharesPaid >= s.totalShares;
  const open = !s.closed && !expired && !full;
  const isCreator = !!me.address && sameAddress(me.address, s.creator);
  const isRecipient = !!me.address && sameAddress(me.address, s.recipient);
  const pct = Math.round((s.sharesPaid / s.totalShares) * 100);
  const shareText = s.fiat ? formatFiatMinor(s.fiatShareMinor, s.fiat) : `${formatTokenAmount(s.shareAmount)} ${tokenLabel(isNative)}`;
  const status = s.closed ? (full ? "Fully paid" : "Closed") : expired ? "Expired" : "Open";

  async function paySteps(): Promise<TxStep[]> {
    const call: TxStep = { label: `Pay share of split #${id}`, to: cfg.hub!, data: hubCalldata.paySplitShare(id), value: isNative ? s!.shareAmount : 0n };
    const allowance = me.address && !isNative ? await readUsdtAllowance(publicClient, cfg, me.address) : null;
    return withApproval({ token: isNative ? "NATIVE" : "USDT", usdt: cfg.usdt, hub: cfg.hub!, amount: s!.shareAmount, allowance, call });
  }

  async function pay() {
    if (!me.address || !s) return;
    const result = await tx.run(await paySteps());
    if (result && s.fiat) {
      setReceipt({
        hash: result.hash,
        mode: "split",
        fiat: s.fiat,
        fiatMinor: s.fiatShareMinor,
        from: me.address,
        to: s.recipient,
        memo: s.memo,
        tokenText: `${formatTokenAmount(s.shareAmount)} ${tokenLabel(isNative)}`,
      });
    }
  }

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <Card className="space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-mist-400">Split bill #{id.toString()}</p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-mist-50">{s.memo || "Split bill"}</h1>
            <p className="mt-1 text-sm text-mist-400">
              Paying <span className="font-semibold text-mist-100">{s.recipientLabel ?? shortAddress(s.recipient)}</span>
              {s.creatorLabel && !sameAddress(s.creator, s.recipient) ? <> · created by {s.creatorLabel}</> : null}
            </p>
          </div>
          <Pill tone={open ? "pulse" : s.closed && full ? "sky" : "amber"}>{status}</Pill>
        </div>

        <div className="rounded-2xl border border-white/[0.07] bg-ink-950/60 p-4">
          <p className="text-xs font-medium text-mist-400">Your share</p>
          <p className="tabular text-4xl font-extrabold tracking-tight text-mist-50">{shareText}</p>
          <p className="mt-1 text-xs text-mist-400">
            {formatTokenAmount(s.shareAmount)} {tokenLabel(isNative)} · fixed when the split was created
            {s.fiat ? ` · total ${formatFiatMinor(s.fiatShareMinor * BigInt(s.totalShares), s.fiat)}` : ""}
          </p>
        </div>

        <div>
          <div className="flex items-center justify-between text-sm">
            <span className="inline-flex items-center gap-1.5 font-semibold text-mist-100">
              <Users className="size-4 text-pulse-300" aria-hidden /> {s.sharesPaid} of {s.totalShares} paid
            </span>
            <span className="inline-flex items-center gap-1 text-xs text-mist-400">
              <Hourglass className="size-3.5" aria-hidden />
              {s.closed ? `closed` : timeLeft(s.deadline, now)}
            </span>
          </div>
          <div
            className="mt-2 h-3 overflow-hidden rounded-full bg-white/[0.06]"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={s.totalShares}
            aria-valuenow={s.sharesPaid}
            aria-label="Shares paid"
          >
            <div className="h-full rounded-full bg-gradient-to-r from-pulse-400 to-bronze-400 transition-all" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-1 text-xs text-mist-500">Expires {formatDateTime(s.deadline)}</p>
        </div>

        {s.iPaid ? (
          <p className="flex items-center gap-2 rounded-2xl border border-pulse-400/30 bg-pulse-400/10 p-3 text-sm text-pulse-100">
            <CircleCheck className="size-5" aria-hidden /> You&apos;ve paid your share. Thank you!
          </p>
        ) : isRecipient ? (
          <p className="rounded-2xl border border-white/[0.07] bg-ink-950/60 p-3 text-sm text-mist-300">You&apos;re collecting this split. Share the link with everyone who owes.</p>
        ) : open ? (
          <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
            <ActionGate>
              <Button size="lg" className="w-full" onClick={() => void pay()} loading={tx.busy} disabled={!s.recipientActive}>
                {tx.busy ? txPhaseLabel(tx.state) : `Pay My Share · ${shareText}`}
              </Button>
            </ActionGate>
            <Button
              variant="secondary"
              size="lg"
              onClick={async () => {
                await copy(cliClipboardText(cfg, await paySteps(), me.address));
                toast({ kind: "success", title: "baw CLI copied", body: isNative ? "One call with your share as --value." : "Two calls: approve, then pay." });
              }}
            >
              <Terminal className="size-5" aria-hidden /> Copy baw CLI
            </Button>
          </div>
        ) : (
          <p className="rounded-2xl border border-white/[0.07] bg-ink-950/60 p-3 text-sm text-mist-300">This split no longer accepts payments.</p>
        )}
        {!s.recipientActive && open ? (
          <p className="text-xs text-ember-200">The recipient has deactivated their profile, so shares can&apos;t be paid right now.</p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-4">
          <CopyButton text={typeof window !== "undefined" ? window.location.href : `/split/${id}`} label="Copy Split Link" />
          {isCreator && !s.closed ? (
            <Button
              variant="danger"
              size="sm"
              loading={tx.busy}
              onClick={() => void tx.run([{ label: "Close split", to: cfg.hub!, data: hubCalldata.closeSplitBill(id), value: 0n }])}
            >
              <CircleX className="size-4" aria-hidden /> Close Split Early
            </Button>
          ) : null}
        </div>
      </Card>
      <ReceiptModal receipt={receipt} onClose={() => setReceipt(null)} />
    </div>
  );
}
