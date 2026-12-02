"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import {
  CardSim,
  Cpu,
  Gift,
  Globe,
  HeartHandshake,
  KeyRound,
  LockKeyhole,
  Server,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  Ticket,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { CatalogIcon } from "@/lib/catalog";
import { COIN_META, type Coin } from "@/lib/coins";
import {
  CONNECT_BADGE,
  CONNECT_PRESETS,
  RELAY_KEYS,
  RELAY_LABEL,
  SITE_ITEM_MAX,
  SITE_URL_MAX,
  displayHost,
  normaliseSiteUrl,
  type ConnectPreset,
} from "@/lib/connect-sites";
import { FIAT_META, formatFiatMinor, minorToDecimalString, parseFiatMinor, sanitizeAmountInput, type Fiat } from "@/lib/fiat";
import { useQuote } from "@/lib/hooks";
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
import {
  BUYER_NAME_MAX,
  STATUS_META,
  type CheckoutCatalogItem,
  type CheckoutCoin,
  type CheckoutInfo,
  type CheckoutMerchant,
  type OrderPreview,
  type OrderView,
} from "@/lib/orders-shared";
import { useApp } from "./app-context";
import { useAuthGate } from "./auth-gate-modal";
import { FeeBreakdownList } from "./fee-breakdown";
import { CoinPicker, QuoteLine, QuoteReadyBadge } from "./form-parts";
import { GuestFlowSteps } from "./how-it-works";
import { usePrefs } from "./prefs";
import { useToast } from "./toast";
import { TrustBadge } from "./trust-badge";
import { Button, Card, Field, FilterPills, Pill, Segmented, Sheet, Skeleton, cx, inputClass } from "./ui";

// Build-time flag, declared in this module so the minifier drops local-only code (and its strings) from mainnet.
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

const ICONS: Record<CatalogIcon, LucideIcon> = {
  sparkles: Sparkles,
  key: KeyRound,
  ticket: Ticket,
  server: Server,
  globe: Globe,
  shield: ShieldCheck,
  sim: CardSim,
  gift: Gift,
  cpu: Cpu,
};

const FIAT_OPTIONS: { value: Fiat; label: string }[] = [
  { value: "INR", label: "₹ INR" },
  { value: "USD", label: "$ USD" },
  { value: "EUR", label: "€ EUR" },
];

type Tab = "merchants" | "connect";

/** What the buyer is about to order; the Settlement Breakdown prices it before anything is created. */
type CheckoutRequest =
  | { kind: "item"; itemId: string; fiat: Fiat; token: Coin }
  | { kind: "site"; siteUrl: string; siteName?: string; itemName: string; priceMinor: string; fiat: Fiat; token: Coin; relay: string };

function requestBody(r: CheckoutRequest): Record<string, string> {
  if (r.kind === "item") return { itemId: r.itemId, fiat: r.fiat, token: r.token };
  return {
    siteUrl: r.siteUrl,
    ...(r.siteName ? { siteName: r.siteName } : {}),
    itemName: r.itemName,
    priceMinor: r.priceMinor,
    fiat: r.fiat,
    token: r.token,
    relay: r.relay,
  };
}

const coinOff = (c: CheckoutCoin | undefined) => !!c && (c.allowed === false || !c.address);

/** Shown wherever a guest is about to deal with a sponsor. */
export function NonCustodialNotice({ className }: { className?: string }) {
  return (
    <div className={cx("flex gap-3 rounded-xl border border-bronze-400/25 bg-bronze-400/[0.06] p-4 text-sm leading-relaxed text-bronze-100", className)}>
      <ShieldCheck className="mt-0.5 size-5 shrink-0 text-bronze-300" aria-hidden />
      <p>
        <b className="font-semibold text-mist-50">Non-custodial.</b> Anchorium Pulse never collects, holds, converts or processes fiat money.
        You settle directly and privately with a verified peer sponsor using your order reference. Their crypto stays locked in an immutable
        on-chain escrow until they confirm your payment. Zero protocol fee: the only extra is your sponsor&apos;s convenience fee (₹5 under
        ₹500, ₹10 from ₹500), shown before you confirm and paid to them directly.
      </p>
    </div>
  );
}

function MerchantAvatar({ handle }: { handle: string }) {
  return (
    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-pulse-400/[0.14] text-base font-semibold text-pulse-200" aria-hidden>
      {handle.slice(0, 1).toUpperCase()}
    </span>
  );
}

function MerchantHeader({ merchant }: { merchant: CheckoutMerchant }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-merchant={merchant.key}>
      <MerchantAvatar handle={merchant.handle} />
      <div className="min-w-40 flex-1">
        <p className="truncate text-[15px] font-semibold text-mist-50">{merchant.handle}</p>
        <p className="truncate text-xs text-mist-400">{merchant.title}</p>
      </div>
      <div className="flex items-center gap-3">
        <TrustBadge score={merchant.trustScore} size="sm" />
        <Link
          href={`/pay/${encodeURIComponent(merchant.handle)}`}
          className="text-xs font-medium text-mist-400 underline-offset-2 hover:text-mist-100 hover:underline"
        >
          Profile
        </Link>
      </div>
    </div>
  );
}

function ItemCard({
  item,
  fiat,
  coin,
  status,
  onBuy,
}: {
  item: CheckoutCatalogItem;
  fiat: Fiat;
  coin: Coin;
  status: CheckoutCoin | undefined;
  onBuy: () => void;
}) {
  const Icon = ICONS[item.icon] ?? Sparkles;
  const onChain = item.tokenAmounts[coin];
  const price = item.price[fiat].formatted;
  const off = coinOff(status);
  return (
    <li className="flex flex-col rounded-2xl border border-white/[0.08] bg-ink-900 p-5" data-item={item.id}>
      <div className="flex items-start justify-between gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/[0.05] text-mist-300">
          <Icon className="size-5" strokeWidth={1.75} aria-hidden />
        </span>
        <Pill>{item.deliverable}</Pill>
      </div>
      <h3 className="mt-3 text-base font-semibold text-mist-50">{item.name}</h3>
      <p className="mt-1 flex-1 text-sm leading-relaxed text-mist-400">{item.tagline}</p>
      <p className="tabular mt-4 text-[28px] font-semibold tracking-tight text-mist-50">{price}</p>
      <p className="tabular mt-0.5 text-xs text-mist-400" data-testid="item-conversion">
        {onChain ? `${price} ≈ ${onChain.formatted}` : `No live ${COIN_META[coin].label} price right now`} · {item.usdValueFormatted}
      </p>
      <p className="mt-2 text-xs text-mist-500">Suggested: {item.recommended.map((c) => COIN_META[c].label).join(" · ")}</p>
      {off ? (
        <div className="mt-2">
          <QuoteReadyBadge />
        </div>
      ) : null}
      <Button variant="secondary" className="mt-4 h-auto! min-h-11 w-full py-2.5 text-center leading-snug" onClick={onBuy} disabled={!onChain || off}>
        <HeartHandshake className="size-4 shrink-0 text-pulse-300" aria-hidden /> No Crypto Wallet? Pay via Verified Peer Sponsor
      </Button>
    </li>
  );
}

function Unavailable({ info }: { info: CheckoutInfo }) {
  return (
    <div className="rounded-xl border border-ember-300/30 bg-ember-300/[0.08] p-4 text-sm text-ember-100">
      {info.unavailable ?? "The Demo Shop is unavailable right now."}
    </div>
  );
}

function SettleControls({ fiat, onFiat, coin, onCoin }: { fiat: Fiat; onFiat: (f: Fiat) => void; coin: Coin; onCoin: (c: Coin) => void }) {
  return (
    <div className="grid gap-4 lg:grid-cols-[auto_minmax(0,1fr)] lg:gap-6">
      <div>
        <p className="mb-1.5 text-xs font-medium text-mist-400">Price in</p>
        <Segmented label="Price in" value={fiat} onChange={onFiat} options={FIAT_OPTIONS} />
      </div>
      <div className="min-w-0">
        <p className="mb-1.5 text-xs font-medium text-mist-400">Sponsor settles on-chain in</p>
        <CoinPicker value={coin} onChange={onCoin} label="Sponsor settles on-chain in" />
      </div>
    </div>
  );
}

/** Tab A: the verified merchants' catalogues, filterable by merchant. */
function MerchantsPanel({
  data,
  fiat,
  setFiat,
  coin,
  setCoin,
  onBuy,
}: {
  data: CheckoutInfo | undefined;
  fiat: Fiat;
  setFiat: (f: Fiat) => void;
  coin: Coin;
  setCoin: (c: Coin) => void;
  onBuy: (r: CheckoutRequest) => void;
}) {
  const [filter, setFilter] = useState("all");
  const groups = (data?.merchants ?? [])
    .map((merchant) => ({ merchant, items: (data?.items ?? []).filter((i) => i.merchantKey === merchant.key) }))
    .filter((g) => g.items.length > 0);
  const active = groups.some((g) => g.merchant.key === filter) ? filter : "all";
  const shown = active === "all" ? groups : groups.filter((g) => g.merchant.key === active);
  const status = data?.coins.find((c) => c.coin === coin);

  return (
    <Card className="space-y-6">
      <SettleControls fiat={fiat} onFiat={setFiat} coin={coin} onCoin={setCoin} />
      {!data ? (
        <div className="grid gap-3 md:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-72 w-full rounded-2xl" />
          ))}
        </div>
      ) : !groups.length ? (
        <Unavailable info={data} />
      ) : (
        <>
          <div className="-mx-1 overflow-x-auto px-1 scrollbar-none">
            <FilterPills
              label="Filter by merchant"
              value={active}
              onChange={setFilter}
              className="w-max"
              options={[
                { value: "all", label: "All merchants", count: groups.reduce((n, g) => n + g.items.length, 0) },
                ...groups.map((g) => ({ value: g.merchant.key, label: g.merchant.handle, count: g.items.length })),
              ]}
            />
          </div>
          {shown.map((g) => (
            <section key={g.merchant.key} className="space-y-3" aria-label={`${g.merchant.handle} catalogue`}>
              <MerchantHeader merchant={g.merchant} />
              <ul className="grid gap-3 md:grid-cols-3">
                {g.items.map((item) => (
                  <ItemCard
                    key={item.id}
                    item={item}
                    fiat={fiat}
                    coin={coin}
                    status={status}
                    onBuy={() => onBuy({ kind: "item", itemId: item.id, fiat, token: coin })}
                  />
                ))}
              </ul>
            </section>
          ))}
          <p className="text-xs leading-relaxed text-mist-500">
            Prices are each merchant&apos;s list price. The on-chain amount is what your sponsor locks for the merchant at the live{" "}
            {COIN_META[coin].label} price{status?.priceSource ? ` (${status.priceSource})` : ""}. Anchorium Pulse charges zero protocol fee.
          </p>
        </>
      )}
    </Card>
  );
}

function PresetCard({ preset, fiat, active, onUse }: { preset: ConnectPreset; fiat: Fiat; active: boolean; onUse: () => void }) {
  const host = displayHost(new URL(preset.url).hostname);
  return (
    <li
      className={cx(
        "flex flex-col rounded-2xl border p-4 transition-colors duration-150",
        active ? "border-pulse-400/60 bg-pulse-400/[0.05]" : "border-white/[0.08] bg-ink-900",
      )}
      data-preset={preset.id}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[15px] font-semibold text-mist-50">{preset.name}</p>
          <p className="truncate text-xs text-mist-400">{host}</p>
        </div>
        <Globe className="size-5 shrink-0 text-mist-400" strokeWidth={1.75} aria-hidden />
      </div>
      <p className="mt-2 flex-1 text-[13px] leading-relaxed text-mist-300">{preset.category}</p>
      <div className="mt-3">
        <Pill>{CONNECT_BADGE}</Pill>
      </div>
      <p className="mt-3 text-xs text-mist-400">Accepts {preset.coins.map((c) => COIN_META[c].label).join(" · ")}</p>
      <p className="tabular mt-1 truncate text-xs text-mist-400">
        Example: {preset.itemName} · {formatFiatMinor(preset.price[fiat], fiat)}
      </p>
      <div className="mt-4 flex items-center gap-2">
        <Button size="sm" variant={active ? "primary" : "secondary"} onClick={onUse} aria-pressed={active}>
          {active ? "Selected" : "Use this site"}
        </Button>
        <a
          href={preset.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-9 items-center rounded-xl px-3 text-sm font-medium text-mist-300 transition-colors hover:bg-white/[0.04] hover:text-mist-50"
        >
          Visit Site ↗
        </a>
      </div>
    </li>
  );
}

/** Tab B: pay any crypto-only website through a verified settlement relay. */
function ConnectPanel({
  data,
  fiat,
  setFiat,
  coin,
  setCoin,
  onConnect,
}: {
  data: CheckoutInfo | undefined;
  fiat: Fiat;
  setFiat: (f: Fiat) => void;
  coin: Coin;
  setCoin: (c: Coin) => void;
  onConnect: (r: CheckoutRequest) => void;
}) {
  const { cfg } = useApp();
  const formRef = useRef<HTMLFormElement>(null);
  const [presetId, setPresetId] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [itemName, setItemName] = useState("");
  const [amount, setAmount] = useState("");
  const [relay, setRelay] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const merchants = data?.merchants ?? [];
  const relays = merchants.filter((m) => (RELAY_KEYS as readonly string[]).includes(m.key));
  const relayOptions = relays.length ? relays : merchants;
  const relayKey = relay && relayOptions.some((m) => m.key === relay) ? relay : (relayOptions[0]?.key ?? null);
  const preset = CONNECT_PRESETS.find((p) => p.id === presetId) ?? null;

  const parsed = normaliseSiteUrl(url);
  const minor = parseFiatMinor(amount);
  const nameChars = Array.from(itemName.trim()).length;
  const errors = {
    url: "error" in parsed ? parsed.error : null,
    item: !nameChars ? "Name the item or service you're buying." : nameChars > SITE_ITEM_MAX ? `Up to ${SITE_ITEM_MAX} characters.` : null,
    price: minor === null ? "Enter the price, for example 850." : null,
  };
  const status = data?.coins.find((c) => c.coin === coin);
  const off = coinOff(status);
  const quote = useQuote(minor ? { fiat, amount, token: coin, action: "pay" } : null);
  const show = (field: keyof typeof errors) => (submitted || (field === "url" && url.trim().length > 8) ? errors[field] : null);

  function applyPreset(p: ConnectPreset) {
    setPresetId(p.id);
    setUrl(p.url);
    setItemName(p.itemName);
    setAmount(minorToDecimalString(BigInt(p.price[fiat])));
    if (relayOptions.some((m) => m.key === p.relay)) setRelay(p.relay);
    if (!p.coins.includes(coin)) setCoin(p.coins[0]);
    setSubmitted(false);
    window.requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  function changeFiat(next: Fiat) {
    // Keep a preset's example price in step with the currency (a typed price is left alone).
    if (preset && amount === minorToDecimalString(BigInt(preset.price[fiat]))) setAmount(minorToDecimalString(BigInt(preset.price[next])));
    setFiat(next);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    if ("error" in parsed || errors.item || minor === null || !relayKey || off) return;
    const presetHost = preset ? new URL(preset.url).hostname.toLowerCase() : null;
    onConnect({
      kind: "site",
      siteUrl: parsed.url,
      siteName: preset && presetHost === parsed.host ? preset.name : undefined,
      itemName: itemName.trim(),
      priceMinor: minor.toString(),
      fiat,
      token: coin,
      relay: relayKey,
    });
  }

  return (
    <div className="space-y-5">
      <Card className="space-y-4">
        <div>
          <h2 className="text-base font-semibold text-mist-50">Pick a crypto-only website</h2>
          <p className="mt-1 text-sm leading-relaxed text-mist-400">
            These stores take crypto only, with no local bank rails. Choose one to fill the form, or paste any other https:// crypto checkout
            below.
          </p>
        </div>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {CONNECT_PRESETS.map((p) => (
            <PresetCard key={p.id} preset={p} fiat={fiat} active={presetId === p.id} onUse={() => applyPreset(p)} />
          ))}
        </ul>
        <p className="text-xs leading-relaxed text-mist-500">
          Presets are illustrative examples, not partners: Anchorium Pulse isn&apos;t affiliated with these websites, and prices, accepted coins
          and terms can change. Check them on each site.
        </p>
      </Card>

      <Card>
        <form ref={formRef} onSubmit={submit} noValidate className="scroll-mt-24 space-y-5" aria-labelledby="connect-title" data-testid="connect-form">
          <div>
            <h2 id="connect-title" className="flex items-center gap-2 text-base font-semibold text-mist-50">
              <Globe className="size-5 text-mist-400" strokeWidth={1.75} aria-hidden /> Connect Any Crypto Website
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-mist-400">
              A verified peer sponsor locks the crypto in escrow for a settlement relay; you pay the sponsor privately in ₹, $ or €.
            </p>
          </div>

          <Field label="Website address" htmlFor="site-url" hint={show("url") ? <span className="text-rose-300">{show("url")}</span> : "https:// only."}>
            <input
              id="site-url"
              type="url"
              inputMode="url"
              className={inputClass}
              placeholder="https://bitlaunch.io"
              value={url}
              maxLength={SITE_URL_MAX}
              onChange={(e) => setUrl(e.target.value)}
              autoComplete="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-invalid={!!show("url")}
            />
          </Field>

          <Field
            label="Item or service"
            htmlFor="site-item"
            aside={<span className={cx("tabular text-xs", nameChars > SITE_ITEM_MAX ? "text-rose-300" : "text-mist-500")}>{nameChars}/{SITE_ITEM_MAX}</span>}
            hint={show("item") ? <span className="text-rose-300">{show("item")}</span> : undefined}
          >
            <input
              id="site-item"
              className={inputClass}
              placeholder="Item name"
              value={itemName}
              maxLength={SITE_ITEM_MAX + 10}
              onChange={(e) => setItemName(e.target.value)}
              autoComplete="off"
              aria-invalid={!!show("item")}
            />
          </Field>

          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <Field label="Price" htmlFor="site-price" hint={show("price") ? <span className="text-rose-300">{show("price")}</span> : undefined}>
              <div className="relative">
                <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-sm text-mist-400" aria-hidden>
                  {FIAT_META[fiat].symbol}
                </span>
                <input
                  id="site-price"
                  inputMode="decimal"
                  className={cx(inputClass, "tabular pl-8")}
                  placeholder="Amount in ₹"
                  value={amount}
                  onChange={(e) => setAmount(sanitizeAmountInput(e.target.value))}
                  autoComplete="off"
                  aria-invalid={!!show("price")}
                />
              </div>
            </Field>
            <Segmented label="Price currency" value={fiat} onChange={changeFiat} options={FIAT_OPTIONS} />
          </div>

          <div>
            <p className="mb-1.5 text-xs font-medium text-mist-400">Sponsor settles on-chain in</p>
            <CoinPicker value={coin} onChange={setCoin} label="Sponsor settles on-chain in" />
          </div>
          <QuoteLine quote={quote.data} isFetching={quote.isFetching} error={quote.error} />

          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium text-mist-100">{RELAY_LABEL}</legend>
            {!data ? (
              <Skeleton className="h-14 w-full" />
            ) : !relayOptions.length ? (
              <Unavailable info={data} />
            ) : (
              <div role="radiogroup" aria-label="Demo Settlement Relay" className="grid gap-2 sm:grid-cols-2">
                {relayOptions.map((m) => {
                  const on = m.key === relayKey;
                  return (
                    <button
                      key={m.key}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      data-relay={m.key}
                      onClick={() => setRelay(m.key)}
                      className={cx(
                        "flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pulse-300/60",
                        on ? "border-pulse-400/60 bg-pulse-400/[0.07]" : "border-white/[0.08] bg-ink-950 hover:border-white/20",
                      )}
                    >
                      <MerchantAvatar handle={m.handle} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-mist-50">{m.handle}</span>
                        <span className="block truncate text-xs text-mist-400">{m.title}</span>
                      </span>
                      <TrustBadge score={m.trustScore} size="sm" />
                    </button>
                  );
                })}
              </div>
            )}
            <p className="text-xs leading-relaxed text-mist-500">
              {(!IS_MAINNET_BUILD && cfg.mode === "local")
                ? "Local demo: the relay is a test merchant on your Anvil chain, so nothing is bought on the external website."
                : "After the escrow is released, the relay completes the purchase on the website."}
            </p>
          </fieldset>

          {off && submitted ? (
            <p className="text-sm text-ember-200">{COIN_META[coin].label} isn&apos;t enabled on this hub yet. Pick another coin.</p>
          ) : null}
          <Button type="submit" size="lg" className="h-auto! min-h-12 w-full py-3 leading-snug" disabled={!relayOptions.length || off} data-testid="connect-pay">
            <HeartHandshake className="size-5 shrink-0" aria-hidden /> Connect &amp; Pay via Peer Sponsor
          </Button>
        </form>
      </Card>
    </div>
  );
}

/** The Settlement Breakdown: priced by the server, confirmed with Touch ID / PIN, and only then turned into an order. */
function BreakdownSheet({ request, onClose }: { request: CheckoutRequest | null; onClose: () => void }) {
  const { cfg } = useApp();
  const router = useRouter();
  const toast = useToast();
  const { authorize } = useAuthGate();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const body = useMemo(() => (request ? JSON.stringify(requestBody(request)) : null), [request]);
  const preview = useQuery({
    queryKey: ["order-preview", body],
    enabled: !!body,
    retry: 0,
    staleTime: 10_000,
    gcTime: 0,
    queryFn: async () => (await apiJson<{ ok: true; preview: OrderPreview }>("/api/orders/preview", { method: "POST", body: body ?? "{}" })).preview,
  });
  const p = preview.data;

  async function confirm() {
    if (!request || !p) return;
    setBusy(true);
    try {
      const site = p.site ? `${p.site.name} · ${displayHost(p.site.host)}` : null;
      const ok = await authorize({
        action: p.site ? "Connect & pay via peer sponsor" : "Guest Checkout order",
        recipient: `${p.merchant.handle}${p.site ? " (settlement relay)" : ""} · via a verified peer sponsor`,
        fiatTotal: p.breakdown.totalBuyerPayableFormatted,
        fiatDetail: `${p.breakdown.itemFormatted} item + ${p.breakdown.sponsorFeeFormatted} sponsor convenience fee · protocol fee ${p.breakdown.protocolFeeFormatted}`,
        coin: `${p.tokenAmountFormatted} · locked by your sponsor`,
        site,
      });
      if (!ok) {
        setBusy(false);
        return;
      }
      const res = await apiJson<{ order: OrderView; buyerKey: string }>("/api/orders", {
        method: "POST",
        body: JSON.stringify({
          ...requestBody(request),
          buyerName: name.trim() || undefined,
          confirmTotalMinor: p.breakdown.totalBuyerPayableFiatMinor,
        }),
      });
      saveBuyerOrder({ id: res.order.id, key: res.buyerKey, chainId: cfg.chainId, createdAt: Date.now() });
      router.push(`/order/${res.order.id}#k=${encodeURIComponent(res.buyerKey)}`);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) void preview.refetch();
      toast({ kind: "error", title: "Couldn't place the order", body: error instanceof Error ? error.message : String(error) });
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={!!request}
      onClose={busy ? () => undefined : onClose}
      title="Settlement breakdown"
      description="Every number before you confirm. Nothing is created until you do."
    >
      {preview.isPending ? (
        <div className="space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : preview.isError || !p ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-rose-400/30 bg-rose-400/[0.08] p-4 text-sm leading-relaxed text-rose-100" role="alert">
            {preview.error instanceof Error ? preview.error.message : "Couldn't price this order right now."}
          </div>
          {preview.error instanceof ApiError && preview.error.status === 409 ? <QuoteReadyBadge /> : null}
          <Button variant="secondary" className="w-full" onClick={onClose}>
            Back
          </Button>
        </div>
      ) : (
        <div className="space-y-5" data-testid="settlement-breakdown">
          <div className="rounded-xl border border-white/[0.08] bg-ink-950 p-4">
            {p.site ? (
              <p className="flex min-w-0 items-center gap-1.5 text-xs text-mist-400">
                <Globe className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
                <span className="shrink-0">Connected website</span>
                <a
                  href={p.site.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-w-0 truncate font-medium text-mist-200 underline-offset-2 hover:underline"
                >
                  {p.site.name} · {displayHost(p.site.host)} ↗
                </a>
              </p>
            ) : null}
            <p className={cx("text-base font-semibold text-mist-50", p.site && "mt-1.5")}>{p.item.name}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-mist-400">
              <span className="inline-flex items-center gap-1.5">
                <Store className="size-3.5" strokeWidth={1.75} aria-hidden />
                {p.site ? "Settlement relay" : "Sold by"} <b className="font-semibold text-mist-100">{p.merchant.handle}</b>
              </span>
              <TrustBadge score={p.merchant.trustScore} size="sm" />
            </div>
          </div>

          <FeeBreakdownList
            fees={p.breakdown}
            itemFormatted={p.breakdown.itemFormatted}
            itemCaption={`${p.breakdown.itemFormatted} ≈ ${p.tokenAmountFormatted} locked on-chain for ${p.merchant.handle} · ${p.usdValueFormatted}`}
          />

          <Field
            label="Display name (optional)"
            htmlFor="buyer-name"
            hint="Shown only to the sponsor who takes your order, so they can match your transfer."
            aside={<span className="tabular text-xs text-mist-500">{Array.from(name).length}/{BUYER_NAME_MAX}</span>}
          >
            <input
              id="buyer-name"
              className={inputClass}
              placeholder="Your name"
              value={name}
              maxLength={BUYER_NAME_MAX}
              onChange={(e) => setName(e.target.value)}
              autoComplete="nickname"
            />
          </Field>

          <details className="group rounded-xl border border-white/[0.08] bg-ink-950 p-4">
            <summary className="cursor-pointer text-[13px] font-medium text-mist-300">What happens next</summary>
            <div className="mt-3">
              <GuestFlowSteps
                order={{
                  item: p.item.name,
                  fiatText: `${p.breakdown.totalBuyerPayableFormatted} (${p.breakdown.itemFormatted} + ${p.breakdown.sponsorFeeFormatted} convenience fee)`,
                  tokenText: p.tokenAmountFormatted,
                  merchant: p.merchant.handle,
                }}
              />
            </div>
          </details>

          <NonCustodialNotice />
          <div className="space-y-2">
            <Button size="lg" className="w-full" loading={busy} onClick={() => void confirm()} data-testid="breakdown-confirm">
              <LockKeyhole className="size-4" aria-hidden /> Confirm with Touch ID / PIN
            </Button>
            <p className="text-center text-xs leading-relaxed text-mist-500">
              A local check on this device. You pay your sponsor {p.breakdown.totalBuyerPayableFormatted} only after their escrow is verified
              on-chain.
            </p>
          </div>
        </div>
      )}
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
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-white/[0.08] bg-ink-950 px-4 py-3 transition-colors hover:border-white/20"
            >
              <span className="font-mono text-sm font-semibold text-mist-50">{e.id}</span>
              <span className="min-w-0 flex-1 truncate text-sm text-mist-300">
                {order
                  ? `${order.site ? `${order.site.name} · ` : ""}${order.item.name} · ${order.fees?.totalBuyerPayableFormatted ?? order.fiatAmountFormatted}`
                  : error
                    ? "Status unavailable"
                    : "Loading…"}
              </span>
              {order ? <Pill tone={STATUS_META[order.status].tone}>{order.expired ? "Expired" : STATUS_META[order.status].label}</Pill> : null}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const TABS: { id: Tab; label: string; icon: LucideIcon }[] = [
  { id: "merchants", label: "Verified Merchants", icon: Store },
  { id: "connect", label: "Connect Any Crypto Website", icon: Globe },
];

/**
 * /checkout: Guest Checkout. Buy from the verified merchants' catalogues, or connect any crypto-only website, with no
 * crypto wallet: a verified peer sponsor locks the payment in on-chain escrow and the buyer settles with them privately.
 */
export function CheckoutView() {
  const { fiat, setFiat } = usePrefs();
  const [coin, setCoin] = useState<Coin>("USDT");
  const [tab, setTab] = useState<Tab>("merchants");
  const [request, setRequest] = useState<CheckoutRequest | null>(null);
  const [requestNo, setRequestNo] = useState(0);
  const info = useCheckoutInfo();
  const data = info.data;

  useEffect(() => {
    const fromHash = () => setTab(window.location.hash === "#connect" ? "connect" : "merchants");
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);

  function select(next: Tab) {
    setTab(next);
    window.history.replaceState(null, "", next === "connect" ? "#connect" : `${window.location.pathname}${window.location.search}`);
  }

  function review(r: CheckoutRequest) {
    setRequestNo((n) => n + 1);
    setRequest(r);
  }

  return (
    <div className="space-y-6">
      <section className="pt-2">
        <p className="flex items-center gap-2 text-[13px] text-mist-400">
          <ShoppingBag className="size-4" aria-hidden /> Demo Shop · Guest Checkout
        </p>
        <h1 className="mt-2 max-w-2xl text-balance text-3xl font-semibold tracking-tight text-mist-50 sm:text-[34px] sm:leading-tight">
          Pay crypto-only merchants, no crypto wallet needed
        </h1>
        <p className="mt-3 max-w-2xl text-pretty text-[15px] leading-relaxed text-mist-300">
          Shop verified merchants or connect any crypto checkout on the web. A verified peer sponsor locks the payment in on-chain escrow, you
          settle with them privately, and your order unlocks the moment the escrow is released.
        </p>
      </section>

      <div role="tablist" aria-label="Checkout type" className="flex flex-wrap gap-x-5 border-b border-white/[0.08]">
        {TABS.map(({ id, label, icon: Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              role="tab"
              type="button"
              id={`checkout-tab-${id}`}
              aria-selected={active}
              aria-controls={`checkout-panel-${id}`}
              data-tab={id}
              onClick={() => select(id)}
              className={cx(
                "relative -mb-px inline-flex h-11 items-center gap-2 whitespace-nowrap border-b-2 text-sm font-medium transition-colors duration-150",
                active ? "border-pulse-400 text-mist-50" : "border-transparent text-mist-400 hover:text-mist-100",
              )}
            >
              <Icon className={cx("hidden size-4 sm:block", active ? "text-pulse-300" : "text-mist-400")} strokeWidth={1.75} aria-hidden />
              {label}
            </button>
          );
        })}
      </div>

      <div role="tabpanel" id={`checkout-panel-${tab}`} aria-labelledby={`checkout-tab-${tab}`}>
        {info.isError ? <p className="mb-4 text-sm text-rose-300">Couldn&apos;t load the shop. Is the server running?</p> : null}
        {tab === "merchants" ? (
          <MerchantsPanel data={data} fiat={fiat} setFiat={setFiat} coin={coin} setCoin={setCoin} onBuy={review} />
        ) : (
          <ConnectPanel data={data} fiat={fiat} setFiat={setFiat} coin={coin} setCoin={setCoin} onConnect={review} />
        )}
      </div>

      <NonCustodialNotice />
      <MyOrders />
      <BreakdownSheet key={requestNo} request={request} onClose={() => setRequest(null)} />
    </div>
  );
}
