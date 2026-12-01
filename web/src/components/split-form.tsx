"use client";

import { ExternalLink, Minus, Plus, Split as SplitIcon, Terminal } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { parseEventLogs, type Address } from "viem";
import { agentPayHubAbi } from "@/lib/abi";
import { cliClipboardText } from "@/lib/cli-copy";
import { describeTxError } from "@/lib/errors";
import { formatFiatMinor, parseFiatMinor } from "@/lib/fiat";
import { shortAddress, utf8Bytes } from "@/lib/format";
import { chainDeadline, fetchQuote, txPhaseLabel, useMe, useQuote, useRecipient, useSelfAccount, useTxRunner } from "@/lib/hooks";
import { COIN_META, coinAddress } from "@/lib/coins";
import { hubCalldata, type TxStep } from "@/lib/hub-calls";
import { useApp } from "./app-context";
import { ActionGate, AmountField, MemoField, QuoteLine, RecipientField } from "./form-parts";
import { usePrefs } from "./prefs";
import { useToast } from "./toast";
import { Button, CopyButton, Field, Segmented, Sheet, useCopy } from "./ui";

const EXPIRY = [
  { value: "24h", label: "24 hours", seconds: 24 * 3600 },
  { value: "3d", label: "3 days", seconds: 3 * 86400 },
  { value: "7d", label: "7 days", seconds: 7 * 86400 },
] as const;
type ExpiryKey = (typeof EXPIRY)[number]["value"];

export function SplitForm() {
  const { cfg, publicClient } = useApp();
  const { fiat, asset, setFiat } = usePrefs();
  const me = useMe();
  const self = useSelfAccount();
  const toast = useToast();
  const { copy } = useCopy();
  const [collect, setCollect] = useState<"me" | "other">("me");
  const [other, setOther] = useState("");
  const [amount, setAmount] = useState("");
  const [people, setPeople] = useState(4);
  const [expiry, setExpiry] = useState<ExpiryKey>("3d");
  const [memo, setMemo] = useState("");
  const [created, setCreated] = useState<{ id: string; summary: string } | null>(null);
  const [origin, setOrigin] = useState(cfg.siteUrl ?? "");
  useEffect(() => {
    if (!cfg.siteUrl) setOrigin(window.location.origin);
  }, [cfg.siteUrl]);
  // "Split a chai" one-tap preset (/dashboard?preset=chai#split): ₹40 between 4.
  const presetDone = useRef(false);
  useEffect(() => {
    if (presetDone.current || new URLSearchParams(window.location.search).get("preset") !== "chai") return;
    presetDone.current = true;
    setFiat("INR");
    setAmount("40");
    setPeople(4);
    setMemo("Chai");
  }, [setFiat]);

  const otherRecipient = useRecipient(collect === "other" ? other : "");
  const myProfileActive = !!self.data?.profile.active;
  const recipientAddress: Address | null =
    collect === "me" ? (me.address && myProfileActive ? me.address : null) : otherRecipient.status === "ok" ? otherRecipient.address : null;
  const minor = parseFiatMinor(amount);
  const quote = useQuote(minor ? { fiat, amount, token: asset, action: "split", shares: people } : null);
  const tx = useTxRunner();
  const ready = !!recipientAddress && minor !== null && utf8Bytes(memo) <= 64;
  const share = minor ? (minor + BigInt(people) - 1n) / BigInt(people) : null;

  async function build(): Promise<{ steps: TxStep[]; summary: string } | null> {
    if (!recipientAddress || !cfg.hub) return null;
    const q = await fetchQuote({ fiat, amount, token: asset, action: "split", shares: people });
    const token = coinAddress(cfg.tokens, asset);
    if (!token) throw new Error(`${COIN_META[asset].label} isn't deployed on this chain yet.`);
    const seconds = EXPIRY.find((e) => e.value === expiry)?.seconds ?? 3 * 86400;
    const deadline = await chainDeadline(publicClient, seconds);
    return {
      summary: q.splitSummary ?? "",
      steps: [
        {
          label: "Create split bill",
          to: cfg.hub,
          data: hubCalldata.createSplitBill({
            recipient: recipientAddress,
            token,
            shareAmount: BigInt(q.tokenAmountWei),
            totalShares: people,
            deadline,
            fiatCurrency: q.fiatCurrencyHex,
            fiatShareMinor: BigInt(q.fiatAmountMinor),
            memo,
          }),
          value: 0n,
        },
      ],
    };
  }

  async function create() {
    try {
      const built = await build();
      if (!built) return;
      // Creating a split moves no funds (each share is paid, and confirmed, separately), so there's nothing to authorize yet.
      const result = await tx.run(built.steps, null);
      if (!result) return;
      const log = parseEventLogs({ abi: agentPayHubAbi, logs: result.receipt.logs, eventName: "SplitCreated" })[0];
      if (log) setCreated({ id: log.args.id.toString(), summary: built.summary });
      setAmount("");
      setMemo("");
    } catch (error) {
      toast({ kind: "error", title: "Couldn't create the split", body: describeTxError(error) });
    }
  }

  async function copyCli() {
    try {
      const built = await build();
      if (!built) return;
      await copy(cliClipboardText(cfg, built.steps, me.address));
      toast({ kind: "success", title: "baw CLI copied", body: "Creating a split moves no funds, so it's a single call with value 0." });
    } catch (error) {
      toast({ kind: "error", title: "Couldn't build the command", body: describeTxError(error) });
    }
  }

  const splitUrl = created ? `${origin}/split/${created.id}` : "";
  return (
    <div className="space-y-5">
      <Field label="Collect to">
        <Segmented
          label="Who receives the shares"
          value={collect}
          onChange={setCollect}
          options={[
            { value: "me", label: "Me" },
            { value: "other", label: "Someone else" },
          ]}
        />
      </Field>
      {collect === "me" ? (
        me.isConnected && self.data && !myProfileActive ? (
          <p className="rounded-xl border border-ember-300/30 bg-ember-300/[0.08] p-3 text-sm text-ember-100">
            To collect split shares, activate your profile first on the{" "}
            <Link href="/profile" className="font-semibold underline underline-offset-2">
              Profile
            </Link>{" "}
            page.
          </p>
        ) : me.address ? (
          <p className="text-xs text-mist-400">
            Shares go to {self.data?.handle ? `${self.data.handle}.ai` : shortAddress(me.address)} (you).
          </p>
        ) : null
      ) : (
        <RecipientField id="split-to" label="Recipient" value={other} onChange={setOther} state={otherRecipient} />
      )}
      <AmountField id="split-amount" label="Total bill" value={amount} onChange={setAmount} fiat={fiat}>
        <QuoteLine quote={minor ? quote.data : undefined} isFetching={quote.isFetching} error={minor ? quote.error : null} />
      </AmountField>
      <Field label="People paying a share" hint="Each person pays their share on-chain; the split closes itself when every share is in.">
        <div className="flex items-center gap-3">
          <Button variant="secondary" className="w-11 px-0!" onClick={() => setPeople((n) => Math.max(2, n - 1))} aria-label="Fewer people" disabled={people <= 2}>
            <Minus className="size-4" aria-hidden />
          </Button>
          <span className="tabular w-12 text-center text-2xl font-semibold text-mist-50" aria-live="polite">
            {people}
          </span>
          <Button variant="secondary" className="w-11 px-0!" onClick={() => setPeople((n) => Math.min(50, n + 1))} aria-label="More people" disabled={people >= 50}>
            <Plus className="size-4" aria-hidden />
          </Button>
          <p className="tabular ml-auto text-right text-sm font-semibold text-mist-100">
            {minor && share ? `${formatFiatMinor(minor, fiat)} ÷ ${people} = ${formatFiatMinor(share, fiat)} each` : `÷ ${people} people`}
          </p>
        </div>
      </Field>
      <Field label="Expires in">
        <Segmented label="Split expiry" value={expiry} onChange={setExpiry} options={EXPIRY.map((e) => ({ value: e.value, label: e.label }))} />
      </Field>
      <MemoField id="split-memo" value={memo} onChange={setMemo} placeholder="e.g. Friday dinner at Toit" />
      <div className="grid gap-2 @md:grid-cols-[1fr_auto]">
        <ActionGate>
          <Button size="lg" className="w-full" onClick={() => void create()} disabled={!ready} loading={tx.busy}>
            {tx.busy ? txPhaseLabel(tx.state) : (<><SplitIcon className="size-5" aria-hidden /> Create split &amp; get link</>)}
          </Button>
        </ActionGate>
        <Button variant="secondary" size="lg" onClick={() => void copyCli()} disabled={!ready}>
          <Terminal className="size-5" aria-hidden /> Copy baw CLI
        </Button>
      </div>
      <Sheet open={!!created} onClose={() => setCreated(null)} title={`Split #${created?.id ?? ""} created`} description={created?.summary}>
        <div className="space-y-3">
          <p className="text-sm text-mist-300">Send this link to everyone who owes a share. They pay in one tap from their own Agent ID wallet.</p>
          <div className="rounded-xl border border-white/[0.08] bg-ink-950 p-3 font-mono text-sm break-all text-mist-100">{splitUrl}</div>
          <div className="grid grid-cols-2 gap-2">
            <a
              href={`https://wa.me/?text=${encodeURIComponent(`Chip in for ${created?.summary ?? "our bill"}: ${splitUrl}`)}`}
              target="_blank"
              rel="noreferrer"
              className="col-span-2 inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-pulse-400 text-sm font-medium text-ink-950 hover:bg-pulse-300"
            >
              Share on WhatsApp
            </a>
            <CopyButton text={splitUrl} label="Copy Split Link" size="md" />
            <Link
              href={created ? `/split/${created.id}` : "/"}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-white/[0.12] text-sm font-medium text-mist-50 transition-colors hover:border-white/20 hover:bg-white/[0.04]"
            >
              Open split <ExternalLink className="size-4" aria-hidden />
            </Link>
          </div>
        </div>
      </Sheet>
    </div>
  );
}
