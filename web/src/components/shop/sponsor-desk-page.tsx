"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { HeartHandshake, Lock, ShieldCheck, Terminal, Unlock } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { getAddress, isAddress, parseEventLogs, zeroAddress, type Address } from "viem";
import { useApp } from "@/components/app-context";
import { PaymentsOpeningSoon } from "@/components/pages/shell-pages";
import { useToast } from "@/components/toast";
import { Button, Card, Field, inputClass, Segmented, Skeleton, useCopy } from "@/components/ui";
import { agentPayHubAbi } from "@/lib/abi";
import { cliClipboardText } from "@/lib/cli-copy";
import { COIN_META, coinAddress, type Coin } from "@/lib/coins";
import { describeTxError } from "@/lib/errors";
import { minorToDecimalString } from "@/lib/fiat";
import { sameAddress, shortAddress, timeLeft } from "@/lib/format";
import { chainDeadline, fetchQuote, readTokenAllowance, txPhaseLabel, useMe, useNow, useTxRunner } from "@/lib/hooks";
import { hubCalldata, valueFor, withApproval, type TxStep } from "@/lib/hub-calls";
import { apiJson } from "@/lib/shop-client";
import { orderMemo, SPONSOR_ESCROW_HOURS, SPONSOR_TERMS, SPONSOR_TERMS_VERSION, type OrderView } from "@/lib/shop-shared";
import { isValidUpiName, isValidVpa } from "@/lib/upi";
import { fiatText, inrText, StatusPill } from "./common";

/**
 * /sponsor: verified Agent ID holders help guests without a wallet. No sign-in needed (the Agentic Wallet can't sign in
 * to websites): the sponsor locks the escrow with a connected wallet OR with the baw CLI, and reports the transaction.
 * The escrow memo commits to the sponsor's UPI ID, so the escrow itself proves who the guest should pay.
 */

type Me = { wallet: string; vpa: string; name: string; terms: number };
const SPONSOR_PREFS_SLOT = "ap.sponsor.v2";
const EMPTY: Me = { wallet: "", vpa: "", name: "", terms: 0 };

function useSponsorPrefs(): [Me, (m: Partial<Me>) => void] {
  const [me, setMe] = useState<Me>(EMPTY);
  useEffect(() => {
    try {
      setMe({ ...EMPTY, ...(JSON.parse(localStorage.getItem(SPONSOR_PREFS_SLOT) ?? "{}") as Partial<Me>) });
    } catch {
      /* private mode */
    }
  }, []);
  const update = useCallback(
    (m: Partial<Me>) =>
      setMe((cur) => {
        const next = { ...cur, ...m };
        try {
          localStorage.setItem(SPONSOR_PREFS_SLOT, JSON.stringify(next));
        } catch {
          /* private mode */
        }
        return next;
      }),
    [],
  );
  return [me, update];
}

type Desk = { open: OrderView[]; mine: OrderView[] };

function TermsCard({ accepted, onAccept }: { accepted: boolean; onAccept: () => void }) {
  const [agree, setAgree] = useState(false);
  return (
    <Card className="space-y-4">
      <div className="flex items-start gap-3">
        <ShieldCheck className="mt-0.5 size-5 shrink-0 text-pulse-300" aria-hidden />
        <div>
          <h2 className="text-base font-semibold text-mist-50">{accepted ? "Sponsor terms (accepted)" : "Before you sponsor"}</h2>
          <p className="mt-1 text-sm text-mist-400">Only verified Agent ID holders can lock an escrow: the contract checks it.</p>
        </div>
      </div>
      <ol className="list-decimal space-y-2 pl-5 text-sm text-mist-300">
        {SPONSOR_TERMS.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ol>
      {accepted ? null : (
        <>
          <label className="flex items-start gap-3 text-sm text-mist-200">
            <input type="checkbox" className="mt-1 size-4 accent-pulse-400" checked={agree} onChange={(e) => setAgree(e.target.checked)} />I have read these points and I
            sponsor at my own risk.
          </label>
          <Button size="lg" className="w-full" disabled={!agree} onClick={onAccept}>
            <HeartHandshake className="size-5" aria-hidden /> I accept: show me the orders
          </Button>
        </>
      )}
    </Card>
  );
}

function DetailsCard({ me, update }: { me: Me; update: (m: Partial<Me>) => void }) {
  const wallet = useMe();
  useEffect(() => {
    if (wallet.address && !me.wallet) update({ wallet: wallet.address });
  }, [wallet.address, me.wallet, update]);
  const walletOk = isAddress(me.wallet);
  return (
    <Card className="space-y-4">
      <div>
        <h2 className="text-base font-semibold text-mist-50">Your sponsor details</h2>
        <p className="mt-1 text-sm text-mist-400">Saved in this browser only. The guest sees your UPI ID once your escrow is locked.</p>
      </div>
      <Field label="Your Agent ID wallet (the one that locks the escrow)" htmlFor="sp-wallet" hint={me.wallet && !walletOk ? "That isn't a wallet address." : undefined}>
        <input id="sp-wallet" className={inputClass} placeholder="0x…" value={me.wallet} onChange={(e) => update({ wallet: e.target.value.trim() })} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Your UPI ID" htmlFor="sp-vpa" hint={me.vpa && !isValidVpa(me.vpa) ? "Use a UPI ID like name@bank." : undefined}>
          <input id="sp-vpa" className={inputClass} placeholder="name@bank" value={me.vpa} onChange={(e) => update({ vpa: e.target.value.trim() })} />
        </Field>
        <Field label="Name on that UPI account" htmlFor="sp-name" hint={me.name && !isValidUpiName(me.name) ? "Letters, spaces, dots or hyphens (2 to 50)." : undefined}>
          <input id="sp-name" className={inputClass} placeholder="As your bank shows it" value={me.name} onChange={(e) => update({ name: e.target.value })} />
        </Field>
      </div>
    </Card>
  );
}

function ready(me: Me): me is Me & { wallet: Address } {
  return isAddress(me.wallet) && isValidVpa(me.vpa) && isValidUpiName(me.name);
}

/** Lock the escrow for one open order: with the connected wallet, or by copying the baw CLI and reporting the tx. */
function LockPanel({ o, me, onDone }: { o: OrderView; me: Me & { wallet: Address }; onDone: () => void }) {
  const { cfg, publicClient } = useApp();
  const wallet = useMe();
  const toast = useToast();
  const tx = useTxRunner();
  const { copy } = useCopy();
  const [coin, setCoin] = useState<Coin>("USDT");
  const [hash, setHash] = useState("");
  const [busy, setBusy] = useState(false);
  const connected = !!wallet.address && sameAddress(wallet.address, me.wallet);
  const seller = o.sellerHandle ? `${o.sellerHandle}.ai` : shortAddress(o.seller);

  async function build(): Promise<{ steps: TxStep[]; coinText: string }> {
    const q = await fetchQuote({ fiat: o.fiat, amount: minorToDecimalString(BigInt(o.amountMinor)), token: coin, action: "escrow" });
    const amountWei = BigInt(q.tokenAmountWei);
    const token = coinAddress(cfg.tokens, coin) as Address;
    const deadline = await chainDeadline(publicClient, SPONSOR_ESCROW_HOURS * 3600);
    const call: TxStep = {
      label: "Lock escrow",
      to: cfg.hub as Address,
      data: hubCalldata.createEscrow({
        payee: o.seller as Address,
        token,
        amount: amountWei,
        deadline,
        fiatCurrency: q.fiatCurrencyHex,
        fiatAmountMinor: BigInt(q.fiatAmountMinor),
        memo: await orderMemo(o.id, me.vpa),
      }),
      value: valueFor(coin, amountWei),
    };
    const allowance = coin !== "NATIVE" ? await readTokenAllowance(publicClient, cfg, token, me.wallet) : null;
    return { steps: withApproval({ token: coin, tokenAddress: token === zeroAddress ? null : token, hub: cfg.hub as Address, amount: amountWei, allowance, call }), coinText: q.tokenAmountFormatted };
  }

  async function report(txHash: string) {
    await apiJson(`/api/orders/${o.id}/bind-escrow`, { body: { txHash, vpa: me.vpa, upiName: me.name } });
    toast({ kind: "success", title: "Escrow verified", body: "The guest now sees your UPI ID. Release only after the money is in your bank." });
    onDone();
  }

  async function lockHere() {
    setBusy(true);
    try {
      // Reserve the order while we lock (needs a wallet sign-in; without one we go ahead anyway).
      await apiJson(`/api/orders/${o.id}/accept`, { body: {} }).catch(() => null);
      const { steps, coinText } = await build();
      const result = await tx.run(steps, { action: `Sponsor order ${o.id}`, recipient: `${seller} (escrow)`, fiatTotal: fiatText(o.fiat, o.amountMinor), coin: coinText });
      if (!result) return;
      const created = parseEventLogs({ abi: agentPayHubAbi, eventName: "EscrowCreated", logs: result.receipt.logs }).find((l) => sameAddress(l.args.payer, me.wallet));
      if (!created) throw new Error("The escrow wasn't found in the receipt.");
      await report(result.hash);
    } catch (error) {
      toast({ kind: "error", title: "Couldn't lock the escrow", body: describeTxError(error) });
    } finally {
      setBusy(false);
    }
  }

  async function copyCli() {
    try {
      const { steps } = await build();
      await copy(cliClipboardText(cfg, steps, me.wallet));
      toast({ kind: "success", title: "baw CLI copied", body: "Preview each step, execute after checking, then paste the createEscrow tx hash below." });
    } catch (error) {
      toast({ kind: "error", title: "Couldn't build the command", body: describeTxError(error) });
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-white/[0.08] bg-ink-950 p-3">
      <p className="text-sm text-mist-300">
        Lock {fiatText(o.fiat, o.amountMinor)} for {seller} ({SPONSOR_ESCROW_HOURS} h escrow). The guest then pays you {inrText(o.amountInrPaise)} at{" "}
        <span className="font-mono text-mist-100">{me.vpa}</span>.
      </p>
      <Segmented label="Coin to lock" size="sm" value={coin} onChange={setCoin} options={(["USDT", "NATIVE"] as Coin[]).map((c) => ({ value: c, label: COIN_META[c].label }))} />
      <div className="flex flex-wrap gap-2">
        {connected ? (
          <Button onClick={() => void lockHere()} loading={busy || tx.busy}>
            <Lock className="size-4" aria-hidden /> {tx.busy ? txPhaseLabel(tx.state) : coin === "NATIVE" ? "Lock escrow" : "Approve, then lock escrow"}
          </Button>
        ) : null}
        <Button variant="secondary" onClick={() => void copyCli()}>
          <Terminal className="size-4" aria-hidden /> Copy baw CLI
        </Button>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input className={inputClass} placeholder="Then paste the createEscrow tx hash (0x…)" value={hash} onChange={(e) => setHash(e.target.value.trim())} aria-label="createEscrow transaction hash" />
        <Button variant="secondary" disabled={!/^0x[0-9a-fA-F]{64}$/.test(hash) || busy} onClick={() => void report(hash).catch((e: unknown) => toast({ kind: "error", title: "Not verified", body: (e as Error).message }))}>
          Report escrow
        </Button>
      </div>
    </div>
  );
}

function MyOrder({ o, me, onChange }: { o: OrderView; me: Me & { wallet: Address }; onChange: () => void }) {
  const { cfg } = useApp();
  const wallet = useMe();
  const toast = useToast();
  const tx = useTxRunner();
  const { copy } = useCopy();
  const now = useNow(5_000);
  const [hash, setHash] = useState("");
  const connected = !!wallet.address && sameAddress(wallet.address, me.wallet);
  const seller = o.sellerHandle ? `${o.sellerHandle}.ai` : shortAddress(o.seller);
  const expired = !!o.escrowDeadline && o.escrowDeadline <= now;
  const step = (kind: "release" | "refund"): TxStep => ({
    label: kind === "release" ? `Release escrow #${o.escrowId}` : `Refund escrow #${o.escrowId}`,
    to: cfg.hub as Address,
    data: kind === "release" ? hubCalldata.releaseEscrow(BigInt(o.escrowId as string)) : hubCalldata.refundExpiredEscrow(BigInt(o.escrowId as string)),
    value: 0n,
  });

  async function confirm(txHash: string) {
    await apiJson(`/api/orders/${o.id}/confirm-release`, { body: { txHash } });
    toast({ kind: "success", title: "Released", body: `${seller} is paid. Thanks for sponsoring.` });
    onChange();
  }
  async function releaseHere() {
    const result = await tx.run([step("release")], { action: `Release escrow #${o.escrowId}`, recipient: seller, fiatTotal: fiatText(o.fiat, o.amountMinor) });
    if (result) await confirm(result.hash).catch((e: unknown) => toast({ kind: "error", title: "Couldn't confirm", body: (e as Error).message }));
  }
  async function refundHere() {
    const result = await tx.run([step("refund")], null);
    if (result) await apiJson(`/api/orders/${o.id}/sync`, { body: {} }).catch(() => null);
    onChange();
  }

  return (
    <li className="space-y-3 border-t border-white/[0.06] py-4 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link href={`/order/${o.id}`} className="font-mono text-sm font-semibold text-mist-50 underline-offset-2 hover:underline">
          {o.id}
        </Link>
        <span className="tabular text-sm text-mist-200">
          {fiatText(o.fiat, o.amountMinor)} · guest pays {inrText(o.amountInrPaise)}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm text-mist-400">to {seller}</span>
        <StatusPill status={o.status} />
      </div>
      {o.status === "ESCROW_LOCKED" ? <p className="text-sm text-mist-300">Escrow #{o.escrowId} is locked. Waiting for the guest to pay you by UPI.</p> : null}
      {o.status === "PAYMENT_REPORTED" ? (
        <div className="space-y-2 rounded-xl border border-ember-400/30 bg-ember-400/[0.06] p-3">
          <p className="text-sm text-mist-100">
            The guest says they paid {inrText(o.amountInrPaise)}: UPI reference ending <span className="font-mono font-semibold">{o.upiRefLast4}</span>.
          </p>
          <p className="text-xs text-mist-400">Find this payment in your bank or UPI app first. Release only if the money is there.</p>
          <div className="flex flex-wrap gap-2">
            {connected ? (
              <Button onClick={() => void releaseHere()} loading={tx.busy}>
                <Unlock className="size-4" aria-hidden /> {tx.busy ? txPhaseLabel(tx.state) : `The money is in my bank: release to ${seller}`}
              </Button>
            ) : null}
            <Button
              variant="secondary"
              onClick={() => void copy(cliClipboardText(cfg, [step("release")], me.wallet)).then(() => toast({ kind: "success", title: "baw CLI copied", body: "Preview, check, execute, then paste the tx hash." }))}
            >
              <Terminal className="size-4" aria-hidden /> Copy release CLI
            </Button>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input className={inputClass} placeholder="Paste the release tx hash (0x…)" value={hash} onChange={(e) => setHash(e.target.value.trim())} aria-label="release transaction hash" />
            <Button variant="secondary" disabled={!/^0x[0-9a-fA-F]{64}$/.test(hash)} onClick={() => void confirm(hash).catch((e: unknown) => toast({ kind: "error", title: "Not verified", body: (e as Error).message }))}>
              Report release
            </Button>
          </div>
        </div>
      ) : null}
      {(o.status === "ESCROW_LOCKED" || o.status === "PAYMENT_REPORTED") && o.escrowDeadline ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-mist-500">
          {expired ? "The escrow deadline has passed: if the guest never paid, refund it to yourself." : `If the guest never pays, you can refund it to yourself in ${timeLeft(o.escrowDeadline, now)}.`}
          {expired && connected ? (
            <Button variant="secondary" size="sm" onClick={() => void refundHere()} loading={tx.busy}>
              Refund to me
            </Button>
          ) : null}
          {expired ? (
            <Button variant="ghost" size="sm" onClick={() => void copy(cliClipboardText(cfg, [step("refund")], me.wallet))}>
              Copy refund CLI
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

export function SponsorDeskPage() {
  const { cfg } = useApp();
  const qc = useQueryClient();
  const [me, update] = useSponsorPrefs();
  const accepted = me.terms === SPONSOR_TERMS_VERSION;
  const sponsor = isAddress(me.wallet) ? getAddress(me.wallet) : null;
  const desk = useQuery({
    queryKey: ["sponsor-desk", sponsor],
    enabled: !!cfg.hub,
    refetchInterval: 8_000,
    queryFn: () => apiJson<Desk>(`/api/sponsor/desk${sponsor ? `?sponsor=${sponsor}` : ""}`),
  });
  const [open, setOpen] = useState<string | null>(null);
  const refresh = () => {
    setOpen(null);
    void qc.invalidateQueries({ queryKey: ["sponsor-desk"] });
  };

  if (!cfg.hub) return <PaymentsOpeningSoon what="The Sponsor Desk" />;
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-mist-50">Sponsor Desk</h1>
        <p className="mt-1 text-sm text-mist-400">
          Guests pay you by UPI; you pay the seller on-chain through escrow. No fee, no custody: the money only moves between you, the guest and the seller. Works
          with a browser wallet or your AI agent (baw CLI).
        </p>
      </div>
      <TermsCard accepted={accepted} onAccept={() => update({ terms: SPONSOR_TERMS_VERSION })} />
      {accepted ? <DetailsCard me={me} update={update} /> : null}

      {accepted && sponsor ? (
        <Card className="space-y-3">
          <h2 className="text-base font-semibold text-mist-50">Your orders</h2>
          {desk.data?.mine.length ? (
            <ul>
              {desk.data.mine.map((o) => (ready(me) ? <MyOrder key={o.id} o={o} me={me} onChange={refresh} /> : null))}
            </ul>
          ) : (
            <p className="text-sm text-mist-400">Nothing yet. Sponsor an order below.</p>
          )}
        </Card>
      ) : null}

      <Card className="space-y-3">
        <h2 className="text-base font-semibold text-mist-50">Waiting for a sponsor</h2>
        {desk.isPending ? (
          <Skeleton className="h-20" />
        ) : desk.data?.open.length ? (
          <ul>
            {desk.data.open.map((o) => (
              <li key={o.id} className="space-y-3 border-t border-white/[0.06] py-3 first:border-t-0 first:pt-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <span className="font-mono text-sm font-semibold text-mist-50">{o.id}</span>
                  <span className="tabular text-sm text-mist-200">
                    {fiatText(o.fiat, o.amountMinor)}
                    {o.fiat !== "INR" ? ` · ${inrText(o.amountInrPaise)} by UPI` : ""}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm text-mist-400">to {o.sellerHandle ? `${o.sellerHandle}.ai` : shortAddress(o.seller)}</span>
                  {accepted ? (
                    <Button size="sm" variant={open === o.id ? "secondary" : "primary"} disabled={!ready(me)} onClick={() => setOpen(open === o.id ? null : o.id)}>
                      {open === o.id ? "Close" : "Sponsor"}
                    </Button>
                  ) : null}
                </div>
                {open === o.id && ready(me) ? <LockPanel o={o} me={me} onDone={refresh} /> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-mist-400">No open orders right now. This list refreshes by itself.</p>
        )}
        {accepted && !ready(me) ? <p className="text-xs text-mist-500">Fill in your wallet and UPI details above to sponsor.</p> : null}
        {!accepted ? <p className="text-xs text-mist-500">Accept the terms above to sponsor an order.</p> : null}
      </Card>
    </div>
  );
}
