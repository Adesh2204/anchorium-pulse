"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HeartHandshake, Lock, ShieldCheck, Unlock } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { parseEventLogs, zeroAddress, type Address } from "viem";
import { useApp } from "@/components/app-context";
import { ActionGate } from "@/components/form-parts";
import { PaymentsOpeningSoon } from "@/components/pages/shell-pages";
import { useToast } from "@/components/toast";
import { Button, Card, Pill, Segmented, Skeleton } from "@/components/ui";
import { agentPayHubAbi } from "@/lib/abi";
import { COIN_META, coinAddress, type Coin } from "@/lib/coins";
import { describeTxError } from "@/lib/errors";
import { minorToDecimalString } from "@/lib/fiat";
import { sameAddress, shortAddress, timeLeft } from "@/lib/format";
import { chainDeadline, fetchQuote, readTokenAllowance, txPhaseLabel, useMe, useNow, useTxRunner } from "@/lib/hooks";
import { hubCalldata, valueFor, withApproval, type TxStep } from "@/lib/hub-calls";
import { useSession } from "@/lib/session-client";
import { apiJson } from "@/lib/shop-client";
import { orderMemo, SPONSOR_ESCROW_HOURS, SPONSOR_TERMS, SPONSOR_TERMS_VERSION, type OrderView } from "@/lib/shop-shared";
import { fiatText, inrText, StatusPill, WalletSignInCard } from "./common";

type SponsorMe = { optedIn: boolean; termsVersion: number; holder: boolean | null; upi: { vpa: string; name: string } | null; completed: number };
type Desk = { open: OrderView[]; mine: OrderView[] };

function Terms({ me }: { me: SponsorMe }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [agree, setAgree] = useState(false);
  const accept = useMutation({
    mutationFn: () => apiJson<SponsorMe>("/api/sponsor/terms", { body: { accept: true, version: SPONSOR_TERMS_VERSION } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["sponsor-me"] }),
    onError: (e) => toast({ kind: "error", title: "Couldn't turn on sponsoring", body: (e as Error).message }),
  });
  return (
    <Card className="space-y-4">
      <div className="flex items-start gap-3">
        <ShieldCheck className="mt-0.5 size-5 shrink-0 text-pulse-300" aria-hidden />
        <div>
          <h2 className="text-base font-semibold text-mist-50">Become a sponsor</h2>
          <p className="mt-1 text-sm text-mist-400">Help people without a wallet pay a seller. Read this first:</p>
        </div>
      </div>
      <ol className="list-decimal space-y-2 pl-5 text-sm text-mist-300">
        {SPONSOR_TERMS.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ol>
      {me.holder === false ? (
        <p className="rounded-xl border border-rose-400/30 bg-rose-500/[0.08] p-3 text-sm text-rose-100">Only verified Agent ID holders can sponsor. This wallet has no Agent ID.</p>
      ) : null}
      {!me.upi ? (
        <p className="rounded-xl border border-ember-400/30 bg-ember-400/[0.08] p-3 text-sm text-ember-100">
          Guests pay you by UPI, so add your UPI ID on your{" "}
          <Link href="/profile" className="font-semibold underline underline-offset-2">
            Profile
          </Link>{" "}
          first.
        </p>
      ) : (
        <p className="text-sm text-mist-400">
          Guests will pay you at <span className="font-mono text-mist-100">{me.upi.vpa}</span> ({me.upi.name}).
        </p>
      )}
      <label className="flex items-start gap-3 text-sm text-mist-200">
        <input type="checkbox" className="mt-1 size-4 accent-pulse-400" checked={agree} onChange={(e) => setAgree(e.target.checked)} />I have read these points and I
        sponsor at my own risk.
      </label>
      <Button size="lg" className="w-full" disabled={!agree || !me.upi || me.holder === false} loading={accept.isPending} onClick={() => accept.mutate()}>
        <HeartHandshake className="size-5" aria-hidden /> Turn on sponsoring
      </Button>
    </Card>
  );
}

function MyOrder({ o, onChange }: { o: OrderView; onChange: () => void }) {
  const { cfg, publicClient } = useApp();
  const me = useMe();
  const toast = useToast();
  const tx = useTxRunner();
  const now = useNow(5_000);
  const [coin, setCoin] = useState<Coin>("USDT");
  const [busy, setBusy] = useState(false);
  const amount = fiatText(o.fiat, o.amountMinor);
  const seller = o.sellerHandle ? `${o.sellerHandle}.ai` : shortAddress(o.seller);

  async function lock() {
    if (!cfg.hub || !me.address) return;
    setBusy(true);
    try {
      const q = await fetchQuote({ fiat: o.fiat, amount: minorToDecimalString(BigInt(o.amountMinor)), token: coin, action: "escrow" });
      const amountWei = BigInt(q.tokenAmountWei);
      const token = coinAddress(cfg.tokens, coin) as Address;
      const deadline = await chainDeadline(publicClient, SPONSOR_ESCROW_HOURS * 3600);
      const call: TxStep = {
        label: "Lock escrow",
        to: cfg.hub,
        data: hubCalldata.createEscrow({
          payee: o.seller as Address,
          token,
          amount: amountWei,
          deadline,
          fiatCurrency: q.fiatCurrencyHex,
          fiatAmountMinor: BigInt(q.fiatAmountMinor),
          memo: orderMemo(o.id),
        }),
        value: valueFor(coin, amountWei),
      };
      const allowance = coin !== "NATIVE" ? await readTokenAllowance(publicClient, cfg, token, me.address) : null;
      const steps = withApproval({ token: coin, tokenAddress: token === zeroAddress ? null : token, hub: cfg.hub, amount: amountWei, allowance, call });
      const result = await tx.run(steps, { action: `Sponsor order ${o.id}`, recipient: `${seller} (escrow)`, fiatTotal: amount, coin: q.tokenAmountFormatted });
      if (!result) return;
      const created = parseEventLogs({ abi: agentPayHubAbi, eventName: "EscrowCreated", logs: result.receipt.logs }).find((l) => sameAddress(l.args.payer, me.address));
      if (!created) throw new Error("The escrow was created, but its number wasn't found in the receipt. Refresh the desk.");
      await apiJson(`/api/orders/${o.id}/bind-escrow`, { body: { escrowId: created.args.id.toString(), txHash: result.hash } });
      toast({ kind: "success", title: `Escrow #${created.args.id} locked`, body: "The guest now sees your UPI ID. Release only after the money is in your bank." });
      onChange();
    } catch (error) {
      toast({ kind: "error", title: "Couldn't lock the escrow", body: describeTxError(error) });
    } finally {
      setBusy(false);
    }
  }

  async function release() {
    if (!cfg.hub || !o.escrowId) return;
    setBusy(true);
    try {
      const result = await tx.run([{ label: "Release escrow", to: cfg.hub, data: hubCalldata.releaseEscrow(BigInt(o.escrowId)), value: 0n }], {
        action: `Release escrow #${o.escrowId}`,
        recipient: seller,
        fiatTotal: amount,
      });
      if (!result) return;
      await apiJson(`/api/orders/${o.id}/confirm-release`, { body: { txHash: result.hash } });
      toast({ kind: "success", title: "Released", body: `${seller} is paid. Thanks for sponsoring.` });
      onChange();
    } catch (error) {
      toast({ kind: "error", title: "Couldn't release", body: describeTxError(error) });
    } finally {
      setBusy(false);
    }
  }

  async function refund() {
    if (!cfg.hub || !o.escrowId) return;
    setBusy(true);
    try {
      const result = await tx.run([{ label: "Refund escrow", to: cfg.hub, data: hubCalldata.refundExpiredEscrow(BigInt(o.escrowId)), value: 0n }], null);
      if (result) await apiJson(`/api/orders/${o.id}/sync`, { body: {} });
      onChange();
    } finally {
      setBusy(false);
    }
  }

  const unaccept = async () => {
    await apiJson(`/api/orders/${o.id}/unaccept`, { body: {} }).catch(() => null);
    onChange();
  };

  const expired = !!o.escrowDeadline && o.escrowDeadline <= now;
  return (
    <li className="space-y-3 border-t border-white/[0.06] py-4 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link href={`/order/${o.id}`} className="font-mono text-sm font-semibold text-mist-50 underline-offset-2 hover:underline">
          {o.id}
        </Link>
        <span className="tabular text-sm text-mist-200">
          {amount}
          {o.fiat !== "INR" ? ` · guest pays ${inrText(o.amountInrPaise)}` : ""}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm text-mist-400">to {seller}</span>
        <StatusPill status={o.status} />
      </div>
      {o.buyerName ? <p className="text-xs text-mist-500">Guest: {o.buyerName}</p> : null}
      {o.status === "ACCEPTED" ? (
        <div className="space-y-2">
          <p className="text-sm text-mist-300">
            Lock {amount} for {seller} (escrow for {SPONSOR_ESCROW_HOURS} h). Reserved for you until{" "}
            {o.acceptedUntil ? new Date(o.acceptedUntil).toLocaleTimeString() : "soon"}.
          </p>
          <Segmented label="Coin to lock" size="sm" value={coin} onChange={setCoin} options={(["USDT", "NATIVE"] as Coin[]).map((c) => ({ value: c, label: COIN_META[c].label }))} />
          <div className="flex flex-wrap gap-2">
            <ActionGate>
              <Button onClick={() => void lock()} loading={busy || tx.busy}>
                <Lock className="size-4" aria-hidden /> {tx.busy ? txPhaseLabel(tx.state) : coin === "NATIVE" ? "Lock escrow" : "Approve, then lock escrow"}
              </Button>
            </ActionGate>
            <Button variant="ghost" onClick={() => void unaccept()} disabled={busy}>
              Give it back
            </Button>
          </div>
        </div>
      ) : null}
      {o.status === "ESCROW_LOCKED" ? (
        <p className="text-sm text-mist-300">Escrow #{o.escrowId} is locked. Waiting for the guest to pay you {inrText(o.amountInrPaise)} by UPI.</p>
      ) : null}
      {o.status === "PAYMENT_REPORTED" ? (
        <div className="space-y-2 rounded-xl border border-ember-400/30 bg-ember-400/[0.06] p-3">
          <p className="text-sm text-mist-100">
            The guest says they paid {inrText(o.amountInrPaise)}, UPI reference <span className="font-mono font-semibold">{o.upiRef}</span>.
          </p>
          <p className="text-xs text-mist-400">Open your bank or UPI app and find this reference first. Release only if the money is there.</p>
          <ActionGate>
            <Button onClick={() => void release()} loading={busy || tx.busy}>
              <Unlock className="size-4" aria-hidden /> {tx.busy ? txPhaseLabel(tx.state) : `The money is in my bank: release to ${seller}`}
            </Button>
          </ActionGate>
        </div>
      ) : null}
      {(o.status === "ESCROW_LOCKED" || o.status === "PAYMENT_REPORTED") && o.escrowDeadline ? (
        <p className="text-xs text-mist-500">
          {expired ? "The escrow deadline has passed: if the guest never paid, refund it to yourself." : `If the guest never pays, you can refund it to yourself in ${timeLeft(o.escrowDeadline, now)}.`}
          {expired ? (
            <Button variant="secondary" size="sm" className="ml-2" onClick={() => void refund()} loading={busy}>
              Refund to me
            </Button>
          ) : null}
        </p>
      ) : null}
    </li>
  );
}

/** /sponsor: verified Agent ID holders accept guest orders, lock escrow, check their bank, release. */
export function SponsorDeskPage() {
  const { cfg } = useApp();
  const { status, user } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const isWallet = user?.provider === "wallet";
  const me = useQuery({ queryKey: ["sponsor-me"], enabled: isWallet, queryFn: () => apiJson<SponsorMe>("/api/sponsor/me") });
  const desk = useQuery({
    queryKey: ["sponsor-desk"],
    enabled: isWallet && !!me.data?.optedIn,
    refetchInterval: 8_000,
    queryFn: () => apiJson<Desk>("/api/sponsor/desk"),
  });
  const accept = useMutation({
    mutationFn: (id: string) => apiJson(`/api/orders/${id}/accept`, { body: {} }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["sponsor-desk"] }),
    onError: (e) => toast({ kind: "error", title: "Couldn't accept", body: (e as Error).message }),
  });
  const optOut = useMutation({
    mutationFn: () => apiJson("/api/sponsor/terms", { body: { accept: false } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["sponsor-me"] }),
  });

  if (status === "loading") return <Skeleton className="mx-auto h-64 max-w-3xl" />;
  if (!isWallet) {
    return <WalletSignInCard title="Sponsor Desk" body="Verified Agent ID holders help guests without a wallet pay sellers. Sign in with your wallet to start." callbackUrl="/sponsor" />;
  }
  if (!cfg.hub) return <PaymentsOpeningSoon what="The Sponsor Desk" />;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-mist-50">Sponsor Desk</h1>
        <p className="mt-1 text-sm text-mist-400">
          Guests pay you by UPI; you pay the seller on-chain through escrow. No fee, no custody: the money only moves between you, the guest and the seller.
        </p>
      </div>
      {me.isPending ? (
        <Skeleton className="h-48" />
      ) : me.isError ? (
        <Card className="text-sm text-rose-200">{(me.error as Error).message}</Card>
      ) : !me.data.optedIn ? (
        <Terms me={me.data} />
      ) : (
        <>
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="flex-1 text-base font-semibold text-mist-50">Your orders</h2>
              <Pill tone="pulse">{me.data.completed} completed</Pill>
            </div>
            {desk.data?.mine.length ? (
              <ul>
                {desk.data.mine.map((o) => (
                  <MyOrder key={o.id} o={o} onChange={() => void qc.invalidateQueries({ queryKey: ["sponsor-desk"] })} />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-mist-400">Nothing yet. Accept an order below.</p>
            )}
          </Card>
          <Card className="space-y-3">
            <h2 className="text-base font-semibold text-mist-50">Waiting for a sponsor</h2>
            {desk.isPending ? (
              <Skeleton className="h-20" />
            ) : desk.data?.open.length ? (
              <ul>
                {desk.data.open.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-white/[0.06] py-3 first:border-t-0 first:pt-0">
                    <span className="font-mono text-sm font-semibold text-mist-50">{o.id}</span>
                    <span className="tabular text-sm text-mist-200">
                      {fiatText(o.fiat, o.amountMinor)}
                      {o.fiat !== "INR" ? ` · ${inrText(o.amountInrPaise)} by UPI` : ""}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm text-mist-400">to {o.sellerHandle ? `${o.sellerHandle}.ai` : shortAddress(o.seller)}</span>
                    <Button size="sm" onClick={() => accept.mutate(o.id)} loading={accept.isPending && accept.variables === o.id}>
                      Accept
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-mist-400">No open orders right now. This list refreshes by itself.</p>
            )}
          </Card>
          <p className="text-center text-xs text-mist-500">
            Guests pay you at <span className="font-mono">{me.data.upi?.vpa}</span>.{" "}
            <button type="button" className="underline underline-offset-2" onClick={() => optOut.mutate()}>
              Stop sponsoring
            </button>
          </p>
        </>
      )}
    </div>
  );
}
