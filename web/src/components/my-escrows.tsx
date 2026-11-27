"use client";

import { Hourglass, RefreshCw, ShieldCheck, Undo2, X } from "lucide-react";
import { useState } from "react";
import { cliClipboardText } from "@/lib/cli-copy";
import { formatFiatMinor } from "@/lib/fiat";
import { formatTokenAmount, sameAddress, shortAddress, timeLeft, tokenLabel } from "@/lib/format";
import { txPhaseLabel, useMe, useMyEscrows, useNow, usePublicLabel, useTxRunner, type EscrowRow } from "@/lib/hooks";
import { hubCalldata, NATIVE_TOKEN, type TxStep } from "@/lib/hub-calls";
import { useApp } from "./app-context";
import { ReceiptModal, type ReceiptInfo } from "./receipt-modal";
import { useToast } from "./toast";
import { Button, Card, Pill, Skeleton, useCopy } from "./ui";

function Counterparty({ row }: { row: EscrowRow }) {
  const other = row.role === "payer" ? row.payee : row.payer;
  const label = usePublicLabel(other);
  return <span className="font-semibold text-mist-50">{label.data ?? shortAddress(other)}</span>;
}

export function MyEscrows() {
  const { cfg } = useApp();
  const me = useMe();
  const escrows = useMyEscrows();
  const now = useNow();
  const tx = useTxRunner();
  const toast = useToast();
  const { copy } = useCopy();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ReceiptInfo | null>(null);

  if (!me.isConnected) return null;

  async function act(row: EscrowRow, kind: "release" | "cancel" | "refund") {
    if (!cfg.hub || !me.address) return;
    const data =
      kind === "release"
        ? hubCalldata.releaseEscrow(row.id)
        : kind === "cancel"
          ? hubCalldata.cancelEscrowByPayee(row.id)
          : hubCalldata.refundExpiredEscrow(row.id);
    const labels = { release: "Release escrow", cancel: "Cancel escrow", refund: "Refund expired escrow" } as const;
    setBusyId(`${row.id}:${kind}`);
    const result = await tx.run([{ label: labels[kind], to: cfg.hub, data, value: 0n }]);
    setBusyId(null);
    if (!result) return;
    if (kind === "release" && row.fiat) {
      setReceipt({
        hash: result.hash,
        mode: "release",
        fiat: row.fiat,
        fiatMinor: row.fiatMinor,
        from: row.payer,
        to: row.payee,
        memo: row.memo,
        tokenText: `${formatTokenAmount(row.amount)} ${tokenLabel(sameAddress(row.token, NATIVE_TOKEN))}`,
        extra: row.firstRelease ? (
          <p className="rounded-2xl border border-pulse-400/30 bg-pulse-400/10 p-3 text-center text-sm text-pulse-100">
            +1 Soulbound Trust Score for the payee. Trust counts unique payers, so it can&apos;t be farmed.
          </p>
        ) : undefined,
      });
    } else {
      toast({ kind: "success", title: kind === "cancel" ? "Escrow cancelled" : "Escrow refunded", body: "The funds went back to the payer." });
    }
  }

  async function copyCli(row: EscrowRow, kind: "release" | "cancel" | "refund") {
    if (!cfg.hub) return;
    const data =
      kind === "release"
        ? hubCalldata.releaseEscrow(row.id)
        : kind === "cancel"
          ? hubCalldata.cancelEscrowByPayee(row.id)
          : hubCalldata.refundExpiredEscrow(row.id);
    const step: TxStep = { label: `${kind} escrow #${row.id}`, to: cfg.hub, data, value: 0n };
    await copy(cliClipboardText(cfg, [step], me.address));
    toast({ kind: "success", title: "baw CLI copied", body: `Escrow #${row.id}: preview, check, then execute.` });
  }

  const rows = escrows.data ?? [];
  return (
    <Card>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-mist-50">My Active Escrows</h2>
          <p className="text-xs text-mist-400">Open escrows where you are the payer or the payee.</p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => void escrows.refetch()} aria-label="Refresh escrows" loading={escrows.isFetching}>
          {escrows.isFetching ? null : <RefreshCw className="size-4" aria-hidden />}
        </Button>
      </div>
      {escrows.isPending ? (
        <div className="space-y-2">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      ) : escrows.isError ? (
        <p className="text-sm text-rose-300">Couldn&apos;t load escrows from the chain.</p>
      ) : rows.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-white/10 p-6 text-center text-sm text-mist-400">No open escrows yet. Lock one above.</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => {
            const expired = now > row.deadline;
            const isNative = sameAddress(row.token, NATIVE_TOKEN);
            const busy = (k: string) => busyId === `${row.id}:${k}`;
            return (
              <li key={row.id.toString()} className="rounded-2xl border border-white/[0.07] bg-ink-950/50 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="tabular text-xl font-bold text-mist-50">
                      {row.fiat ? formatFiatMinor(row.fiatMinor, row.fiat) : `${formatTokenAmount(row.amount)} ${tokenLabel(isNative)}`}
                      <span className="ml-2 text-xs font-medium text-mist-400">
                        {formatTokenAmount(row.amount)} {tokenLabel(isNative)}
                      </span>
                    </p>
                    <p className="mt-0.5 text-sm text-mist-300">
                      {row.role === "payer" ? "To " : "From "}
                      <Counterparty row={row} />
                      <span className="text-mist-500"> · Escrow #{row.id.toString()}</span>
                    </p>
                    {row.memo ? <p className="mt-1 truncate text-sm text-mist-400">“{row.memo}”</p> : null}
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <Pill tone={row.role === "payer" ? "sky" : "pulse"}>{row.role === "payer" ? "You pay" : "You receive"}</Pill>
                    <span className={expired ? "text-xs text-amber-200" : "text-xs text-mist-400"}>
                      <Hourglass className="mr-1 inline size-3" aria-hidden />
                      {timeLeft(row.deadline, now)}
                    </span>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {row.role === "payer" ? (
                    <Button size="sm" onClick={() => void act(row, "release")} loading={busy("release")} disabled={tx.busy}>
                      <ShieldCheck className="size-4" aria-hidden />
                      {row.firstRelease ? "Release (+1 Soulbound Trust Score)" : "Release"}
                    </Button>
                  ) : (
                    <Button variant="danger" size="sm" onClick={() => void act(row, "cancel")} loading={busy("cancel")} disabled={tx.busy}>
                      <X className="size-4" aria-hidden /> Cancel (Payee)
                    </Button>
                  )}
                  {expired ? (
                    <Button variant="secondary" size="sm" onClick={() => void act(row, "refund")} loading={busy("refund")} disabled={tx.busy}>
                      <Undo2 className="size-4" aria-hidden /> Refund Expired
                    </Button>
                  ) : null}
                  <Button variant="ghost" size="sm" onClick={() => void copyCli(row, row.role === "payer" ? "release" : "cancel")}>
                    Copy CLI
                  </Button>
                </div>
                {tx.busy && busyId?.startsWith(`${row.id}:`) ? <p className="mt-2 text-xs text-mist-400">{txPhaseLabel(tx.state)}</p> : null}
              </li>
            );
          })}
        </ul>
      )}
      <ReceiptModal receipt={receipt} onClose={() => setReceipt(null)} />
    </Card>
  );
}
