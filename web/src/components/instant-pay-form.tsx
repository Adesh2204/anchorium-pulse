"use client";

import { Send, Terminal } from "lucide-react";
import { useState } from "react";
import type { Address } from "viem";
import { cliClipboardText } from "@/lib/cli-copy";
import { describeTxError } from "@/lib/errors";
import { formatFiatMinor, minorToDecimalString, parseFiatMinor, type Fiat } from "@/lib/fiat";
import { COIN_META, coinAddress } from "@/lib/coins";
import { shortAddress, utf8Bytes } from "@/lib/format";
import {
  fetchQuote,
  readTokenAllowance,
  txPhaseLabel,
  useMe,
  useQuote,
  useRecipient,
  useSelfAccount,
  useTxRunner,
  type Quote,
  type RecipientState,
} from "@/lib/hooks";
import { hubCalldata, valueFor, withApproval, type TxStep } from "@/lib/hub-calls";
import { useApp } from "./app-context";
import { DirectPayForm } from "./direct-pay-form";
import { ActionGate, AmountField, MemoField, QuoteLine, RecipientField, NetworkFeeLine } from "./form-parts";
import { usePrefs } from "./prefs";
import { ReceiptModal, type ReceiptInfo } from "./receipt-modal";
import { useToast } from "./toast";
import { Button, useCopy } from "./ui";

/**
 * Instant Pay. With `fixedRecipient` (the /pay/[target] page) the recipient field is hidden. With `fixed` (a payment
 * link) the amount, currency and memo are set by the link; `onPaid` gets the confirmed transaction hash.
 */
export function InstantPayForm({
  fixedRecipient,
  fixed,
  onPaid,
}: {
  fixedRecipient?: { address: Address; handle: string | null; trust: number };
  fixed?: { fiat: Fiat; amountMinor: bigint; memo: string };
  onPaid?: (hash: `0x${string}`) => void;
}) {
  const { cfg, publicClient } = useApp();
  const prefs = usePrefs();
  const asset = prefs.asset;
  const fiat = fixed?.fiat ?? prefs.fiat;
  const me = useMe();
  const toast = useToast();
  const { copy } = useCopy();
  const [to, setTo] = useState("");
  const [amountInput, setAmount] = useState("");
  const [memoInput, setMemo] = useState("");
  const amount = fixed ? minorToDecimalString(fixed.amountMinor) : amountInput;
  const memo = fixed ? fixed.memo : memoInput;
  const [receipt, setReceipt] = useState<ReceiptInfo | null>(null);
  const self = useSelfAccount();
  const [forceDirect, setForceDirect] = useState(false);
  // A wallet without an Agent ID (Brave, MetaMask…) can't call the hub, so it pays wallet to wallet instead.
  const nonHolder = me.isConnected && !me.wrongChain && (!cfg.hub || self.data?.holder === false);
  const looked = useRecipient(fixedRecipient ? "" : to);
  const recipient: RecipientState = fixedRecipient
    ? { status: "ok", address: fixedRecipient.address, handle: fixedRecipient.handle, active: true, trust: fixedRecipient.trust, escrowsCompleted: 0 }
    : looked;
  const minor = parseFiatMinor(amount);
  const quote = useQuote(minor ? { fiat, amount, token: asset, action: "pay" } : null);
  const tx = useTxRunner();
  const notEnabled = !!minor && quote.data?.token === asset && quote.data.tokenAllowed === false;
  const ready = recipient.status === "ok" && minor !== null && utf8Bytes(memo) <= 64 && !notEnabled;

  async function build(from: Address | null): Promise<{ steps: TxStep[]; q: Quote } | null> {
    if (recipient.status !== "ok" || !cfg.hub) return null;
    const q = await fetchQuote({ fiat, amount, token: asset, action: "pay" });
    const amountWei = BigInt(q.tokenAmountWei);
    const token = coinAddress(cfg.tokens, asset);
    if (!token) throw new Error(`${COIN_META[asset].label} isn't deployed on this chain yet.`);
    const call: TxStep = {
      label: "Instant pay",
      to: cfg.hub,
      data: hubCalldata.payInstant({
        recipient: recipient.address,
        token,
        amount: amountWei,
        fiatCurrency: q.fiatCurrencyHex,
        fiatAmountMinor: BigInt(q.fiatAmountMinor),
        memo,
      }),
      value: valueFor(asset, amountWei),
    };
    const allowance = from && asset !== "NATIVE" ? await readTokenAllowance(publicClient, cfg, token, from) : null;
    return { q, steps: withApproval({ token: asset, tokenAddress: token, hub: cfg.hub, amount: amountWei, allowance, call }) };
  }

  async function pay() {
    if (!me.address || recipient.status !== "ok") return;
    try {
      const built = await build(me.address);
      if (!built) return;
      const result = await tx.run(built.steps, {
        action: "Instant Pay",
        recipient: recipient.handle ? `${recipient.handle}.ai` : shortAddress(recipient.address),
        fiatTotal: built.q.fiatAmountFormatted,
        coin: built.q.tokenAmountFormatted,
      });
      if (!result) return;
      setReceipt({
        hash: result.hash,
        mode: "instant",
        fiat,
        fiatMinor: BigInt(built.q.fiatAmountMinor),
        from: me.address,
        to: recipient.address,
        memo,
        tokenText: built.q.tokenAmountFormatted,
      });
      onPaid?.(result.hash);
      setAmount("");
      setMemo("");
    } catch (error) {
      toast({ kind: "error", title: "Couldn't prepare the payment", body: describeTxError(error) });
    }
  }

  async function copyCli() {
    try {
      const built = await build(me.address ?? null);
      if (!built) return;
      await copy(cliClipboardText(cfg, built.steps, me.address));
      toast({
        kind: "success",
        title: "baw CLI copied",
        body: built.steps.length > 1 ? "Two calls: approve, then pay. Preview each and execute only after checking." : "Run the preview, check it, then execute.",
      });
    } catch (error) {
      toast({ kind: "error", title: "Couldn't build the command", body: describeTxError(error) });
    }
  }

  // Without the contract, every wallet pays directly (the form itself asks to connect).
  if (!cfg.hub || nonHolder || forceDirect) {
    return (
      <DirectPayForm
        fixedRecipient={fixedRecipient ? { address: fixedRecipient.address, label: fixedRecipient.handle ? `${fixedRecipient.handle}.ai` : shortAddress(fixedRecipient.address) } : undefined}
        fixed={fixed}
        initialTo={to}
        onPaid={onPaid}
        intro={
          !cfg.hub ? null : nonHolder ? (
            <p className="rounded-lg bg-white/[0.03] p-3 text-[13px] leading-relaxed text-mist-300" data-testid="direct-intro">
              This wallet pays <b className="font-semibold text-mist-100">directly, wallet to wallet</b>. Wallets with an Agent ID also get escrow, split bills and
              trust scores.{" "}
              <a href="/start#agent" className="text-pulse-300 underline underline-offset-2">
                Get an Agent ID
              </a>
            </p>
          ) : (
            <button type="button" className="text-[13px] text-pulse-300 underline underline-offset-2" onClick={() => setForceDirect(false)}>
              Back to Agent ID payment
            </button>
          )
        }
      />
    );
  }

  // Token payments are two transactions (an exact-amount approval, then the payment); the button says so.
  const amountText = minor ? ` ${formatFiatMinor(minor, fiat)}` : "";
  const payLabel = asset === "NATIVE" ? `Pay${amountText}` : `Approve, then pay${amountText}`;
  return (
    <div className="space-y-5">
      {fixedRecipient ? null : <RecipientField id="pay-to" value={to} onChange={setTo} state={recipient} />}
      {!fixedRecipient && recipient.status === "inactive" ? (
        <button type="button" className="-mt-3 text-[13px] text-pulse-300 underline underline-offset-2" onClick={() => setForceDirect(true)} data-testid="pay-direct-instead">
          Pay their wallet address directly instead
        </button>
      ) : null}
      {fixed ? (
        <QuoteLine quote={minor ? quote.data : undefined} isFetching={quote.isFetching} error={minor ? quote.error : null} />
      ) : (
        <>
          <AmountField id="pay-amount" value={amount} onChange={setAmount} fiat={fiat}>
            <QuoteLine quote={minor ? quote.data : undefined} isFetching={quote.isFetching} error={minor ? quote.error : null} />
          </AmountField>
          <MemoField id="pay-memo" value={memo} onChange={setMemo} />
        </>
      )}
      <div className="grid gap-2 @md:grid-cols-[1fr_auto]">
        <ActionGate>
          <Button size="lg" className="w-full" onClick={() => void pay()} disabled={!ready} loading={tx.busy}>
            {tx.busy ? txPhaseLabel(tx.state) : (<><Send className="size-5" aria-hidden /> {payLabel}</>)}
          </Button>
        </ActionGate>
        <Button variant="secondary" size="lg" onClick={() => void copyCli()} disabled={!ready}>
          <Terminal className="size-5" aria-hidden /> Copy baw CLI
        </Button>
      </div>
      {asset !== "NATIVE" ? (
        <p className="text-xs text-mist-500">{COIN_META[asset].label} is two steps in your wallet: 1. approve the exact amount, 2. pay.</p>
      ) : null}
      {cfg.hub ? <NetworkFeeLine action={asset === "NATIVE" ? "payNative" : "payToken"} /> : null}
      <ReceiptModal receipt={receipt} onClose={() => setReceipt(null)} />
    </div>
  );
}
