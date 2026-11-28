"use client";

import { BadgeCheck, Coins, LoaderCircle, Wallet, Zap } from "lucide-react";
import type { ReactNode } from "react";
import { FIAT_META, sanitizeAmountInput, type Fiat } from "@/lib/fiat";
import { shortAddress, utf8Bytes } from "@/lib/format";
import { useChainHealth, useMe, useSelfAccount, type Quote, type RecipientState } from "@/lib/hooks";
import { useApp } from "./app-context";
import { usePrefs } from "./prefs";
import { useUi } from "./providers";
import { Button, Field, Segmented, cx, inputClass } from "./ui";
import { SwitchChainButton } from "./wallet-button";

export function FiatAssetBar() {
  const { fiat, setFiat, asset, setAsset } = usePrefs();
  return (
    <div className="grid gap-2 @md:grid-cols-2">
      <Segmented
        label="Fiat currency"
        value={fiat}
        onChange={setFiat}
        options={[
          { value: "INR", label: "₹ INR" },
          { value: "USD", label: "$ USD" },
          { value: "EUR", label: "€ EUR" },
        ]}
      />
      <Segmented
        label="Asset"
        value={asset}
        onChange={setAsset}
        options={[
          { value: "NATIVE", label: (<><Zap className="size-4" aria-hidden /> 1-Click Native</>) },
          { value: "USDT", label: (<><Coins className="size-4" aria-hidden /> USDT</>) },
        ]}
      />
    </div>
  );
}

export function RecipientField({
  id,
  label = "Recipient",
  value,
  onChange,
  state,
  escrow,
}: {
  id: string;
  label?: string;
  value: string;
  onChange: (v: string) => void;
  state: RecipientState;
  escrow?: boolean;
}) {
  let hint: ReactNode;
  switch (state.status) {
    case "empty":
      hint = escrow
        ? "An opted-in Agent ID handle (chai.ai) or the payee's wallet address."
        : "An Agent ID handle that opted in (e.g. chai.ai), or their wallet address.";
      break;
    case "loading":
      hint = (
        <span className="inline-flex items-center gap-1.5">
          <LoaderCircle className="size-3 animate-spin" aria-hidden /> Checking…
        </span>
      );
      break;
    case "invalid":
    case "error":
      hint = <span className="text-rose-300">{state.message}</span>;
      break;
    case "inactive":
      hint = <span className="text-ember-200">This Agent ID has not activated an Anchorium Pulse profile.</span>;
      break;
    case "ok":
      hint = state.active ? (
        <span className="inline-flex flex-wrap items-center gap-1.5 text-pulse-200">
          <BadgeCheck className="size-3.5" aria-hidden />
          <b className="font-semibold">{state.handle ? `${state.handle}.ai` : shortAddress(state.address)}</b>· Verified Agent ID · Trust
          score {state.trust}
        </span>
      ) : (
        <span>
          Payee {shortAddress(state.address)} hasn&apos;t activated a profile. That&apos;s fine for escrow; the contract checks they hold an Agent
          ID.
        </span>
      );
      break;
  }
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <input
        id={id}
        className={cx(inputClass, state.status === "ok" && "border-pulse-400/40")}
        placeholder="chai.ai or 0x…"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
      />
    </Field>
  );
}

export function QuoteLine({ quote, isFetching, error }: { quote?: Quote; isFetching: boolean; error: Error | null }) {
  if (error) return <p className="text-xs text-rose-300">{error.message}</p>;
  if (!quote) return <p className="text-xs text-mist-500">{isFetching ? "Fetching live rate…" : "Enter an amount to see the live conversion."}</p>;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-mist-400">
      <span className="tabular text-sm font-medium text-mist-100">≈ {quote.tokenAmountFormatted}</span>
      <span>· {quote.usdValueFormatted}</span>
      {quote.fiat !== "USD" ? (
        <span>
          · 1 USD = {FIAT_META[quote.fiat].symbol}
          {quote.rates.fiatPerUsd.toFixed(quote.fiat === "EUR" ? 4 : 2)}
        </span>
      ) : null}
      {quote.rates.nativeUsd ? <span>· Native ${quote.rates.nativeUsd.toFixed(2)}</span> : null}
      {quote.rates.fallback ? <span className="text-ember-200">· offline fallback rate</span> : null}
      {isFetching ? <LoaderCircle className="size-3 animate-spin" aria-label="Refreshing rate" /> : null}
    </div>
  );
}

export function AmountField({
  id,
  label = "Amount",
  value,
  onChange,
  fiat,
  children,
}: {
  id: string;
  label?: string;
  value: string;
  onChange: (v: string) => void;
  fiat: Fiat;
  children?: ReactNode;
}) {
  const meta = FIAT_META[fiat];
  return (
    <Field label={label} htmlFor={id}>
      <div className="flex items-center rounded-xl border border-white/[0.12] bg-ink-950 transition-colors duration-150 hover:border-white/20 focus-within:border-pulse-400/70 focus-within:ring-2 focus-within:ring-pulse-400/15">
        <span className="pl-3.5 text-2xl font-normal text-mist-400" aria-hidden>
          {meta.symbol}
        </span>
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          className="tabular w-full min-w-0 bg-transparent px-2 py-2.5 text-[28px] font-semibold tracking-tight text-mist-50 outline-none placeholder:text-mist-500"
          placeholder="0"
          value={value}
          onChange={(e) => onChange(sanitizeAmountInput(e.target.value))}
          aria-describedby={`${id}-quote`}
        />
        <span className="pr-3.5 text-sm font-medium text-mist-400">{fiat}</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {meta.presets.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onChange(String(p))}
            className={cx(
              "tabular h-7 rounded-lg border px-2.5 text-xs font-medium transition-colors",
              value === String(p) ? "border-pulse-400/50 bg-pulse-400/[0.08] text-pulse-200" : "border-white/[0.12] text-mist-300 hover:border-white/20 hover:text-mist-50",
            )}
          >
            {meta.symbol}
            {p.toLocaleString(meta.locale)}
          </button>
        ))}
      </div>
      <div id={`${id}-quote`} className="mt-2">
        {children}
      </div>
    </Field>
  );
}

export function MemoField({ id, value, onChange, placeholder = "What's it for? (optional)" }: { id: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  const bytes = utf8Bytes(value);
  return (
    <Field
      label="Memo"
      htmlFor={id}
      aside={<span className={cx("tabular text-xs", bytes > 64 ? "text-rose-300" : "text-mist-500")}>{bytes}/64 bytes</span>}
      hint={bytes > 64 ? <span className="text-rose-300">Memos are stored on-chain and limited to 64 bytes.</span> : undefined}
    >
      <input id={id} className={inputClass} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" />
    </Field>
  );
}

/**
 * Wraps a primary action: asks to connect, switch network, or explains the Agent ID requirement first.
 * Copy-CLI buttons stay outside the gate so agents can always get the command.
 */
export function ActionGate({ children }: { children: ReactNode }) {
  const { cfg } = useApp();
  const me = useMe();
  const self = useSelfAccount();
  const health = useChainHealth();
  const { openConnect } = useUi();
  if (!cfg.hub || (health.data && (!health.data.reachable || !health.data.hubDeployed))) {
    return (
      <Button size="lg" className="w-full" disabled>
        {cfg.mode === "local" ? "Local chain not ready" : "Hub not configured"}
      </Button>
    );
  }
  if (!me.isConnected) {
    return (
      <Button size="lg" className="w-full" onClick={openConnect}>
        <Wallet className="size-5" aria-hidden /> Connect wallet to continue
      </Button>
    );
  }
  if (me.wrongChain) return <SwitchChainButton size="lg" className="w-full" />;
  if (self.data && !self.data.holder) {
    return (
      <div className="rounded-xl border border-rose-400/30 bg-rose-500/[0.08] p-4 text-sm text-rose-100">
        This wallet doesn&apos;t hold an Agent ID. Every Anchorium Pulse action is open to Agent ID holders only.
        {cfg.mode === "local" ? " Use one of the Anvil test accounts (they hold mock Agent IDs)." : ""}
      </div>
    );
  }
  return <>{children}</>;
}
