"use client";

import { useQuery } from "@tanstack/react-query";
import { CircleCheck, CircleX, Clock, ExternalLink, Lock, Undo2 } from "lucide-react";
import { zeroAddress, type Address } from "viem";
import { agentPayHubAbi } from "@/lib/abi";
import { coinAmountText, coinForAddress } from "@/lib/coins";
import { formatFiatMinor, hexToFiat } from "@/lib/fiat";
import { formatDateTime, sameAddress, shortAddress, timeLeft } from "@/lib/format";
import { ESCROW_STATUS, hubCalldata } from "@/lib/hub-calls";
import { useMe, useNow, usePublicLabel, useTxRunner, txPhaseLabel } from "@/lib/hooks";
import { useApp } from "./app-context";
import { ActionGate } from "./form-parts";
import { Button, Card, CopyButton, Pill, Skeleton } from "./ui";

type Row = { name: string; at: number; txHash: string; url: string | null };

const STEP_LABEL: Record<string, { label: string; icon: typeof Lock }> = {
  EscrowCreated: { label: "Money locked in escrow", icon: Lock },
  EscrowReleased: { label: "Released to the payee", icon: CircleCheck },
  EscrowCancelled: { label: "Cancelled by the payee, refunded to the payer", icon: CircleX },
  EscrowRefunded: { label: "Deadline passed, refunded to the payer", icon: Undo2 },
};

/** /escrow/[id]: status, a timeline from the indexer, and the one action each party can take now. */
export function EscrowView({ id }: { id: bigint }) {
  const { cfg, publicClient } = useApp();
  const me = useMe();
  const now = useNow(30_000);
  const tx = useTxRunner();
  const escrow = useQuery({
    queryKey: ["hub", "escrow", cfg.hub, id.toString()],
    enabled: !!cfg.hub,
    queryFn: () => publicClient.readContract({ address: cfg.hub as Address, abi: agentPayHubAbi, functionName: "getEscrow", args: [id] }),
    refetchInterval: 15_000,
  });
  const timeline = useQuery({
    queryKey: ["activity", "escrow", id.toString(), escrow.data?.status],
    enabled: !!cfg.hub,
    queryFn: async () => ((await (await fetch(`/api/activity?escrow=${id}`)).json()) as { events?: Row[] }).events ?? [],
    refetchInterval: 20_000,
  });
  const e = escrow.data;
  const payerName = usePublicLabel(e?.payer);
  const payeeName = usePublicLabel(e?.payee);

  if (escrow.isLoading) return <Skeleton className="mx-auto h-72 max-w-xl" />;
  if (!e || e.payer === zeroAddress) {
    return (
      <Card className="mx-auto max-w-xl text-sm text-mist-300">
        {escrow.isError ? "Can't read this escrow right now. Please try again in a moment." : `Escrow #${id.toString()} doesn't exist.`}
      </Card>
    );
  }

  const status = ESCROW_STATUS[e.status] ?? "None";
  const coin = coinForAddress(cfg.tokens, e.token);
  const fiat = hexToFiat(e.fiatCurrency);
  const deadline = Number(e.deadline);
  const expired = now >= deadline;
  const isPayer = sameAddress(me.address, e.payer);
  const isPayee = sameAddress(me.address, e.payee);
  const open = status === "Open";
  const name = (label: string | null | undefined, a: Address) => (label ? label : shortAddress(a));
  const link = typeof window !== "undefined" ? window.location.href : "";

  const act = (label: string, data: `0x${string}`) => void tx.run([{ label, to: cfg.hub as Address, data, value: 0n }], null);

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Card>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[13px] text-mist-400">Escrow #{id.toString()}</p>
            <p className="tabular mt-1 text-2xl font-medium text-mist-50">{fiat ? formatFiatMinor(e.fiatAmountMinor, fiat) : coinAmountText(e.amount, coin)}</p>
            <p className="tabular mt-0.5 text-sm text-mist-400">{coinAmountText(e.amount, coin)}</p>
          </div>
          <Pill tone={open ? "amber" : status === "Released" ? "pulse" : "neutral"}>{open ? (expired ? "Open · deadline passed" : "Open") : status}</Pill>
        </div>
        <dl className="mt-5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          <dt className="text-mist-400">From</dt>
          <dd className="text-right text-mist-100">{name(payerName.data, e.payer)}</dd>
          <dt className="text-mist-400">To</dt>
          <dd className="text-right text-mist-100">{name(payeeName.data, e.payee)}</dd>
          <dt className="text-mist-400">Deadline</dt>
          <dd className="text-right text-mist-100">
            {formatDateTime(deadline)}
            {open && !expired ? <span className="text-mist-400"> · {timeLeft(deadline, now)}</span> : null}
          </dd>
        </dl>

        {open ? (
          <div className="mt-5 space-y-2">
            <ActionGate>
              {isPayer ? (
                <Button size="lg" className="w-full" loading={tx.busy} onClick={() => act(`Release escrow #${id}`, hubCalldata.releaseEscrow(id))}>
                  {tx.busy ? txPhaseLabel(tx.state) : "Release to the payee"}
                </Button>
              ) : isPayee ? (
                <Button size="lg" variant="danger" className="w-full" loading={tx.busy} onClick={() => act(`Cancel escrow #${id}`, hubCalldata.cancelEscrowByPayee(id))}>
                  {tx.busy ? txPhaseLabel(tx.state) : "Cancel and refund the payer"}
                </Button>
              ) : expired ? (
                <Button size="lg" variant="secondary" className="w-full" loading={tx.busy} onClick={() => act(`Refund escrow #${id}`, hubCalldata.refundExpiredEscrow(id))}>
                  {tx.busy ? txPhaseLabel(tx.state) : "Refund the payer (deadline passed)"}
                </Button>
              ) : (
                <p className="text-sm text-mist-400">Only the payer can release and only the payee can cancel. After the deadline, anyone with an Agent ID can refund the payer.</p>
              )}
            </ActionGate>
            {isPayer && expired ? (
              <Button variant="secondary" className="w-full" loading={tx.busy} onClick={() => act(`Refund escrow #${id}`, hubCalldata.refundExpiredEscrow(id))}>
                Take my money back (deadline passed)
              </Button>
            ) : null}
          </div>
        ) : null}
      </Card>

      <Card>
        <h2 className="text-[15px] font-semibold text-mist-50">Timeline</h2>
        <ol className="mt-4 space-y-3">
          {(timeline.data ?? [])
            .slice()
            .reverse()
            .map((r) => {
              const s = STEP_LABEL[r.name] ?? { label: r.name, icon: Clock };
              const Icon = s.icon;
              return (
                <li key={r.txHash + r.name} className="flex items-start gap-3 text-sm">
                  <Icon className="mt-0.5 size-4 shrink-0 text-pulse-300" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-mist-100">{s.label}</span>
                    <span className="block text-[13px] text-mist-500">{r.at ? formatDateTime(r.at) : "time pending"}</span>
                  </span>
                  {r.url ? (
                    <a href={r.url} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 text-[13px] text-mist-300 hover:text-mist-50">
                      View <ExternalLink className="size-3.5" aria-hidden />
                    </a>
                  ) : null}
                </li>
              );
            })}
          {open && !expired ? (
            <li className="flex items-start gap-3 text-sm text-mist-500">
              <Clock className="mt-0.5 size-4 shrink-0" aria-hidden /> Waiting for the payer to release, until {formatDateTime(deadline)}
            </li>
          ) : null}
          {!timeline.data?.length && !timeline.isLoading ? <li className="text-sm text-mist-500">The timeline appears a few seconds after each step lands on-chain.</li> : null}
        </ol>
      </Card>
      {link ? (
        <div className="flex justify-center">
          <span data-share>
            <CopyButton text={link} label="Copy escrow link" size="md" />
          </span>
        </div>
      ) : null}
    </div>
  );
}
