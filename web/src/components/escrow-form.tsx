"use client";

import { Lock, Terminal } from "lucide-react";
import { useState } from "react";
import { parseEventLogs, type Address } from "viem";
import { agentPayHubAbi } from "@/lib/abi";
import { cliClipboardText } from "@/lib/cli-copy";
import { describeTxError } from "@/lib/errors";
import { formatFiatMinor, parseFiatMinor } from "@/lib/fiat";
import { COIN_META, coinAddress } from "@/lib/coins";
import { shortAddress, utf8Bytes } from "@/lib/format";
import {
  chainDeadline,
  fetchQuote,
  readTokenAllowance,
  txPhaseLabel,
  useMe,
  useQuote,
  useRecipient,
  useTxRunner,
  type Quote,
} from "@/lib/hooks";
import { hubCalldata, valueFor, withApproval, type TxStep } from "@/lib/hub-calls";
import { useApp } from "./app-context";
import { ActionGate, AmountField, MemoField, QuoteLine, RecipientField, NetworkFeeLine } from "./form-parts";
import { usePrefs } from "./prefs";
import { ReceiptModal, type ReceiptInfo } from "./receipt-modal";
import { useToast } from "./toast";
import { Button, Field, Segmented, useCopy } from "./ui";

const DEADLINES = [
  { value: "2h", label: "2 hours", seconds: 2 * 3600 },
  { value: "24h", label: "24 hours", seconds: 24 * 3600 },
  { value: "7d", label: "7 days", seconds: 7 * 86400 },
] as const;
type DeadlineKey = (typeof DEADLINES)[number]["value"];

export function EscrowForm() {
  const { cfg, publicClient } = useApp();
  const { fiat, asset } = usePrefs();
  const me = useMe();
  const toast = useToast();
  const { copy } = useCopy();
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [memo, setMemo] = useState("");
  const [deadlineKey, setDeadlineKey] = useState<DeadlineKey>("24h");
  const [receipt, setReceipt] = useState<ReceiptInfo | null>(null);
  const recipient = useRecipient(to, { allowAnyAddress: true });
  const minor = parseFiatMinor(amount);
  const quote = useQuote(minor ? { fiat, amount, token: asset, action: "escrow" } : null);
  const tx = useTxRunner();
  const notEnabled = !!minor && quote.data?.token === asset && quote.data.tokenAllowed === false;
  const ready = recipient.status === "ok" && minor !== null && utf8Bytes(memo) <= 64 && !notEnabled;

  async function build(from: Address | null): Promise<{ steps: TxStep[]; q: Quote } | null> {
    if (recipient.status !== "ok" || !cfg.hub) return null;
    const q = await fetchQuote({ fiat, amount, token: asset, action: "escrow" });
    const amountWei = BigInt(q.tokenAmountWei);
    const token = coinAddress(cfg.tokens, asset);
    if (!token) throw new Error(`${COIN_META[asset].label} isn't deployed on this chain yet.`);
    const seconds = DEADLINES.find((d) => d.value === deadlineKey)?.seconds ?? 86400;
    const deadline = await chainDeadline(publicClient, seconds);
    const call: TxStep = {
      label: "Create escrow",
      to: cfg.hub,
      data: hubCalldata.createEscrow({
        payee: recipient.address,
        token,
        amount: amountWei,
        deadline,
        fiatCurrency: q.fiatCurrencyHex,
        fiatAmountMinor: BigInt(q.fiatAmountMinor),
        memo,
      }),
      value: valueFor(asset, amountWei),
    };
    const allowance = from && asset !== "NATIVE" ? await readTokenAllowance(publicClient, cfg, token, from) : null;
    return { q, steps: withApproval({ token: asset, tokenAddress: token, hub: cfg.hub, amount: amountWei, allowance, call }) };
  }

  async function lock() {
    if (!me.address || recipient.status !== "ok") return;
    try {
      const built = await build(me.address);
      if (!built) return;
      const result = await tx.run(built.steps, {
        action: "Lock Smart Escrow",
        recipient: recipient.handle ? `${recipient.handle}.ai` : shortAddress(recipient.address),
        fiatTotal: built.q.fiatAmountFormatted,
        coin: built.q.tokenAmountFormatted,
      });
      if (!result) return;
      const created = parseEventLogs({ abi: agentPayHubAbi, logs: result.receipt.logs, eventName: "EscrowCreated" })[0];
      setReceipt({
        hash: result.hash,
        mode: "escrow",
        fiat,
        fiatMinor: BigInt(built.q.fiatAmountMinor),
        from: me.address,
        to: recipient.address,
        memo,
        tokenText: built.q.tokenAmountFormatted,
        extra: created ? (
          <p className="rounded-xl border border-white/[0.08] bg-ink-950 p-3 text-center text-sm text-mist-300">
            Escrow <b className="text-mist-50">#{created.args.id.toString()}</b> is open. Release it from “Your escrows” when the work is done.
          </p>
        ) : undefined,
      });
      setAmount("");
      setMemo("");
    } catch (error) {
      toast({ kind: "error", title: "Couldn't prepare the escrow", body: describeTxError(error) });
    }
  }

  async function copyCli() {
    try {
      const built = await build(me.address ?? null);
      if (!built) return;
      await copy(cliClipboardText(cfg, built.steps, me.address));
      toast({ kind: "success", title: "baw CLI copied", body: "The deadline is fixed in the calldata, so run it soon. Preview first, then execute." });
    } catch (error) {
      toast({ kind: "error", title: "Couldn't build the command", body: describeTxError(error) });
    }
  }

  return (
    <div className="space-y-5">
      <RecipientField id="escrow-to" label="Payee" value={to} onChange={setTo} state={recipient} escrow />
      <AmountField id="escrow-amount" label="Amount to lock" value={amount} onChange={setAmount} fiat={fiat}>
        <QuoteLine quote={minor ? quote.data : undefined} isFetching={quote.isFetching} error={minor ? quote.error : null} />
      </AmountField>
      <Field label="Deadline" hint="You can release any time before it's refunded. After the deadline, any Agent ID holder can trigger your refund.">
        <Segmented label="Escrow deadline" value={deadlineKey} onChange={setDeadlineKey} options={DEADLINES.map((d) => ({ value: d.value, label: d.label }))} />
      </Field>
      <MemoField id="escrow-memo" value={memo} onChange={setMemo} placeholder="What is the job?" />
      <div className="grid gap-2 @md:grid-cols-[1fr_auto]">
        <ActionGate>
          <Button size="lg" className="w-full" onClick={() => void lock()} disabled={!ready} loading={tx.busy}>
            {tx.busy ? txPhaseLabel(tx.state) : (<><Lock className="size-5" aria-hidden /> {minor ? `Lock ${formatFiatMinor(minor, fiat)} in escrow` : "Lock in escrow"}</>)}
          </Button>
        </ActionGate>
        <Button variant="secondary" size="lg" onClick={() => void copyCli()} disabled={!ready}>
          <Terminal className="size-5" aria-hidden /> Copy baw CLI
        </Button>
      </div>
      {cfg.hub ? <NetworkFeeLine action="escrowCreate" /> : null}
      <ReceiptModal receipt={receipt} onClose={() => setReceipt(null)} />
    </div>
  );
}
