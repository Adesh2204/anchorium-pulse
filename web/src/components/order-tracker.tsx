"use client";

import {
  BadgeCheck,
  CircleCheckBig,
  Download,
  ExternalLink,
  Globe,
  HeartHandshake,
  LoaderCircle,
  LockOpen,
  ReceiptText,
  ShieldCheck,
  TriangleExclamationPoint,
  Undo2,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { displayHost } from "@/lib/connect-sites";
import { formatDateTimeUtc, shortAddress, shortHash, timeLeft } from "@/lib/format";
import { ApiError, apiJson, buyerKeyFor, downloadText, saveBuyerOrder, useChainNow, useOrder } from "@/lib/orders-client";
import { BUYER_REF_MAX, STATUS_META, type OrderView } from "@/lib/orders-shared";
import { useApp } from "./app-context";
import { NonCustodialNotice } from "./checkout-view";
import { FeeBreakdownList } from "./fee-breakdown";
import { useToast } from "./toast";
import { Button, Card, CopyButton, Field, Pill, Skeleton, cx, inputClass } from "./ui";

// Build-time flag, declared in this module so the minifier drops local-only code (and its strings) from mainnet.
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

const STEPS = ["Order placed", "Escrow locked", "Payment reported", "Settled on-chain"] as const;

function stepIndex(o: OrderView): number {
  if (o.status === "COMPLETED") return 4;
  if (o.status === "PAYMENT_REPORTED") return 2;
  if (o.status === "ESCROW_LOCKED") return 1;
  if (o.status === "OPEN") return 0;
  return o.paymentReported ? 2 : 1; // refunded / cancelled after locking
}

function Stepper({ o }: { o: OrderView }) {
  const reached = stepIndex(o);
  const closed = o.status === "REFUNDED" || o.status === "CANCELLED";
  return (
    <ol className="grid grid-cols-4 gap-1.5" aria-label="Order progress">
      {STEPS.map((label, i) => {
        const done = i < reached || (i === 0 && reached === 0);
        const current = !closed && i === reached;
        return (
          <li key={label} className="min-w-0">
            <span
              className={cx(
                "block h-1.5 rounded-full",
                done ? "bg-pulse-400" : current ? "animate-pulse bg-pulse-400/50" : closed && i === reached ? "bg-rose-400/60" : "bg-white/[0.08]",
              )}
              aria-hidden
            />
            <span className={cx("mt-1.5 block text-[11px] font-medium leading-tight", done || current ? "text-mist-100" : "text-mist-500")}>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

function TxLink({ hash }: { hash: string }) {
  const { cfg } = useApp();
  return (
    <span className="inline-flex items-center gap-1">
      {cfg.explorerTxBase ? (
        <a className="font-mono underline underline-offset-2" href={`${cfg.explorerTxBase}${hash}`} target="_blank" rel="noopener noreferrer">
          {shortHash(hash)}
        </a>
      ) : (
        <span className="font-mono">{shortHash(hash)}</span>
      )}
      <CopyButton text={hash} label="Copy transaction hash" iconOnly variant="ghost" className="h-7! w-7!" />
    </span>
  );
}

function sponsorName(o: OrderView): string {
  return o.sponsor?.handle ?? (o.sponsor ? shortAddress(o.sponsor.address) : "your sponsor");
}

/** What the buyer sends the sponsor: item + the sponsor's convenience fee (orders made before fees: the item price). */
const buyerTotal = (o: OrderView) => o.fees?.totalBuyerPayableFormatted ?? o.fiatAmountFormatted;

function SiteLink({ o }: { o: OrderView }) {
  if (!o.site) return null;
  return (
    <p className="flex min-w-0 items-center gap-1.5 text-xs text-mist-400">
      <Globe className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
      <span className="shrink-0">Connected website</span>
      <a href={o.site.url} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate font-medium text-mist-200 underline-offset-2 hover:underline">
        {o.site.name} · {displayHost(o.site.host)} ↗
      </a>
    </p>
  );
}

function EscrowVerified({ o, now }: { o: OrderView; now: number }) {
  if (!o.escrow || !o.sponsor) return null;
  const live = o.status === "ESCROW_LOCKED" || o.status === "PAYMENT_REPORTED";
  return (
    <div className="rounded-xl border border-pulse-400/30 bg-pulse-400/[0.08] p-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-pulse-200">
        <ShieldCheck className="size-5" aria-hidden /> On-Chain Escrow Verified
      </p>
      <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs text-mist-400">Escrow</dt>
          <dd className="tabular font-semibold text-mist-50">#{o.escrow.id}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-mist-400">Sponsor</dt>
          <dd className="flex flex-wrap items-center gap-1.5 font-semibold text-mist-50">
            <span className="truncate">{sponsorName(o)}</span>
            <BadgeCheck className="size-4 shrink-0 text-bronze-300" aria-label="Verified Agent ID" />
          </dd>
        </div>
        <div>
          <dt className="text-xs text-mist-400">Lock transaction</dt>
          <dd className="text-xs text-mist-200">
            <TxLink hash={o.escrow.txHash} />
          </dd>
        </div>
      </dl>
      <p className="mt-3 text-xs leading-relaxed text-pulse-100/80">
        {o.status === "COMPLETED"
          ? `${o.tokenAmountFormatted} was released to ${o.merchant.handle} on-chain.`
          : o.status === "REFUNDED"
            ? `${o.tokenAmountFormatted} went back to the sponsor after the deadline.`
            : o.status === "CANCELLED"
              ? `${o.merchant.handle} cancelled; ${o.tokenAmountFormatted} went back to the sponsor.`
              : `${o.tokenAmountFormatted} is locked in AgentPayHub for ${o.merchant.handle}.`}{" "}
        {live ? `Escrow ${timeLeft(o.escrow.deadline, now)}.` : null}
        {o.sponsor.fulfillments !== null ? ` ${sponsorName(o)} has ${o.sponsor.fulfillments} verified sponsored fulfillment${o.sponsor.fulfillments === 1 ? "" : "s"}.` : null}
      </p>
    </div>
  );
}

function PaySponsor({ o, buyerKey, onDone }: { o: OrderView; buyerKey: string; onDone: () => void }) {
  const toast = useToast();
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);

  async function markPaid() {
    setBusy(true);
    try {
      await apiJson(`/api/orders/${o.id}/mark-paid`, {
        method: "POST",
        headers: { "x-buyer-key": buyerKey },
        body: JSON.stringify({ buyerRef: ref.trim() || undefined }),
      });
      toast({ kind: "success", title: "Sponsor notified", body: `${sponsorName(o)} will release the escrow once your payment arrives.` });
      onDone();
    } catch (error) {
      toast({ kind: "error", title: "Couldn't notify your sponsor", body: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-mist-50">
          Pay {sponsorName(o)} {buyerTotal(o)} privately
        </h2>
        {o.fees ? (
          <p className="tabular mt-1 text-xs text-mist-400">
            {o.fiatAmountFormatted} item + {o.fees.sponsorFeeFormatted} sponsor convenience fee · Anchorium Pulse fee {o.fees.protocolFeeFormatted}
          </p>
        ) : null}
      </div>
      <div className="rounded-xl border border-white/[0.08] bg-ink-950 p-4">
        <p className="text-[13px] font-medium text-mist-400">Sponsor&apos;s payout note</p>
        <p className="mt-1.5 break-words text-sm leading-relaxed text-mist-50">
          {o.payoutNote || "Your sponsor didn't add payout details. Use the private bank or off-chain transfer method you agreed on."}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-ink-950 px-4 py-3">
        <div>
          <p className="text-xs text-mist-400">Payment reference</p>
          <p className="font-mono text-lg font-semibold tracking-wide text-mist-50">{o.id}</p>
        </div>
        <CopyButton text={o.id} label="Copy reference" />
      </div>
      <p className="rounded-xl border border-ember-300/30 bg-ember-300/[0.08] p-3 text-sm leading-relaxed text-ember-100">
        Anchorium Pulse never holds fiat funds. Your sponsor has locked crypto in an immutable smart-contract escrow; settle directly with your
        sponsor off-chain.
      </p>
      <Field label="Your transfer reference (optional)" htmlFor="buyer-ref" hint="Helps your sponsor match the transfer. Never share passwords or one-time codes.">
        <input
          id="buyer-ref"
          className={inputClass}
          placeholder="Payment reference"
          value={ref}
          maxLength={BUYER_REF_MAX}
          onChange={(e) => setRef(e.target.value)}
          autoComplete="off"
        />
      </Field>
      <Button size="lg" className="h-auto! min-h-13 w-full py-3 leading-snug" loading={busy} onClick={() => void markPaid()}>
        I&apos;ve Sent {buyerTotal(o)} — Notify Sponsor
      </Button>
    </Card>
  );
}

function Settled({ o }: { o: OrderView }) {
  const unlock = o.unlockCode;
  const trust = o.release?.trustIncremented;
  return (
    <Card className="space-y-4 border-pulse-400/30!">
      <div className="flex items-center gap-3">
        <CircleCheckBig className="size-9 shrink-0 text-pulse-300" aria-hidden />
        <div>
          <h2 className="text-xl font-semibold text-mist-50">Settled On-Chain ✅</h2>
          <p className="text-sm text-mist-400">
            Escrow #{o.escrow?.id} released to {o.merchant.handle}
            {o.completedAt ? ` · ${formatDateTimeUtc(Math.floor(o.completedAt / 1000))} UTC` : ""}
          </p>
        </div>
      </div>
      {o.access === "buyer" ? (
        unlock ? (
          <div className="rounded-xl border border-pulse-400/30 bg-ink-950 p-4">
            <p className="flex items-center gap-1.5 text-[13px] font-medium text-pulse-300">
              <LockOpen className="size-3.5" aria-hidden /> Unlocked · {o.item.deliverable}
            </p>
            <p className="mt-2 break-all font-mono text-lg font-semibold tracking-wider text-mist-50">{unlock}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <CopyButton text={unlock} label="Copy key" />
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  downloadText(
                    `${o.id}-${o.item.id}.txt`,
                    [
                      `Anchorium Pulse · ${o.item.name}`,
                      `${o.item.deliverable}: ${unlock}`,
                      "",
                      `Order ${o.id} · ${buyerTotal(o)} paid to your sponsor · ${o.tokenAmountFormatted} to ${o.merchant.handle}`,
                      ...(o.site ? [`Connected website: ${o.site.name} (${o.site.url})`] : []),
                      `Escrow #${o.escrow?.id ?? "?"} released on-chain${o.release?.txHash ? ` in ${o.release.txHash}` : ""}`,
                    ].join("\n"),
                  )
                }
              >
                <Download className="size-4" aria-hidden /> Download (.txt)
              </Button>
            </div>
          </div>
        ) : null
      ) : (
        <p className="text-sm text-mist-400">The unlock code is shown only on the device that placed this order.</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-white/[0.08] bg-ink-950 p-4">
          <p className="text-xs text-mist-400">{o.merchant.handle} received</p>
          <p className="tabular mt-1 text-2xl font-semibold text-mist-50">{o.tokenAmountFormatted}</p>
          <p className="text-xs text-mist-400">{o.usdValueFormatted} · merchant</p>
          <p className={cx("mt-2 text-sm font-semibold", trust ? "text-pulse-200" : "text-mist-300")}>
            {trust === true
              ? "+1 Soulbound Trust Score"
              : trust === false
                ? "Trust unchanged (this sponsor was already counted)"
                : "Trust score updated on-chain"}
            {o.release?.merchantTrustScore !== null && o.release?.merchantTrustScore !== undefined ? ` · now ${o.release.merchantTrustScore}` : ""}
          </p>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-ink-950 p-4">
          <p className="text-xs text-mist-400">{sponsorName(o)} earned</p>
          <p className="mt-1 text-base font-semibold text-mist-50">+1 Verified Sponsored Fulfillment</p>
          <p className="mt-2 text-xs leading-relaxed text-mist-400">
            {o.sponsor?.fulfillments !== null && o.sponsor?.fulfillments !== undefined ? `${o.sponsor.fulfillments} in total, ` : ""}
            counted live from on-chain ORDER escrows.
          </p>
        </div>
      </div>
      {o.release?.txHash ? (
        <Link
          href={`/receipt?tx=${o.release.txHash}`}
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/[0.12] text-sm font-medium text-mist-50 transition-colors hover:border-white/20 hover:bg-white/[0.04]"
        >
          <ReceiptText className="size-4" aria-hidden /> View receipt card
        </Link>
      ) : null}
    </Card>
  );
}

function Closed({ o }: { o: OrderView }) {
  const refunded = o.status === "REFUNDED";
  return (
    <Card className="space-y-2 border-rose-400/30!">
      <p className="flex items-center gap-2 text-base font-semibold text-rose-100">
        <Undo2 className="size-5" aria-hidden /> {refunded ? "Escrow refunded to the sponsor" : "Merchant cancelled this order"}
      </p>
      <p className="text-sm leading-relaxed text-mist-300">
        {refunded
          ? "The escrow deadline passed without a release, so the contract returned the crypto to the sponsor."
          : `${o.merchant.handle} cancelled the escrow, so the contract returned the crypto to the sponsor.`}{" "}
        If you already sent money, settle it directly with {sponsorName(o)} using reference {o.id}.
      </p>
      {o.closeTxHash ? (
        <p className="text-xs text-mist-400">
          Transaction <TxLink hash={o.closeTxHash} />
        </p>
      ) : null}
    </Card>
  );
}

/** /order/[id]: live status for the guest (3 s polling, every state re-checked on-chain by the server). */
export function OrderTracker({ id }: { id: string }) {
  const { cfg } = useApp();
  const now = useChainNow();
  const [buyerKey, setBuyerKey] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [privateLink, setPrivateLink] = useState<string | null>(null);

  useEffect(() => {
    const fromHash = /(?:^#|&)k=([^&]+)/.exec(window.location.hash)?.[1];
    let key = fromHash ? decodeURIComponent(fromHash) : buyerKeyFor(id, cfg.chainId);
    if (fromHash && key) {
      saveBuyerOrder({ id, key, chainId: cfg.chainId, createdAt: Date.now() });
      // Keep the key out of the address bar once it is safely stored on this device.
      if (buyerKeyFor(id, cfg.chainId) === key) window.history.replaceState(null, "", window.location.pathname);
    }
    key = key ?? null;
    setBuyerKey(key);
    setPrivateLink(key ? `${window.location.origin}/order/${id}#k=${encodeURIComponent(key)}` : null);
    setReady(true);
  }, [id, cfg.chainId]);

  const q = useOrder(id, buyerKey, ready);
  const o = q.data;

  if (!ready || (q.isPending && !o)) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <Skeleton className="h-40 w-full rounded-2xl" />
        <Skeleton className="h-56 w-full rounded-2xl" />
      </div>
    );
  }
  if (!o) {
    const notFound = q.error instanceof ApiError && q.error.status === 404;
    return (
      <Card className="mx-auto max-w-xl text-center">
        <h1 className="text-lg font-semibold text-mist-50">{notFound ? "Order not found" : "Order unavailable"}</h1>
        <p className="mt-1 text-sm text-mist-400">{q.error instanceof Error ? q.error.message : "Please try again."}</p>
        <Link
          href="/checkout"
          className="mt-5 inline-flex h-11 items-center justify-center rounded-xl border border-white/[0.12] px-4 text-sm font-medium text-mist-50 transition-colors hover:border-white/20 hover:bg-white/[0.04]"
        >
          Back to the Demo Shop
        </Link>
      </Card>
    );
  }

  const meta = STATUS_META[o.status];
  const isBuyer = o.access === "buyer" && !!buyerKey;
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-mist-400">Guest Checkout order</p>
            <h1 className="font-mono text-2xl font-semibold tracking-tight text-mist-50">{o.id}</h1>
          </div>
          <Pill tone={o.expired ? "rose" : meta.tone}>
            {o.status === "OPEN" && !o.expired ? <LoaderCircle className="size-3 animate-spin" aria-hidden /> : null}
            {o.expired ? "Expired" : meta.label}
          </Pill>
        </div>
        <div className="space-y-1.5 rounded-xl border border-white/[0.08] bg-ink-950 p-4">
          <SiteLink o={o} />
          <p className="text-sm font-semibold text-mist-50">{o.item.name}</p>
          <p className="text-xs text-mist-400" data-testid="order-summary">
            <b className="tabular font-semibold text-mist-100">{buyerTotal(o)}</b> to your sponsor
            {o.fees ? (
              <>
                {" "}
                (<span className="tabular">{o.fiatAmountFormatted} + {o.fees.sponsorFeeFormatted}</span> convenience fee)
              </>
            ) : null}{" "}
            · <span className="tabular">{o.tokenAmountFormatted}</span> on-chain to {o.merchant.handle}
            {o.site ? " (settlement relay)" : ""}
            {o.buyerName ? ` · for ${o.buyerName}` : ""}
          </p>
        </div>
        <Stepper o={o} />
        {!o.chainChecked ? (
          <p className="flex items-center gap-1.5 text-xs text-ember-200">
            <TriangleExclamationPoint className="size-3.5" aria-hidden /> Couldn&apos;t reach the chain just now; showing the last verified state.
          </p>
        ) : null}
      </Card>

      {o.status === "OPEN" ? (
        o.expired ? (
          <Card className="space-y-3 text-center">
            <p className="text-base font-semibold text-mist-50">This order expired before a sponsor picked it up.</p>
            <p className="text-sm text-mist-400">Nothing was locked and no money moved. You can place a new order any time.</p>
            <Link href="/checkout" className="inline-flex h-11 items-center justify-center rounded-xl bg-pulse-400 px-5 text-sm font-medium text-ink-950 transition-colors hover:bg-pulse-300">
              Start a new order
            </Link>
          </Card>
        ) : (
          <Card className="space-y-3">
            <p className="flex items-center gap-2 text-base font-semibold text-mist-50">
              <HeartHandshake className="size-5 text-bronze-300" aria-hidden /> Waiting for a verified peer sponsor
            </p>
            <p className="text-sm leading-relaxed text-mist-400">
              Sponsors with a verified Agent ID see this order on the Sponsor Desk. As soon as one locks {o.tokenAmountFormatted} in escrow for{" "}
              {o.merchant.handle}, this page turns green and shows how to pay them. Don&apos;t send any money before that.
            </p>
            {(!IS_MAINNET_BUILD && cfg.mode === "local") ? (
              <p className="rounded-xl border border-ember-300/30 bg-ember-300/[0.08] p-3 text-xs leading-relaxed text-ember-100">
                Local demo: use <b>Switch Local Anvil Role</b> → Sponsor in the top bar, then accept {o.id} on the Sponsor Desk.
              </p>
            ) : null}
          </Card>
        )
      ) : null}

      {o.escrow ? <EscrowVerified o={o} now={now} /> : null}

      {o.status === "ESCROW_LOCKED" && isBuyer ? <PaySponsor o={o} buyerKey={buyerKey} onDone={() => void q.refetch()} /> : null}

      {o.status === "PAYMENT_REPORTED" ? (
        <Card className="space-y-2">
          <p className="flex items-center gap-2 text-base font-semibold text-ember-100">
            <LoaderCircle className="size-5 animate-spin text-ember-300" aria-hidden /> Payment reported
            {o.buyerRef ? <span className="font-mono text-sm text-ember-200">(Ref: {o.buyerRef})</span> : null}
          </p>
          <p className="text-sm leading-relaxed text-mist-400">
            Waiting for {sponsorName(o)} to confirm your {buyerTotal(o)} arrived and release the escrow on-chain. Your item unlocks here
            automatically.
          </p>
        </Card>
      ) : null}

      {o.status === "COMPLETED" ? <Settled o={o} /> : null}
      {o.status === "REFUNDED" || o.status === "CANCELLED" ? <Closed o={o} /> : null}

      {o.fees ? (
        <Card className="space-y-3">
          <h2 className="text-sm font-semibold text-mist-50">Settlement breakdown</h2>
          <FeeBreakdownList
            fees={o.fees}
            itemFormatted={o.fiatAmountFormatted}
            itemCaption={`${o.fiatAmountFormatted} ≈ ${o.tokenAmountFormatted} on-chain for ${o.merchant.handle} · ${o.usdValueFormatted}`}
            totalLabel={o.status === "OPEN" ? "Total you'll pay your sponsor" : "Total you pay your sponsor"}
          />
        </Card>
      ) : null}

      {isBuyer ? (
        privateLink ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-ink-900 px-4 py-3 text-xs text-mist-400">
            <span>This order is tied to this browser. Open it elsewhere with your private link.</span>
            <CopyButton text={privateLink} label="Copy private link" />
          </div>
        ) : null
      ) : (
        <p className="rounded-xl border border-white/[0.08] bg-ink-900 px-4 py-3 text-xs leading-relaxed text-mist-400">
          You&apos;re viewing the public status of {o.id}. Payment details and the unlock code appear only on the device that placed the order.
        </p>
      )}

      {o.status !== "COMPLETED" ? <NonCustodialNotice /> : null}

      {o.escrow && cfg.explorerTxBase ? (
        <a
          href={`${cfg.explorerTxBase}${o.escrow.txHash}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs text-mist-500 hover:text-mist-200"
        >
          <ExternalLink className="size-3.5" aria-hidden /> View the escrow on the block explorer
        </a>
      ) : null}
    </div>
  );
}
