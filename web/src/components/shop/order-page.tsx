"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useApp } from "@/components/app-context";
import { Message } from "@/components/pages/shell-pages";
import { useToast } from "@/components/toast";
import { Button, Card, CopyButton, cx, Field, inputClass } from "@/components/ui";
import { formatDateTime, shortAddress, shortHash } from "@/lib/format";
import { useNow } from "@/lib/hooks";
import { usePathSegment } from "@/lib/session-client";
import { ApiError, apiJson, guestKeyFor, useOrder } from "@/lib/shop-client";
import { isClosed, type OrderStatus, type OrderView } from "@/lib/shop-shared";
import { UPI_REF_RE } from "@/lib/upi";
import { fiatText, inrText, StatusPill, UpiPayBlock } from "./common";

const STEPS: { key: OrderStatus[]; label: string }[] = [
  { key: ["OPEN"], label: "Order placed" },
  { key: ["ACCEPTED", "ESCROW_LOCKED"], label: "Sponsor locks the escrow" },
  { key: ["PAYMENT_REPORTED"], label: "You pay the sponsor by UPI" },
  { key: ["COMPLETED"], label: "Seller paid on-chain" },
];

function Timeline({ status }: { status: OrderStatus }) {
  const order: OrderStatus[] = ["OPEN", "ACCEPTED", "ESCROW_LOCKED", "PAYMENT_REPORTED", "COMPLETED"];
  const at = order.indexOf(status);
  return (
    <ol className="grid gap-2 sm:grid-cols-4">
      {STEPS.map((s, i) => {
        const reached = at >= 0 && at >= order.indexOf(s.key[0]);
        return (
          <li key={s.label} className={cx("flex items-center gap-2 rounded-xl border px-3 py-2 text-[13px]", reached ? "border-pulse-400/40 text-mist-50" : "border-white/[0.08] text-mist-500")}>
            <span className={cx("grid size-5 shrink-0 place-items-center rounded-full text-[11px]", reached ? "bg-pulse-400 text-ink-950" : "border border-white/[0.15]")}>
              {reached ? <Check className="size-3" aria-hidden /> : i + 1}
            </span>
            {s.label}
          </li>
        );
      })}
    </ol>
  );
}

function BuyerActions({ o, keyValue }: { o: OrderView; keyValue: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const now = useNow(1000);
  const [ref, setRef] = useState("");
  const refresh = (r: { order: OrderView }) => qc.setQueryData(["order", o.id, keyValue], r.order);
  const cancel = useMutation({
    mutationFn: () => apiJson<{ order: OrderView }>(`/api/orders/${o.id}/cancel`, { body: {}, key: keyValue }),
    onSuccess: refresh,
    onError: (e) => toast({ kind: "error", title: "Couldn't cancel", body: (e as Error).message }),
  });
  const paid = useMutation({
    mutationFn: () => apiJson<{ order: OrderView }>(`/api/orders/${o.id}/mark-paid`, { body: { upiRef: ref }, key: keyValue }),
    onSuccess: refresh,
    onError: (e) => toast({ kind: "error", title: "Couldn't send the reference", body: (e as Error).message }),
  });

  if (o.status === "OPEN" || o.status === "ACCEPTED") {
    const left = Math.max(0, Math.round((o.expiresAt - now * 1000) / 60_000));
    return (
      <div className="space-y-3">
        <p className="flex items-center gap-2 text-sm text-mist-300">
          <Loader2 className="size-4 animate-spin text-pulse-300" aria-hidden />
          {o.status === "OPEN" ? `Waiting for a verified sponsor to accept (expires in ${left} min).` : `${o.sponsorHandle ? `${o.sponsorHandle}.ai` : "A sponsor"} is locking the escrow for the seller.`}
        </p>
        <p className="text-sm text-mist-400">Don&apos;t pay anyone yet. You&apos;ll see who to pay, and how much, as soon as the escrow is locked on-chain.</p>
        <Button variant="danger" size="sm" loading={cancel.isPending} onClick={() => cancel.mutate()}>
          Cancel order
        </Button>
      </div>
    );
  }
  if ((o.status === "ESCROW_LOCKED" || o.status === "PAYMENT_REPORTED") && o.sponsorUpi) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-mist-300">
          The sponsor locked the money for the seller in escrow #{o.escrowId}. Now pay the sponsor{" "}
          <span className="font-semibold text-mist-50">{inrText(o.amountInrPaise)}</span> by UPI:
        </p>
        <UpiPayBlock vpa={o.sponsorUpi.vpa} name={o.sponsorUpi.name} paise={o.amountInrPaise} note={`Order ${o.id}`} />
        {o.status === "PAYMENT_REPORTED" ? (
          <p className="rounded-xl border border-ember-400/30 bg-ember-400/[0.08] p-3 text-sm text-ember-100">
            You sent reference <span className="font-mono">{o.upiRef}</span>. The sponsor checks their bank and releases the escrow to the seller. This page updates by
            itself.
          </p>
        ) : (
          <div className="space-y-3">
            <Field label="UPI reference (UTR)" htmlFor="utr" hint="After paying, copy the 12-digit reference from your UPI app's payment details.">
              <input id="utr" className={inputClass} inputMode="text" value={ref} onChange={(e) => setRef(e.target.value.trim())} placeholder="e.g. 412345678901" />
            </Field>
            <Button size="lg" className="w-full" disabled={!UPI_REF_RE.test(ref)} loading={paid.isPending} onClick={() => paid.mutate()}>
              I&apos;ve paid {inrText(o.amountInrPaise)}
            </Button>
          </div>
        )}
      </div>
    );
  }
  return null;
}

/** /order/<id>: a Guest Checkout order. The guest (with the #k= key) sees what to do next; others see the status. */
export function OrderPage() {
  const { cfg } = useApp();
  const id = usePathSegment(1)?.toUpperCase() ?? null;
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => {
    if (id) setKey(guestKeyFor(id));
  }, [id]);
  const order = useOrder(id, key);

  if (!id || order.isPending) {
    return (
      <Card className="mx-auto flex max-w-2xl items-center gap-3 text-sm text-mist-300">
        <Loader2 className="size-4 animate-spin text-pulse-300" aria-hidden /> Loading order…
      </Card>
    );
  }
  if (order.isError) {
    return order.error instanceof ApiError && order.error.status === 404 ? (
      <Message title="Order not found" body="Check the order link. Order numbers look like GABC2345." />
    ) : (
      <Message title="Couldn't load this order" body="Please try again in a moment." />
    );
  }
  const o = order.data;
  const seller = o.sellerHandle ? `${o.sellerHandle}.ai` : shortAddress(o.seller);
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[13px] font-medium text-mist-400">Guest order {o.access === "buyer" ? "(yours)" : ""}</p>
            <h1 className="font-mono text-xl font-semibold text-mist-50">{o.id}</h1>
          </div>
          <StatusPill status={o.status} />
        </div>
        <div className="rounded-2xl border border-white/[0.08] bg-ink-950 p-4">
          <p className="tabular text-2xl font-semibold text-mist-50">
            {fiatText(o.fiat, o.amountMinor)}
            {o.fiat !== "INR" ? <span className="ml-2 text-base text-mist-400">({inrText(o.amountInrPaise)} by UPI)</span> : null}
          </p>
          <p className="mt-1 text-sm text-mist-300">
            To {seller}
            {o.note ? ` · ${o.note}` : ""}
          </p>
          <p className="mt-1 text-xs text-mist-500">Placed {formatDateTime(o.createdAt / 1000)}</p>
        </div>
        {!isClosed(o.status) || o.status === "COMPLETED" ? <Timeline status={o.status} /> : null}
        {o.access === "buyer" && key ? <BuyerActions o={o} keyValue={key} /> : null}
        {o.access === "sponsor" ? (
          <p className="text-sm text-mist-300">
            You sponsor this order. Lock, check and release it on the{" "}
            <Link href="/sponsor" className="font-medium text-pulse-300 underline-offset-2 hover:underline">
              Sponsor Desk
            </Link>
            .
          </p>
        ) : null}
        {o.access === "buyer" ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-mist-500">
            Keep this page: its link is your private key to the order.
            <CopyButton text={typeof window !== "undefined" ? window.location.href : ""} label="Copy my order link" />
          </div>
        ) : null}
        {o.status === "COMPLETED" ? (
          <p className="rounded-xl border border-pulse-400/30 bg-pulse-400/[0.08] p-3 text-sm text-pulse-100">
            Done. {seller} was paid on-chain{o.releaseTx ? " in transaction " : "."}
            {o.releaseTx && cfg.explorerTxBase ? (
              <a className="font-mono underline underline-offset-2" href={`${cfg.explorerTxBase}${o.releaseTx}`} target="_blank" rel="noopener noreferrer">
                {shortHash(o.releaseTx)}
              </a>
            ) : null}
          </p>
        ) : null}
        {o.status === "EXPIRED" ? <p className="text-sm text-mist-400">No sponsor accepted this order in time, so nothing happened and nobody paid. You can start a new one from the payment link.</p> : null}
        {o.status === "REFUNDED" || o.status === "CANCELLED" ? (
          <p className="text-sm text-mist-400">This order is closed. If you paid a sponsor by UPI and the seller wasn&apos;t paid, contact the sponsor with your UPI reference.</p>
        ) : null}
      </Card>
      {o.escrowId ? (
        <p className="text-center text-xs text-mist-500">
          On-chain:{" "}
          <Link href={`/escrow/${o.escrowId}`} className="underline underline-offset-2">
            escrow #{o.escrowId}
          </Link>{" "}
          on BNB Smart Chain.
        </p>
      ) : null}
    </div>
  );
}
