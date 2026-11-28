"use client";

import { useQueries } from "@tanstack/react-query";
import { ArrowRight, Coins, HeartHandshake, KeyRound, ShieldCheck, ShoppingBag, Sparkles, Ticket, Zap } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { Fiat } from "@/lib/fiat";
import type { TokenKind } from "@/lib/hub-calls";
import {
  ApiError,
  apiJson,
  fetchOrder,
  forgetBuyerOrder,
  listBuyerOrders,
  saveBuyerOrder,
  useCheckoutInfo,
  type BuyerEntry,
} from "@/lib/orders-client";
import { BUYER_NAME_MAX, STATUS_META, type CheckoutCatalogItem, type CheckoutInfo, type OrderView } from "@/lib/orders-shared";
import { useApp } from "./app-context";
import { GuestFlowSteps } from "./how-it-works";
import { usePrefs } from "./prefs";
import { useToast } from "./toast";
import { TrustBadge } from "./trust-badge";
import { Button, Card, Field, Pill, Segmented, Sheet, Skeleton, cx, inputClass } from "./ui";

const ICONS = { sparkles: Sparkles, key: KeyRound, ticket: Ticket } as const;

/** Shown wherever a guest is about to deal with a sponsor. */
export function NonCustodialNotice({ className }: { className?: string }) {
  return (
    <div className={cx("flex gap-3 rounded-2xl border border-bronze-400/25 bg-bronze-400/[0.06] p-4 text-sm leading-relaxed text-bronze-100", className)}>
      <ShieldCheck className="mt-0.5 size-5 shrink-0 text-bronze-300" aria-hidden />
      <p>
        <b className="font-semibold text-mist-50">Non-custodial.</b> Anchorium Pulse never collects, holds, converts or processes fiat money.
        You settle directly and privately with a verified peer sponsor using your order reference. Their crypto stays locked in an immutable
        on-chain escrow until they confirm your payment. No fees.
      </p>
    </div>
  );
}

function MerchantStrip({ info }: { info: CheckoutInfo | undefined }) {
  if (!info) return <Skeleton className="h-14 w-full" />;
  if (!info.merchant) {
    return (
      <div className="rounded-2xl border border-ember-300/30 bg-ember-300/10 p-4 text-sm text-ember-100">
        {info.unavailable ?? "The Demo Shop is unavailable right now."}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-white/[0.07] bg-ink-950/50 px-4 py-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-pulse-400 to-bronze-400 text-base font-extrabold text-ink-950">
        {info.merchant.handle.slice(0, 1).toUpperCase()}
      </span>
      <div className="min-w-0">
        <p className="text-xs text-mist-400">Sold by</p>
        <p className="truncate text-sm font-semibold text-mist-50">{info.merchant.handle}</p>
      </div>
      <TrustBadge score={info.merchant.trustScore} size="sm" />
      <Link href={`/pay/${encodeURIComponent(info.merchant.handle)}`} className="ml-auto text-xs font-medium text-mist-400 underline-offset-2 hover:text-mist-100 hover:underline">
        Merchant profile
      </Link>
    </div>
  );
}

function ItemCard({
  item,
  fiat,
  token,
  disabled,
  onBuy,
}: {
  item: CheckoutCatalogItem;
  fiat: Fiat;
  token: TokenKind;
  disabled: boolean;
  onBuy: () => void;
}) {
  const Icon = ICONS[item.icon];
  const onChain = item.tokenAmounts[token];
  return (
    <li className="flex flex-col rounded-3xl border border-white/[0.07] bg-ink-900/85 p-5">
      <div className="flex items-start justify-between gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-pulse-400/10 text-pulse-300">
          <Icon className="size-5" aria-hidden />
        </span>
        <Pill>{item.deliverable}</Pill>
      </div>
      <h3 className="mt-3 text-base font-semibold text-mist-50">{item.name}</h3>
      <p className="mt-1 flex-1 text-sm leading-relaxed text-mist-400">{item.tagline}</p>
      <p className="tabular mt-4 text-3xl font-extrabold tracking-tight text-mist-50">{item.price[fiat].formatted}</p>
      <p className="tabular mt-0.5 text-xs text-mist-400">
        {onChain ? `${onChain.formatted} on-chain` : `${token === "NATIVE" ? "Native" : "USDT"} price unavailable`} · {item.usdValueFormatted}
      </p>
      <Button className="mt-4 h-auto! min-h-11 w-full py-2.5 text-center leading-snug" onClick={onBuy} disabled={disabled || !onChain}>
        <HeartHandshake className="size-4 shrink-0" aria-hidden /> No Crypto Wallet? Pay via Verified Peer Sponsor
      </Button>
    </li>
  );
}

function GuestCheckoutSheet({
  item,
  fiat,
  token,
  merchant,
  onClose,
}: {
  item: CheckoutCatalogItem | null;
  fiat: Fiat;
  token: TokenKind;
  merchant: CheckoutInfo["merchant"];
  onClose: () => void;
}) {
  const { cfg } = useApp();
  const router = useRouter();
  const toast = useToast();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (item) setBusy(false);
  }, [item]);
  const onChain = item?.tokenAmounts[token] ?? null;

  async function placeOrder() {
    if (!item) return;
    setBusy(true);
    try {
      const res = await apiJson<{ order: OrderView; buyerKey: string }>("/api/orders", {
        method: "POST",
        body: JSON.stringify({ itemId: item.id, fiat, token, buyerName: name.trim() || undefined }),
      });
      saveBuyerOrder({ id: res.order.id, key: res.buyerKey, chainId: cfg.chainId, createdAt: Date.now() });
      router.push(`/order/${res.order.id}#k=${encodeURIComponent(res.buyerKey)}`);
    } catch (error) {
      toast({ kind: "error", title: "Couldn't place the order", body: error instanceof Error ? error.message : String(error) });
      setBusy(false);
    }
  }

  return (
    <Sheet open={!!item} onClose={onClose} title="Guest Checkout" description="No crypto wallet needed. A verified peer sponsor pays the merchant on-chain.">
      {item ? (
        <div className="space-y-5">
          <dl className="divide-y divide-white/[0.06] rounded-2xl border border-white/[0.07] bg-ink-950/50 text-sm">
            {[
              ["Item", item.name],
              ["You pay your sponsor", item.price[fiat].formatted],
              ["Merchant receives on-chain", onChain ? `${onChain.formatted} (${item.usdValueFormatted})` : "Unavailable"],
              ["Merchant", merchant?.handle ?? "Unavailable"],
            ].map(([k, v]) => (
              <div key={k} className="flex items-center justify-between gap-4 px-4 py-2.5">
                <dt className="text-mist-400">{k}</dt>
                <dd className="tabular text-right font-semibold text-mist-50">{v}</dd>
              </div>
            ))}
          </dl>
          <Field
            label="Display name (optional)"
            htmlFor="buyer-name"
            hint="Shown only to the sponsor who takes your order, so they can match your transfer."
            aside={<span className="tabular text-xs text-mist-500">{Array.from(name).length}/{BUYER_NAME_MAX}</span>}
          >
            <input
              id="buyer-name"
              className={inputClass}
              placeholder="Rohan"
              value={name}
              maxLength={BUYER_NAME_MAX}
              onChange={(e) => setName(e.target.value)}
              autoComplete="nickname"
            />
          </Field>
          <div className="rounded-2xl border border-white/[0.07] bg-ink-950/40 p-4">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-mist-400">What happens next</p>
            <GuestFlowSteps
              order={{
                item: item.name,
                fiatText: item.price[fiat].formatted,
                tokenText: onChain?.formatted ?? (token === "NATIVE" ? "Native" : "USDT"),
                merchant: merchant?.handle ?? "the merchant",
              }}
            />
          </div>
          <NonCustodialNotice />
          <Button size="lg" className="w-full" loading={busy} disabled={!merchant || !onChain} onClick={() => void placeOrder()}>
            Place order &amp; find a sponsor <ArrowRight className="size-4" aria-hidden />
          </Button>
        </div>
      ) : null}
    </Sheet>
  );
}

function MyOrders() {
  const { cfg } = useApp();
  const [entries, setEntries] = useState<BuyerEntry[]>([]);
  useEffect(() => setEntries(listBuyerOrders(cfg.chainId).slice(0, 6)), [cfg.chainId]);
  const results = useQueries({
    queries: entries.map((e) => ({
      queryKey: ["order", e.id, e.key],
      queryFn: () => fetchOrder(e.id, e.key),
      refetchInterval: 10_000,
      retry: 0,
    })),
  });
  useEffect(() => {
    results.forEach((r, i) => {
      if (r.error instanceof ApiError && r.error.status === 404 && entries[i]) forgetBuyerOrder(entries[i].id, cfg.chainId);
    });
  }, [results, entries, cfg.chainId]);
  const rows = entries
    .map((e, i) => ({ e, order: results[i]?.data, error: results[i]?.error }))
    .filter((r) => !(r.error instanceof ApiError && r.error.status === 404));
  if (!rows.length) return null;
  return (
    <Card className="space-y-3">
      <h2 className="text-sm font-semibold text-mist-50">Your orders on this device</h2>
      <ul className="space-y-2">
        {rows.map(({ e, order, error }) => (
          <li key={e.id}>
            <Link
              href={`/order/${e.id}`}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-white/[0.07] bg-ink-950/50 px-4 py-3 transition hover:border-pulse-400/40"
            >
              <span className="font-mono text-sm font-semibold text-mist-50">{e.id}</span>
              <span className="min-w-0 flex-1 truncate text-sm text-mist-300">
                {order ? `${order.item.name} · ${order.fiatAmountFormatted}` : error ? "Status unavailable" : "Loading…"}
              </span>
              {order ? <Pill tone={STATUS_META[order.status].tone}>{order.expired ? "Expired" : STATUS_META[order.status].label}</Pill> : null}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** /checkout: the Demo Shop. A guest buys a digital item from an opted-in merchant without any crypto wallet. */
export function CheckoutView() {
  const { fiat, setFiat } = usePrefs();
  const [token, setToken] = useState<TokenKind>("USDT");
  const [selected, setSelected] = useState<CheckoutCatalogItem | null>(null);
  const info = useCheckoutInfo();
  const data = info.data;

  return (
    <div className="space-y-6">
      <section className="pt-2">
        <Pill tone="sky">
          <ShoppingBag className="size-3.5" aria-hidden /> Demo Shop · Guest Checkout
        </Pill>
        <h1 className="mt-3 max-w-2xl text-3xl font-extrabold tracking-tight text-mist-50 sm:text-4xl">
          Buy from a verified Agent ID,{" "}
          <span className="bg-gradient-to-r from-pulse-300 to-bronze-300 bg-clip-text text-transparent">no crypto wallet needed</span>
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-mist-300 sm:text-base">
          A verified peer sponsor locks the payment in on-chain escrow for the merchant. You settle with the sponsor privately, and your item
          unlocks the moment the escrow is released.
        </p>
      </section>

      <Card className="space-y-4">
        <MerchantStrip info={data} />
        <div className="grid gap-2 sm:grid-cols-2">
          <Segmented
            label="Price in"
            value={fiat}
            onChange={setFiat}
            options={[
              { value: "INR", label: "₹ INR" },
              { value: "USD", label: "$ USD" },
              { value: "EUR", label: "€ EUR" },
            ]}
          />
          <Segmented
            label="Merchant is paid in"
            value={token}
            onChange={setToken}
            options={[
              { value: "USDT", label: (<><Coins className="size-4" aria-hidden /> USDT</>) },
              { value: "NATIVE", label: (<><Zap className="size-4" aria-hidden /> Native</>) },
            ]}
          />
        </div>
        {info.isError ? <p className="text-sm text-rose-300">Couldn&apos;t load the shop. Is the server running?</p> : null}
        {data ? (
          <ul className="grid gap-3 md:grid-cols-3">
            {data.items.map((item) => (
              <ItemCard key={item.id} item={item} fiat={fiat} token={token} disabled={!data.merchant} onBuy={() => setSelected(item)} />
            ))}
          </ul>
        ) : (
          <div className="grid gap-3 md:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-72 w-full rounded-3xl" />
            ))}
          </div>
        )}
        <p className="text-xs leading-relaxed text-mist-500">
          Prices are the merchant&apos;s list prices. The on-chain amount is what the sponsor locks for the merchant:{" "}
          {data?.nativeUsd ? `Native at $${data.nativeUsd.toFixed(2)} (${data.priceSource})` : "USDT at $1"}. Zero protocol fees.
        </p>
      </Card>

      <NonCustodialNotice />
      <MyOrders />
      <GuestCheckoutSheet item={selected} fiat={fiat} token={token} merchant={data?.merchant ?? null} onClose={() => setSelected(null)} />
    </div>
  );
}
