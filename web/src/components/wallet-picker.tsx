"use client";

import { ArrowUpRight, Loader2, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { useConnectors, type Connector } from "wagmi";
import { isAnvilConnector } from "@/lib/wagmi";
import { cx } from "./ui";

/**
 * Every wallet this browser can use, in one list:
 * - extension wallets that announce themselves (EIP-6963): MetaMask, Brave Wallet, OKX, Rabby, Coinbase, Trust,
 *   Binance Web3 Wallet, Phantom (EVM) and any other;
 * - the single injected provider inside a wallet app's own browser (Binance Wallet, MetaMask, Trust, OKX mobile…);
 * - when there is none (a plain phone browser): deep links that reopen this page inside a wallet app.
 * Used by /login, the dashboard and the connect sheet, so every place accepts the same wallets.
 */

/** Browser wallets usable right now. The generic "injected" entry only counts when window.ethereum really exists. */
export function useBrowserWallets(): { wallets: Connector[]; ready: boolean } {
  const connectors = useConnectors();
  const [hasInjected, setHasInjected] = useState<boolean | null>(null);
  useEffect(() => {
    setHasInjected(typeof (window as { ethereum?: unknown }).ethereum !== "undefined");
  }, []);
  const discovered = connectors.filter((c) => !isAnvilConnector(c.id) && c.id !== "injected");
  const generic = connectors.find((c) => c.id === "injected");
  const wallets = discovered.length ? discovered : generic && hasInjected ? [generic] : [];
  return { wallets, ready: hasInjected !== null };
}

/** Links that reopen `href` inside a wallet app's built-in browser. */
export function walletDeepLinks(href: string) {
  const bare = href.replace(/^https?:\/\//, "");
  return [
    { name: "MetaMask", href: `https://metamask.app.link/dapp/${bare}` },
    { name: "Trust Wallet", href: `https://link.trustwallet.com/open_url?coin_id=20000714&url=${encodeURIComponent(href)}` },
    { name: "Coinbase Wallet", href: `https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(href)}` },
  ];
}

type Props = {
  onPick: (connector: Connector) => void;
  /** uid of the wallet being connected, and the status line to show under it. */
  busy?: { uid: string; text: string } | null;
  disabled?: boolean;
  /** Second line under each wallet name. */
  hint?: string;
};

export function WalletPicker({ onPick, busy, disabled, hint = "Free, no transaction" }: Props) {
  const { wallets, ready } = useBrowserWallets();
  const [href, setHref] = useState("");
  useEffect(() => setHref(window.location.href), []);

  if (!ready) return <div className="h-14 animate-pulse rounded-xl bg-white/[0.04]" aria-hidden />;

  if (!wallets.length) {
    return (
      <div className="rounded-xl border border-white/[0.08] bg-ink-950/60 p-4 text-sm leading-relaxed text-mist-300">
        <p>
          No wallet in this browser. Open this page inside your wallet app: in <span className="text-mist-50">Binance Wallet</span> or{" "}
          <span className="text-mist-50">OKX</span>, paste the link into its Discover / browser tab; in <span className="text-mist-50">Brave</span>,
          the wallet is built in. Or tap one of these:
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {walletDeepLinks(href).map((w) => (
            <a
              key={w.name}
              href={w.href}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-white/[0.12] px-4 text-[13px] font-medium text-mist-50 transition-colors hover:border-pulse-400/50"
            >
              {w.name} <ArrowUpRight className="size-3.5" aria-hidden />
            </a>
          ))}
        </div>
        <p className="mt-3 text-[12.5px] text-mist-500">On a computer, install any wallet extension (MetaMask, Rabby, OKX…) and reload.</p>
      </div>
    );
  }

  return (
    <ul className="grid gap-2">
      {wallets.map((c) => {
        const mine = busy?.uid === c.uid;
        return (
          <li key={c.uid}>
            <button
              type="button"
              disabled={disabled || !!busy}
              onClick={() => onPick(c)}
              className={cx(
                "flex h-14 w-full items-center gap-3 rounded-xl border border-white/[0.1] bg-ink-900 px-3.5 text-left transition-colors hover:border-pulse-400/50 hover:bg-white/[0.03] disabled:cursor-not-allowed",
                busy && !mine && "opacity-50",
                mine && "border-pulse-400/60",
              )}
            >
              <span className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-lg bg-ink-800">
                {c.icon ? <img src={c.icon} alt="" className="size-6" /> : <Wallet className="size-5 text-mist-300" aria-hidden />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium text-mist-50">{c.id === "injected" ? "Wallet in this browser" : c.name}</span>
                <span className="block truncate text-xs text-mist-400">{mine ? busy?.text : hint}</span>
              </span>
              {mine ? <Loader2 className="size-4 animate-spin text-pulse-300" aria-hidden /> : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
