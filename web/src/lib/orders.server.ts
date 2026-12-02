import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { getAddress, isAddress, parseEventLogs, type Address, type Hex } from "viem";
import { agentPayHubAbi } from "./abi";
import { agentIdAbi } from "./agent-id-abi";
import { CATALOG, DEFAULT_SHOP_MERCHANT, MERCHANT_PROFILES, findItem, merchantKey, type CatalogItem } from "./catalog";
import { getPublicClient, isTokenAllowed, resolveOptedIn, type PublicProfile } from "./chain.server";
import { coinAllowlist, getCoinStatus, priceUsable } from "./coins.server";
import { COINS, COIN_META, coinAddress, coinAmountText, isCoin, parseCoin, type Coin } from "./coins";
import type { AppConfig } from "./config-types";
import { displayHost, normaliseSiteUrl, RELAY_KEYS, SITE_ITEM_MAX, SITE_NAME_MAX } from "./connect-sites";
import { buildFeeBreakdown, inrMinorTo, sponsorFeeInrMinor, TAX_NOTE, toInrMinor, type FeeBreakdown } from "./fees";
import { FIATS, fiatMinorToUsdE8, fiatToHex, formatFiatMinor, formatUsd, isFiat, usdE8ToNumber, usdE8ToWei, type Fiat } from "./fiat";
import { sameAddress, shortAddress, shortHash } from "./format";
import {
  countOrderRecords,
  DuplicateEscrowError,
  getOrderRecord,
  insertOrderRecord,
  listOrderRecords,
  purgeStaleOrders,
  updateOrderRecord,
  type OrderRecord,
  type OrderScope,
} from "./orderStore";
import {
  BUYER_NAME_MAX,
  BUYER_REF_MAX,
  OPEN_ORDER_TTL_MS,
  ORDER_ID_RE,
  ORDER_MEMO_PREFIX,
  PAYOUT_NOTE_MAX,
  SPONSOR_ACCESS_DAYS,
  bindMessage,
  cleanText,
  isLocked,
  isTerminal,
  orderMemo,
  sponsorAccessMessage,
  type CheckoutCatalogItem,
  type CheckoutInfo,
  type CheckoutMerchant,
  type DeskResponse,
  type OrderPreview,
  type OrderView,
} from "./orders-shared";
import { estimateNetworkFee, getCoinPrices, getFxRates } from "./pricing.server";

// Build-time flag, declared in this module so the minifier drops local-only code (and its strings) from mainnet.
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

/**
 * Guest Checkout domain logic. The chain is the source of truth: an order only moves to ESCROW_LOCKED, COMPLETED,
 * REFUNDED or CANCELLED after AgentPayHub.getEscrow (and the escrow's own transaction) confirm it. Client-reported
 * status is never trusted. No fiat ever touches this server: the buyer and the sponsor settle privately.
 */
export type ApiResult = { status: number; body: Record<string, unknown> };

const ok = (body: Record<string, unknown>, status = 200): ApiResult => ({ status, body: { ok: true, ...body } });
const fail = (status: number, error: string): ApiResult => ({ status, body: { ok: false, error } });
const RECENT_MS = 24 * 3600 * 1000;
const MAX_OPEN_ORDERS = 300;

function chainDown(cfg: AppConfig): string {
  return !IS_MAINNET_BUILD && cfg.mode === "local"
    ? "Can't reach the local chain. Is Anvil running, with ./contracts/script/local-dev.sh deployed?"
    : "Can't reach the chain right now. Please try again shortly.";
}

function asObject(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

function deployBlock(cfg: AppConfig): bigint {
  return /^\d+$/.test(cfg.deployBlock) ? BigInt(cfg.deployBlock) : 0n;
}

function isExpired(o: OrderRecord, now = Date.now()): boolean {
  return o.status === "OPEN" && now - o.createdAt > OPEN_ORDER_TTL_MS;
}

const LOCKED_STATUSES = ["ESCROW_LOCKED", "PAYMENT_REPORTED"] as const;
const scopeOf = (r: OrderRecord): OrderScope => ({ chainId: r.chainId, instance: r.instance });

// ───────────────────────────── chain identity ─────────────────────────────

const instanceCache = new Map<string, { value: string; at: number }>();

/**
 * chainId + hub + hash of the hub's deploy block. A restarted Anvil redeploys the hub at the same address, so the
 * block hash is what tells a fresh local chain apart; orders from an older chain are never shown or matched.
 */
async function chainInstance(cfg: AppConfig): Promise<string> {
  const hub = cfg.hub as Address;
  const key = `${cfg.chainId}:${hub}:${cfg.deployBlock}`;
  const hit = instanceCache.get(key);
  if (hit && Date.now() - hit.at < 5_000) return hit.value;
  const block = await getPublicClient(cfg).getBlock({ blockNumber: deployBlock(cfg) });
  const value = `${cfg.chainId}:${hub.toLowerCase()}:${block.hash}`;
  instanceCache.set(key, { value, at: Date.now() });
  return value;
}

async function chainNowSec(cfg: AppConfig): Promise<number> {
  const block = await getPublicClient(cfg).getBlock({ blockTag: "latest" });
  return Math.max(Math.floor(Date.now() / 1000), Number(block.timestamp));
}

/** Event scan from the deploy block, retried over the most recent 50k blocks for range-limited public RPCs. */
async function scanLogs<T>(cfg: AppConfig, load: (fromBlock: bigint) => Promise<T[]>): Promise<T[]> {
  try {
    return await load(deployBlock(cfg));
  } catch {
    const latest = await getPublicClient(cfg).getBlockNumber();
    return load(latest > 49_999n ? latest - 49_999n : 0n);
  }
}

// ───────────────────────────── keys + signatures ─────────────────────────────

const newKey = () => randomBytes(24).toString("base64url");
const hashKey = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");

function keyMatches(hash: string | undefined, key: string | null): boolean {
  if (!hash || !key || key.length > 200) return false;
  const a = Buffer.from(hash, "hex");
  const b = Buffer.from(hashKey(key), "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

const UNLOCK_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** Licence-style code for the digital item, revealed to the buyer only after the on-chain release. */
function newUnlockCode(): string {
  const chars = Array.from(randomBytes(12), (b) => UNLOCK_ALPHABET[b % UNLOCK_ALPHABET.length]);
  return `PULSE-${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8).join("")}`;
}

/** Random "AP-1234" candidates, widening to 5 and 6 digits if shorter ids keep colliding. */
function candidateOrderIds(): string[] {
  return [4, 5, 6].flatMap((digits) => {
    const lo = 10 ** (digits - 1);
    return Array.from({ length: 25 }, () => `AP-${randomInt(lo, lo * 10)}`);
  });
}

const verifiedAccess = new Map<string, number>();

/** Wallet that signed a still-valid Sponsor Desk access message (x-sponsor-* headers), or null. */
async function verifySponsorAuth(cfg: AppConfig, h: Headers): Promise<Address | null> {
  const address = h.get("x-sponsor-address");
  const expires = h.get("x-sponsor-expires");
  const signature = h.get("x-sponsor-signature");
  if (!address || !isAddress(address) || !expires || !signature || !/^0x[0-9a-fA-F]{130,4000}$/.test(signature)) return null;
  const exp = Date.parse(expires);
  if (!Number.isFinite(exp) || exp < Date.now() || exp > Date.now() + (SPONSOR_ACCESS_DAYS + 1) * 86_400_000) return null;
  const cacheKey = `${cfg.chainId}:${address.toLowerCase()}:${expires}:${signature.toLowerCase()}`;
  if (verifiedAccess.has(cacheKey)) return getAddress(address);
  let valid = false;
  try {
    valid = await getPublicClient(cfg).verifyMessage({
      address: getAddress(address),
      message: sponsorAccessMessage(address, expires),
      signature: signature as Hex,
    });
  } catch {
    valid = false;
  }
  if (!valid) return null;
  if (verifiedAccess.size > 1_000) verifiedAccess.clear();
  verifiedAccess.set(cacheKey, exp);
  return getAddress(address);
}

async function accessFor(cfg: AppConfig, record: OrderRecord, h: Headers): Promise<OrderView["access"]> {
  if (keyMatches(record.buyerKeyHash, h.get("x-buyer-key"))) return "buyer";
  if (record.escrow) {
    const sponsor = await verifySponsorAuth(cfg, h);
    if (sponsor && sameAddress(sponsor, record.escrow.sponsorAddress)) return "sponsor";
  }
  return "public";
}

// ───────────────────────────── marketplace + pricing ─────────────────────────────

type MarketMerchant = { key: string; profile: PublicProfile };
type Market = { merchants: MarketMerchant[]; primaryKey: string | null; unavailable: string | null };

/**
 * Every configured merchant that holds an Agent ID AND has opted in (active profile). Merchants that haven't opted in
 * are left out silently, so the shop is never a lookup directory. Throws if the chain is down.
 */
async function loadMarket(cfg: AppConfig): Promise<Market> {
  if (!cfg.hub) return { merchants: [], primaryKey: null, unavailable: "The hub isn't configured on this server yet." };
  if (!cfg.merchants.length) {
    return {
      merchants: [],
      primaryKey: null,
      unavailable:
        cfg.mode === "mainnet"
          ? "Guest Checkout isn't set up on this deployment (set NEXT_PUBLIC_DEMO_MERCHANT)."
          : "No demo merchants in contracts/deployments/31337.json. Re-run ./contracts/script/local-dev.sh.",
    };
  }
  const resolved = await Promise.all(cfg.merchants.map(async (entry) => ({ key: merchantKey(entry), profile: await resolveOptedIn(cfg, entry) })));
  const merchants = resolved.filter((m): m is MarketMerchant => !!m.profile);
  return {
    merchants,
    primaryKey: cfg.demoMerchant ? merchantKey(cfg.demoMerchant) : null,
    unavailable: merchants.length ? null : "No Guest Checkout seller has opted in to an Anchorium Pulse profile yet.",
  };
}

/** The opted-in merchant selling `item`. The original Demo Shop items go to the primary merchant when "chai" isn't configured. */
function merchantForItem(market: Market, item: CatalogItem): MarketMerchant | null {
  const direct = market.merchants.find((m) => m.key === item.merchant);
  if (direct) return direct;
  if (item.merchant === DEFAULT_SHOP_MERCHANT && market.primaryKey) {
    const primary = market.merchants.find((m) => m.key === market.primaryKey);
    // Only when the primary merchant has no catalogue of its own.
    if (primary && !CATALOG.some((i) => i.merchant === primary.key)) return primary;
  }
  return null;
}

const merchantLabel = (p: PublicProfile) => (p.handle ? `${p.handle}.ai` : shortAddress(p.address));

function merchantView(m: MarketMerchant): CheckoutMerchant {
  const meta = MERCHANT_PROFILES[m.key];
  return {
    key: m.key,
    address: m.profile.address,
    handle: merchantLabel(m.profile),
    trustScore: m.profile.uniqueTrustedPayers,
    title: meta?.title ?? "Verified merchant",
    blurb: meta?.blurb ?? "Opted-in Anchorium Pulse merchant.",
  };
}

/** GET /api/checkout: every opted-in merchant's catalogue with live amounts in all seven coins, plus live trust scores. */
export async function getCheckoutInfo(cfg: AppConfig): Promise<CheckoutInfo> {
  let market: Market;
  try {
    market = await loadMarket(cfg);
  } catch {
    market = { merchants: [], primaryKey: null, unavailable: chainDown(cfg) };
  }
  const live = market.merchants.length > 0;
  const [prices, allow] = await Promise.all([
    getCoinPrices(cfg).catch(() => null),
    live ? coinAllowlist(cfg).catch(() => null) : Promise.resolve(null),
  ]);

  const coins = await getCoinStatus(cfg, { prices, allow });

  const items: CheckoutCatalogItem[] = [];
  for (const item of CATALOG) {
    const merchant = merchantForItem(market, item);
    if (!merchant) continue;
    const tokenAmounts: CheckoutCatalogItem["tokenAmounts"] = {};
    for (const coin of COINS) {
      const price = prices?.[coin];
      if (!price || !priceUsable(price) || !coinAddress(cfg.tokens, coin)) continue;
      const wei = usdE8ToWei(item.usdE8, price.usdE8);
      if (wei > 0n) tokenAmounts[coin] = { wei: wei.toString(), formatted: coinAmountText(wei, coin) };
    }
    items.push({
      id: item.id,
      name: item.name,
      tagline: item.tagline,
      deliverable: item.deliverable,
      icon: item.icon,
      merchantKey: merchant.key,
      merchantHandle: merchantLabel(merchant.profile),
      recommended: item.recommended,
      price: Object.fromEntries(
        FIATS.map((f) => [f, { minor: item.price[f].toString(), formatted: formatFiatMinor(item.price[f], f) }]),
      ) as CheckoutCatalogItem["price"],
      usdValueFormatted: formatUsd(usdE8ToNumber(item.usdE8)),
      tokenAmounts,
    });
  }

  const merchants = market.merchants.map(merchantView);
  const native = prices?.NATIVE;
  return {
    ok: live,
    merchant: merchants[0] ?? null,
    merchants,
    unavailable: market.unavailable,
    nativeUsd: native && priceUsable(native) ? usdE8ToNumber(native.usdE8) : null,
    priceSource: native?.source ?? null,
    coins,
    items,
  };
}

type Priced = {
  kind: "catalog" | "site";
  itemId: string;
  itemName: string;
  deliverable: string;
  merchant: MarketMerchant;
  site: { url: string; name: string; host: string } | null;
  fiat: Fiat;
  fiatMinor: bigint;
  usdE8: bigint;
  token: Coin;
  tokenAddress: Address;
  tokenAmountWei: bigint;
  coinUsd: number;
  priceSource: string;
  breakdown: FeeBreakdown;
  networkFeeSource: string;
  instance: string;
};

/** Smallest and largest order a connected website can create, in USD (8 decimals). */
const SITE_MIN_USD_E8 = 10_000_000n; // $0.10
const SITE_MAX_USD_E8 = 2_000_00000000n; // $2,000

/** Reads priceMinor: a positive whole number of minor units (85000 = ₹850), as a number or a digit string. */
function sitePriceMinor(body: Record<string, unknown>): bigint | null {
  const minor = body.priceMinor;
  if (typeof minor === "number" && Number.isSafeInteger(minor) && minor > 0) return BigInt(minor);
  if (typeof minor === "string" && /^\d{1,14}$/.test(minor.trim()) && BigInt(minor.trim()) > 0n) return BigInt(minor.trim());
  return null;
}

/**
 * Validates an order request and prices it exactly as it will be stored: item or connected site, merchant or relay,
 * coin (deployed + allowlisted on the hub + live price), the exact on-chain amount, and the fee breakdown.
 * Shared by POST /api/orders/preview and POST /api/orders, so the buyer confirms the same numbers that get saved.
 */
async function priceOrder(cfg: AppConfig, body: Record<string, unknown>): Promise<Priced | ApiResult> {
  const fiat = typeof body.fiat === "string" ? body.fiat.toUpperCase() : "";
  if (!isFiat(fiat)) return fail(400, "fiat must be INR, USD or EUR.");
  const token = parseCoin(body.token);
  if (!token) return fail(400, `token must be one of ${COINS.join(", ")}.`);
  const tokenAddress = coinAddress(cfg.tokens, token);
  if (!tokenAddress) {
    return fail(400, (!IS_MAINNET_BUILD && cfg.mode === "local") ? `${COIN_META[token].label} isn't deployed on this local chain. Re-run ./contracts/script/local-dev.sh.` : `${COIN_META[token].label} isn't configured on this network.`);
  }
  if (!cfg.hub) return fail(503, "The hub isn't configured on this server yet.");

  const isSite = body.siteUrl !== undefined && body.siteUrl !== null && body.siteUrl !== "";
  const item = isSite ? null : findItem(typeof body.itemId === "string" ? body.itemId : null);
  if (!isSite && !item) return fail(400, "Unknown item.");

  let market: Market;
  let instance: string;
  let allowed: boolean | null;
  try {
    [market, instance, allowed] = await Promise.all([loadMarket(cfg), chainInstance(cfg), isTokenAllowed(cfg, tokenAddress)]);
  } catch {
    return fail(503, chainDown(cfg));
  }
  if (allowed === null) return fail(503, chainDown(cfg));
  if (!allowed) {
    return fail(409, `${COIN_META[token].label} is quote-ready but not enabled on this hub yet (the hub owner enables it with setTokenAllowed). Pick another coin.`);
  }
  if (!market.merchants.length) return fail(503, market.unavailable ?? "Guest Checkout is unavailable.");

  const [fx, prices] = await Promise.all([getFxRates(), getCoinPrices(cfg)]);
  let merchant: MarketMerchant | null;
  let site: Priced["site"] = null;
  let itemId: string;
  let itemName: string;
  let deliverable: string;
  let fiatMinor: bigint;
  let usdE8: bigint;

  if (item) {
    merchant = merchantForItem(market, item);
    if (!merchant) return fail(503, "This item's merchant isn't available right now.");
    itemId = item.id;
    itemName = item.name;
    deliverable = item.deliverable;
    fiatMinor = item.price[fiat];
    usdE8 = item.usdE8;
  } else {
    const parsed = normaliseSiteUrl(body.siteUrl);
    if ("error" in parsed) return fail(400, parsed.error);
    const nameRaw = typeof body.itemName === "string" ? body.itemName : "";
    if (Array.from(nameRaw.trim()).length > SITE_ITEM_MAX) return fail(400, `Item names are limited to ${SITE_ITEM_MAX} characters.`);
    itemName = cleanText(nameRaw, SITE_ITEM_MAX);
    if (!itemName) return fail(400, "Name the item or service you're buying.");
    const siteNameRaw = typeof body.siteName === "string" ? body.siteName : "";
    if (Array.from(siteNameRaw.trim()).length > SITE_NAME_MAX) return fail(400, `Website names are limited to ${SITE_NAME_MAX} characters.`);
    const siteName = cleanText(siteNameRaw, SITE_NAME_MAX) || displayHost(parsed.host);
    const minor = sitePriceMinor(body);
    if (minor === null) return fail(400, "Enter the price as a positive amount.");
    fiatMinor = minor;
    usdE8 = fiatMinorToUsdE8(minor, fx.perUsd[fiat]);
    if (usdE8 < SITE_MIN_USD_E8) return fail(400, `The smallest connected-site order is about ${formatUsd(0.1)}.`);
    if (usdE8 > SITE_MAX_USD_E8) return fail(400, `Connected-site orders are capped at about ${formatUsd(2000)} in this demo.`);
    const relayKey = typeof body.relay === "string" && body.relay.trim() ? merchantKey(body.relay) : null;
    merchant = relayKey
      ? (market.merchants.find((m) => m.key === relayKey) ?? null)
      : (RELAY_KEYS.map((k) => market.merchants.find((m) => m.key === k)).find(Boolean) ?? market.merchants[0]);
    if (!merchant) return fail(400, "Choose one of the verified settlement relays.");
    site = { url: parsed.url, name: siteName, host: parsed.host };
    itemId = `site:${parsed.host}`;
    deliverable = `Fulfillment proof for ${siteName}`;
  }

  const price = prices[token];
  if (!priceUsable(price)) return fail(503, `No live ${COIN_META[token].label} price right now. Choose USDT or try again shortly.`);
  const tokenAmountWei = usdE8ToWei(usdE8, price.usdE8);
  if (tokenAmountWei <= 0n) return fail(503, "Couldn't price this order right now.");

  // ₹5 under ₹500, ₹10 from ₹500 (USD and EUR orders are tiered on their INR equivalent). Paid to the sponsor directly.
  const sponsorFeeFiatMinor = inrMinorTo(fiat, sponsorFeeInrMinor(toInrMinor(fiat, fiatMinor, fx.perUsd)), fx.perUsd);
  const network = await estimateNetworkFee(cfg, token, prices.NATIVE.usdE8, fx.perUsd.INR).catch(() => null);
  const breakdown = buildFeeBreakdown({ fiat, itemFiatMinor: fiatMinor, sponsorFeeFiatMinor, estimatedNetworkFeeInr: network?.inr ?? null, taxNote: TAX_NOTE });

  return {
    kind: item ? "catalog" : "site",
    itemId,
    itemName,
    deliverable,
    merchant,
    site,
    fiat,
    fiatMinor,
    usdE8,
    token,
    tokenAddress,
    tokenAmountWei,
    coinUsd: usdE8ToNumber(price.usdE8),
    priceSource: price.source,
    breakdown,
    networkFeeSource: network?.source ?? "estimate unavailable",
    instance,
  };
}

// ───────────────────────────── views ─────────────────────────────

type ViewExtras = { fulfillments: number | null; chainChecked: boolean };

/** The order's coin (stored key first; orders from before the multi-coin upgrade hold NATIVE or USDT in `token`). */
function coinOf(r: OrderRecord): Coin | null {
  return parseCoin(r.coinSymbol) ?? (isCoin(r.token) ? r.token : null);
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/** Stored fee lines, or null for orders created before transparent fees existed. */
function feesOf(r: OrderRecord): OrderView["fees"] {
  if (typeof r.sponsorFeeFiatMinor !== "number" || typeof r.totalBuyerPayableFiatMinor !== "number") return null;
  const b = buildFeeBreakdown({
    fiat: r.fiat,
    itemFiatMinor: BigInt(r.fiatAmountMinor),
    sponsorFeeFiatMinor: r.sponsorFeeFiatMinor,
    estimatedNetworkFeeInr: r.estimatedNetworkFeeInr ?? null,
    taxNote: r.taxNote ?? TAX_NOTE,
  });
  const { fiat: _f, itemFiatMinor: _i, itemFormatted: _t, ...fees } = b;
  return { ...fees, totalBuyerPayableFiatMinor: r.totalBuyerPayableFiatMinor, totalBuyerPayableFormatted: formatFiatMinor(r.totalBuyerPayableFiatMinor, r.fiat) };
}

function toView(r: OrderRecord, access: OrderView["access"], extra: ViewExtras): OrderView {
  const priv = access !== "public";
  const view: OrderView = {
    id: r.id,
    status: r.status,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    chainId: r.chainId,
    memo: orderMemo(r.id),
    item: { id: r.itemId, name: r.itemName, deliverable: r.deliverable },
    buyerName: priv ? r.buyerName : null,
    fiat: r.fiat,
    fiatCurrencyHex: r.fiatCurrencyHex,
    fiatAmountMinor: r.fiatAmountMinor,
    fiatAmountFormatted: formatFiatMinor(BigInt(r.fiatAmountMinor), r.fiat),
    token: r.token,
    coinSymbol: coinOf(r) ? COIN_META[coinOf(r) as Coin].label : "Token",
    tokenAddress: r.tokenAddress,
    tokenAmountWei: r.tokenAmountWei,
    tokenAmountFormatted: coinAmountText(BigInt(r.tokenAmountWei), coinOf(r)),
    usdValueE8: r.usdValueE8,
    usdValueFormatted: formatUsd(usdE8ToNumber(BigInt(r.usdValueE8))),
    merchant: { address: r.merchantAddress, handle: r.merchantHandle },
    fees: feesOf(r),
    site: r.connectedSiteUrl
      ? { url: r.connectedSiteUrl, name: r.connectedSiteName ?? displayHost(hostOf(r.connectedSiteUrl)), host: hostOf(r.connectedSiteUrl) }
      : null,
    escrow: r.escrow
      ? { id: r.escrow.id, txHash: r.escrow.txHash, deadline: r.escrow.deadline, amountWei: r.escrow.amountWei, lockedAt: r.escrow.lockedAt }
      : null,
    sponsor: r.escrow
      ? {
          address: r.escrow.sponsorAddress,
          // Opt-in privacy: the public sees a sponsor's handle only if their profile is active.
          handle: priv || r.escrow.sponsorProfileActive ? r.escrow.sponsorHandle : null,
          profileActive: r.escrow.sponsorProfileActive,
          fulfillments: extra.fulfillments,
        }
      : null,
    paymentReported: !!r.payment,
    paymentReportedAt: r.payment?.reportedAt ?? null,
    completedAt: r.release?.completedAt ?? null,
    release: r.release
      ? { txHash: r.release.txHash, trustIncremented: r.release.trustIncremented, merchantTrustScore: r.release.merchantTrustScore }
      : null,
    closedAt: r.closed?.at ?? null,
    closeTxHash: r.closed?.txHash ?? null,
    expired: isExpired(r),
    chainChecked: extra.chainChecked,
    access,
  };
  if (priv) {
    view.payoutNote = r.payoutNote ?? null;
    view.buyerRef = r.payment?.buyerRef ?? null;
  }
  if (access === "buyer") view.unlockCode = r.status === "COMPLETED" ? r.unlockCode : null;
  return view;
}

// ───────────────────────────── on-chain sync ─────────────────────────────

const lastSync = new Map<string, number>();

/** Did this release raise the payee's trust score? (Only the first release from each payer does.) */
async function trustRose(cfg: AppConfig, payee: Address, release: { blockNumber: bigint; transactionHash: Hex }, newScore: bigint) {
  const client = getPublicClient(cfg);
  const hub = cfg.hub as Address;
  try {
    const before = await client.readContract({
      address: hub,
      abi: agentPayHubAbi,
      functionName: "trustScore",
      args: [payee],
      blockNumber: release.blockNumber - 1n,
    });
    return newScore > before;
  } catch {
    // No archive state: the first release event that reached `newScore` is the one that raised it.
    try {
      const logs = await scanLogs(cfg, (fromBlock) =>
        client.getContractEvents({ address: hub, abi: agentPayHubAbi, eventName: "EscrowReleased", args: { payee }, fromBlock, toBlock: release.blockNumber }),
      );
      const first = logs.find((l) => l.args.newTrustScore === newScore);
      return first ? first.transactionHash === release.transactionHash : null;
    } catch {
      return null;
    }
  }
}

/** Works out how a locked order's escrow closed on-chain (status 2 released, 3 refunded, 4 cancelled). */
async function closePatch(cfg: AppConfig, r: OrderRecord, status: number): Promise<Partial<OrderRecord>> {
  const escrow = r.escrow as NonNullable<OrderRecord["escrow"]>;
  const client = getPublicClient(cfg);
  const hub = cfg.hub as Address;
  const id = BigInt(escrow.id);
  const fromBlock = BigInt(escrow.lockBlock);
  const now = Date.now();
  if (status === 2) {
    const [log] = await client.getContractEvents({ address: hub, abi: agentPayHubAbi, eventName: "EscrowReleased", args: { id }, fromBlock, toBlock: "latest" });
    const score = log?.args.newTrustScore ?? null;
    const rose = log && score !== null ? await trustRose(cfg, r.merchantAddress, log, score) : null;
    return {
      status: "COMPLETED",
      release: { txHash: log?.transactionHash ?? null, completedAt: now, trustIncremented: rose, merchantTrustScore: score === null ? null : Number(score) },
    };
  }
  const eventName = status === 3 ? "EscrowRefunded" : "EscrowCancelled";
  const [log] = await client.getContractEvents({ address: hub, abi: agentPayHubAbi, eventName, args: { id }, fromBlock, toBlock: "latest" });
  return { status: status === 3 ? "REFUNDED" : "CANCELLED", closed: { at: now, txHash: log?.transactionHash ?? null } };
}

/**
 * Re-reads a locked order's escrow on-chain and persists any change (throttled per order unless `force`).
 * Throws if the chain can't be read, so callers can tell "unchanged" from "unknown".
 */
async function syncOrder(cfg: AppConfig, record: OrderRecord, force = false): Promise<OrderRecord> {
  if (!record.escrow || !isLocked(record.status) || !cfg.hub) return record;
  const now = Date.now();
  if (!force && now - (lastSync.get(record.id) ?? 0) < 2_500) return record;
  lastSync.set(record.id, now);
  if (lastSync.size > 2_000) lastSync.clear();

  const client = getPublicClient(cfg);
  const hub = cfg.hub;
  const sponsor = record.escrow.sponsorAddress;
  const [e, sponsorProfile] = await Promise.all([
    client.readContract({ address: hub, abi: agentPayHubAbi, functionName: "getEscrow", args: [BigInt(record.escrow.id)] }),
    client.readContract({ address: hub, abi: agentPayHubAbi, functionName: "getProfile", args: [sponsor] }),
  ]);
  const patch: Partial<OrderRecord> = e.status === 1 ? {} : await closePatch(cfg, record, e.status);
  const activeChanged = sponsorProfile.active !== record.escrow.sponsorProfileActive;
  if (!patch.status && !activeChanged) return record;
  // A release changes the sponsor's fulfillment count: drop the cached value so this response is already current.
  if (patch.status) forgetFulfillments(cfg, sponsor);

  const scope = scopeOf(record);
  const escrow = activeChanged ? { escrow: { ...record.escrow, sponsorProfileActive: sponsorProfile.active } } : {};
  // The close is applied only while the order is still locked, so a concurrent sync can't apply it twice.
  let updated = patch.status
    ? await updateOrderRecord(scope, record.id, LOCKED_STATUSES, { ...patch, ...escrow, updatedAt: Date.now() })
    : null;
  if (!updated && activeChanged) updated = await updateOrderRecord(scope, record.id, undefined, { ...escrow, updatedAt: Date.now() });
  return updated ?? (await getOrderRecord(scope, record.id)) ?? record;
}

const fulfillmentCache = new Map<string, { at: number; value: number }>();
/** Bumped on every invalidation, so a count computed from pre-release logs is never written back to the cache. */
const fulfillmentGen = new Map<string, number>();
const fulfillmentKey = (cfg: AppConfig, sponsor: Address) => `${cfg.chainId}:${cfg.hub}:${sponsor.toLowerCase()}`;

function forgetFulfillments(cfg: AppConfig, sponsor: Address) {
  const key = fulfillmentKey(cfg, sponsor);
  fulfillmentCache.delete(key);
  if (fulfillmentGen.size > 2_000) fulfillmentGen.clear();
  fulfillmentGen.set(key, (fulfillmentGen.get(key) ?? 0) + 1);
}

/**
 * Verified Sponsored Fulfillments: escrows this wallet created with an "ORDER:" memo that were then released,
 * counted live from EscrowCreated + EscrowReleased events.
 */
export async function sponsorFulfillments(cfg: AppConfig, sponsor: Address): Promise<number> {
  const hub = cfg.hub as Address;
  const key = fulfillmentKey(cfg, sponsor);
  const hit = fulfillmentCache.get(key);
  if (hit && Date.now() - hit.at < 4_000) return hit.value;
  const gen = fulfillmentGen.get(key) ?? 0;
  const client = getPublicClient(cfg);
  const created = await scanLogs(cfg, (fromBlock) =>
    client.getContractEvents({ address: hub, abi: agentPayHubAbi, eventName: "EscrowCreated", args: { payer: sponsor }, fromBlock, toBlock: "latest" }),
  );
  const ids = created
    .filter((l) => (l.args.memo ?? "").startsWith(ORDER_MEMO_PREFIX))
    .map((l) => l.args.id)
    .filter((id): id is bigint => typeof id === "bigint")
    .slice(-200);
  let value = 0;
  if (ids.length) {
    const released = await scanLogs(cfg, (fromBlock) =>
      client.getContractEvents({ address: hub, abi: agentPayHubAbi, eventName: "EscrowReleased", args: { id: ids }, fromBlock, toBlock: "latest" }),
    );
    value = new Set(released.map((l) => l.args.id?.toString())).size;
  }
  if (fulfillmentCache.size > 500) fulfillmentCache.clear();
  if ((fulfillmentGen.get(key) ?? 0) === gen) fulfillmentCache.set(key, { at: Date.now(), value });
  return value;
}

async function readHandleLabel(cfg: AppConfig, account: Address): Promise<string | null> {
  if (!cfg.agentId) return null;
  try {
    const h = await getPublicClient(cfg).readContract({ address: cfg.agentId, abi: agentIdAbi, functionName: "handleOf", args: [account] });
    return h ? `${h.replace(/\.ai$/, "")}.ai` : null;
  } catch {
    return null;
  }
}

/** Loads an order of the current chain, or a ready-made error result. */
async function loadCurrent(cfg: AppConfig, id: string): Promise<{ record: OrderRecord; instance: string } | { error: ApiResult }> {
  if (!ORDER_ID_RE.test(id)) return { error: fail(400, "Invalid order id.") };
  if (!cfg.hub) return { error: fail(503, "The hub isn't configured on this server yet.") };
  let instance: string;
  try {
    instance = await chainInstance(cfg);
  } catch {
    return { error: fail(503, chainDown(cfg)) };
  }
  const record = await getOrderRecord({ chainId: cfg.chainId, instance }, id);
  if (!record) return { error: fail(404, "Order not found.") };
  return { record, instance };
}

async function viewResult(cfg: AppConfig, record: OrderRecord, access: OrderView["access"], chainChecked: boolean): Promise<ApiResult> {
  const fulfillments = record.escrow ? await sponsorFulfillments(cfg, record.escrow.sponsorAddress).catch(() => null) : null;
  return ok({ order: toView(record, access, { fulfillments, chainChecked }) });
}

// ───────────────────────────── routes ─────────────────────────────

/** Server-side existence check for /order/[id] (404 for unknown ids and orders from an older local chain). */
export async function orderExists(cfg: AppConfig, id: string): Promise<boolean | null> {
  const loaded = await loadCurrent(cfg, id);
  if ("record" in loaded) return true;
  return loaded.error.status === 503 ? null : false;
}

function previewView(p: Priced): OrderPreview {
  return {
    kind: p.kind,
    item: { id: p.itemId, name: p.itemName, deliverable: p.deliverable },
    merchant: { address: p.merchant.profile.address, handle: merchantLabel(p.merchant.profile), trustScore: p.merchant.profile.uniqueTrustedPayers },
    site: p.site,
    fiat: p.fiat,
    token: p.token,
    coinSymbol: COIN_META[p.token].label,
    tokenAddress: p.tokenAddress,
    tokenAmountWei: p.tokenAmountWei.toString(),
    tokenAmountFormatted: coinAmountText(p.tokenAmountWei, p.token),
    usdValueFormatted: formatUsd(usdE8ToNumber(p.usdE8)),
    coinUsd: p.coinUsd,
    priceSource: p.priceSource,
    breakdown: p.breakdown,
    networkFeeSource: p.networkFeeSource,
  };
}

/**
 * POST /api/orders/preview: the Settlement Breakdown shown before an order exists (item price and exact coin amount,
 * sponsor convenience fee, ₹0 protocol fee, network fee covered by the sponsor, tax note, total). Nothing is stored.
 */
export async function previewOrder(cfg: AppConfig, raw: unknown): Promise<ApiResult> {
  const priced = await priceOrder(cfg, asObject(raw));
  if ("status" in priced && "body" in priced) return priced;
  return ok({ preview: previewView(priced) });
}

/**
 * POST /api/orders → OPEN order + the buyer's private key (shown once). Either a marketplace item
 * {itemId, fiat, token, buyerName?} or a connected website {siteUrl, siteName?, itemName, priceMinor, fiat, token,
 * relay?, buyerName?}. token is any of the seven coins; the fee breakdown is stored with the order.
 */
export async function createOrder(cfg: AppConfig, raw: unknown): Promise<ApiResult> {
  const body = asObject(raw);
  if (typeof body.buyerName === "string" && Array.from(body.buyerName.trim()).length > BUYER_NAME_MAX) {
    return fail(400, `Display names are limited to ${BUYER_NAME_MAX} characters.`);
  }
  const buyerName = cleanText(body.buyerName, BUYER_NAME_MAX) || null;
  const priced = await priceOrder(cfg, body);
  if ("status" in priced && "body" in priced) return priced;

  const { merchant, instance, breakdown } = priced;
  // The checkout sends back the total the buyer confirmed in the Settlement Breakdown; never save a different one.
  if (body.confirmTotalMinor !== undefined && String(body.confirmTotalMinor) !== String(breakdown.totalBuyerPayableFiatMinor)) {
    return fail(409, `The total changed to ${breakdown.totalBuyerPayableFormatted} since you reviewed it. Check the updated breakdown and confirm again.`);
  }
  const buyerKey = newKey();
  const scope: OrderScope = { chainId: cfg.chainId, instance };
  await purgeStaleOrders(scope); // a reset local chain's orders can never settle
  const now = Date.now();
  const openCount = await countOrderRecords(scope, { status: "OPEN", createdSince: now - OPEN_ORDER_TTL_MS });
  if (openCount >= MAX_OPEN_ORDERS) return fail(429, "Too many open orders right now. Please try again later.");
  const created = await insertOrderRecord(
    {
      instance,
      createdAt: now,
      updatedAt: now,
      chainId: cfg.chainId,
      hub: cfg.hub as Address,
      itemId: priced.itemId,
      itemName: priced.itemName,
      deliverable: priced.deliverable,
      buyerName,
      buyerKeyHash: hashKey(buyerKey),
      fiat: priced.fiat,
      fiatCurrencyHex: fiatToHex(priced.fiat),
      fiatAmountMinor: priced.fiatMinor.toString(),
      token: priced.token,
      tokenAddress: priced.tokenAddress,
      tokenAmountWei: priced.tokenAmountWei.toString(),
      usdValueE8: priced.usdE8.toString(),
      merchantAddress: merchant.profile.address,
      merchantHandle: merchantLabel(merchant.profile),
      status: "OPEN",
      unlockCode: newUnlockCode(),
      coinSymbol: priced.token,
      sponsorFeeFiatMinor: breakdown.sponsorFeeFiatMinor,
      totalBuyerPayableFiatMinor: breakdown.totalBuyerPayableFiatMinor,
      estimatedNetworkFeeInr: breakdown.estimatedNetworkFeeInr,
      taxNote: breakdown.taxNote,
      ...(priced.site ? { connectedSiteUrl: priced.site.url, connectedSiteName: priced.site.name } : {}),
    },
    candidateOrderIds(),
  );
  return ok({ order: toView(created, "buyer", { fulfillments: null, chainChecked: true }), buyerKey }, 201);
}

/** GET /api/orders/[id]: public view, or the buyer / sponsor view with x-buyer-key or x-sponsor-* headers. */
export async function getOrder(cfg: AppConfig, id: string, h: Headers): Promise<ApiResult> {
  const loaded = await loadCurrent(cfg, id);
  if ("error" in loaded) return loaded.error;
  let record = loaded.record;
  let chainChecked = true;
  try {
    record = await syncOrder(cfg, record);
  } catch {
    chainChecked = false;
  }
  return viewResult(cfg, record, await accessFor(cfg, record, h), chainChecked);
}

type EscrowStruct = {
  payer: Address;
  deadline: bigint;
  status: number;
  fiatCurrency: Hex;
  payee: Address;
  token: Address;
  amount: bigint;
  fiatAmountMinor: bigint;
};

function escrowMismatch(e: EscrowStruct, r: OrderRecord, sponsor: Address, idText: string, nowSec: number): string | null {
  const tag = `Escrow #${idText}`;
  if (e.status !== 1) return `${tag} is not open on-chain.`;
  if (!sameAddress(e.payer, sponsor)) return `${tag} was not locked by ${shortAddress(sponsor)}.`;
  if (!sameAddress(e.payee, r.merchantAddress)) return `${tag} doesn't pay this order's merchant.`;
  if (!sameAddress(e.token, r.tokenAddress)) return `${tag} locks a different token than this order.`;
  if (e.amount < BigInt(r.tokenAmountWei)) return `${tag} locks less than the order total.`;
  if (e.fiatCurrency.toLowerCase() !== r.fiatCurrencyHex.toLowerCase() || e.fiatAmountMinor !== BigInt(r.fiatAmountMinor)) {
    return `${tag} carries a different fiat label than this order.`;
  }
  if (Number(e.deadline) <= nowSec) return `${tag} has already expired.`;
  return null;
}

/**
 * POST /api/orders/[id]/bind-escrow {escrowId, txHash, sponsorAddress, signature, payoutNote?}
 * Checks getEscrow on-chain (Open, payer = sponsor, payee = merchant, token, amount ≥ order, fiat label, not
 * expired), checks the createEscrow transaction carries the memo "ORDER:<id>", and checks the sponsor's signature
 * over the payout note. Only then does the order move to ESCROW_LOCKED.
 */
export async function bindEscrow(cfg: AppConfig, id: string, raw: unknown): Promise<ApiResult> {
  const body = asObject(raw);
  const escrowIdText =
    typeof body.escrowId === "number" && Number.isSafeInteger(body.escrowId) && body.escrowId >= 0
      ? String(body.escrowId)
      : typeof body.escrowId === "string"
        ? body.escrowId.trim()
        : "";
  if (!/^\d{1,30}$/.test(escrowIdText)) return fail(400, "escrowId must be a non-negative integer.");
  const txHash = typeof body.txHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(body.txHash) ? (body.txHash as Hex) : null;
  if (!txHash) return fail(400, "txHash must be the createEscrow transaction hash.");
  const sponsorRaw = typeof body.sponsorAddress === "string" ? body.sponsorAddress.trim() : "";
  if (!isAddress(sponsorRaw)) return fail(400, "sponsorAddress must be a 0x address.");
  const sponsor = getAddress(sponsorRaw);
  const signature = typeof body.signature === "string" && /^0x[0-9a-fA-F]{130,4000}$/.test(body.signature) ? (body.signature as Hex) : null;
  if (!signature) return fail(400, "signature is required: sign the bind message with the sponsor wallet.");
  const noteRaw = typeof body.payoutNote === "string" ? body.payoutNote : "";
  if (Array.from(noteRaw.trim()).length > PAYOUT_NOTE_MAX) return fail(400, `The payout note is limited to ${PAYOUT_NOTE_MAX} characters.`);
  const payoutNote = cleanText(noteRaw, PAYOUT_NOTE_MAX);

  const loaded = await loadCurrent(cfg, id);
  if ("error" in loaded) return loaded.error;
  const { record, instance } = loaded;
  if (record.status !== "OPEN") {
    if (record.escrow?.id === escrowIdText && sameAddress(record.escrow.sponsorAddress, sponsor)) {
      return viewResult(cfg, record, "sponsor", true); // idempotent retry
    }
    return fail(409, "This order already has a sponsor.");
  }
  if (isExpired(record)) return fail(409, "This order expired before anyone sponsored it.");

  const client = getPublicClient(cfg);
  const hub = cfg.hub as Address;
  const escrowId = BigInt(escrowIdText);
  let e: EscrowStruct;
  let nowSec: number;
  try {
    [e, nowSec] = await Promise.all([
      client.readContract({ address: hub, abi: agentPayHubAbi, functionName: "getEscrow", args: [escrowId] }),
      chainNowSec(cfg),
    ]);
  } catch {
    return fail(503, chainDown(cfg));
  }
  const mismatch = escrowMismatch(e, record, sponsor, escrowIdText, nowSec);
  if (mismatch) return fail(400, mismatch);

  let receipt: Awaited<ReturnType<typeof client.getTransactionReceipt>>;
  try {
    receipt = await client.getTransactionReceipt({ hash: txHash });
  } catch {
    return fail(400, `Transaction ${shortHash(txHash)} wasn't found on this chain.`);
  }
  const created = parseEventLogs({
    abi: agentPayHubAbi,
    eventName: "EscrowCreated",
    logs: receipt.logs.filter((l) => sameAddress(l.address, hub)),
  }).find((l) => l.args.id === escrowId);
  if (receipt.status !== "success" || !created) return fail(400, `Transaction ${shortHash(txHash)} didn't create escrow #${escrowIdText}.`);
  if (created.args.memo !== orderMemo(id)) return fail(400, `Escrow #${escrowIdText} isn't tagged "${orderMemo(id)}".`);

  let signed = false;
  try {
    signed = await client.verifyMessage({
      address: sponsor,
      message: bindMessage({ orderId: id, escrowId: escrowIdText, sponsor, payoutNote }),
      signature,
    });
  } catch {
    signed = false;
  }
  if (!signed) return fail(403, "The signature doesn't match the sponsor wallet.");

  const [handle, profile] = await Promise.all([
    readHandleLabel(cfg, sponsor),
    client.readContract({ address: hub, abi: agentPayHubAbi, functionName: "getProfile", args: [sponsor] }).catch(() => null),
  ]);

  const scope: OrderScope = { chainId: cfg.chainId, instance };
  const now = Date.now();
  let bound: OrderRecord | null;
  try {
    // Conditional on status OPEN: of two sponsors racing for one order, exactly one binds.
    bound = await updateOrderRecord(scope, id, ["OPEN"], {
      status: "ESCROW_LOCKED",
      escrow: {
        id: escrowIdText,
        txHash,
        lockBlock: receipt.blockNumber.toString(),
        deadline: Number(e.deadline),
        amountWei: e.amount.toString(),
        lockedAt: now,
        sponsorAddress: sponsor,
        sponsorHandle: handle,
        sponsorProfileActive: !!profile?.active,
      },
      payoutNote: payoutNote || null,
      updatedAt: now,
    });
  } catch (error) {
    if (error instanceof DuplicateEscrowError) return fail(409, `Escrow #${escrowIdText} is already bound to an order.`);
    throw error;
  }
  if (!bound) {
    const cur = await getOrderRecord(scope, id);
    if (!cur) return fail(404, "Order not found.");
    if (cur.escrow?.id === escrowIdText && sameAddress(cur.escrow.sponsorAddress, sponsor)) return viewResult(cfg, cur, "sponsor", true);
    return fail(409, "This order already has a sponsor.");
  }
  return viewResult(cfg, bound, "sponsor", true);
}

/** POST /api/orders/[id]/mark-paid {buyerRef?} + x-buyer-key: ESCROW_LOCKED → PAYMENT_REPORTED (buyer only). */
export async function markPaid(cfg: AppConfig, id: string, raw: unknown, h: Headers): Promise<ApiResult> {
  const body = asObject(raw);
  const key = h.get("x-buyer-key");
  if (typeof body.buyerRef === "string" && Array.from(body.buyerRef.trim()).length > BUYER_REF_MAX) {
    return fail(400, `The payment reference is limited to ${BUYER_REF_MAX} characters.`);
  }
  const buyerRef = cleanText(body.buyerRef, BUYER_REF_MAX) || null;
  const loaded = await loadCurrent(cfg, id);
  if ("error" in loaded) return loaded.error;
  if (!key) return fail(401, "Open this order from the device that placed it (buyer key missing).");
  if (!keyMatches(loaded.record.buyerKeyHash, key)) return fail(403, "Only the buyer who placed this order can report a payment.");
  if (loaded.record.status !== "ESCROW_LOCKED") return fail(409, `Payment can only be reported while the escrow is locked (order is ${loaded.record.status}).`);

  let record: OrderRecord;
  try {
    record = await syncOrder(cfg, loaded.record, true); // the escrow must still be open on-chain
  } catch {
    return fail(503, chainDown(cfg));
  }
  if (record.status !== "ESCROW_LOCKED") return fail(409, `The escrow is no longer locked (order is ${record.status}).`);

  const now = Date.now();
  const scope = scopeOf(record);
  const paid = await updateOrderRecord(scope, id, ["ESCROW_LOCKED"], { status: "PAYMENT_REPORTED", payment: { reportedAt: now, buyerRef }, updatedAt: now });
  if (!paid) {
    const cur = await getOrderRecord(scope, id);
    if (!cur) return fail(404, "Order not found.");
    return fail(409, `Payment can only be reported while the escrow is locked (order is ${cur.status}).`);
  }
  return viewResult(cfg, paid, "buyer", true);
}

/**
 * POST /api/orders/[id]/confirm-release {releaseTxHash}: COMPLETED only if getEscrow says Released (status 2)
 * and the given transaction released this order's escrow.
 */
export async function confirmRelease(cfg: AppConfig, id: string, raw: unknown, h: Headers): Promise<ApiResult> {
  const body = asObject(raw);
  const txHash = typeof body.releaseTxHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(body.releaseTxHash) ? (body.releaseTxHash as Hex) : null;
  if (!txHash) return fail(400, "releaseTxHash must be the releaseEscrow transaction hash.");
  const loaded = await loadCurrent(cfg, id);
  if ("error" in loaded) return loaded.error;
  const { record } = loaded;
  if (!record.escrow) return fail(409, "No escrow is bound to this order yet.");
  if (record.status !== "COMPLETED" && !isLocked(record.status)) return fail(409, `This order is ${record.status}.`);

  const client = getPublicClient(cfg);
  const hub = cfg.hub as Address;
  const escrowId = BigInt(record.escrow.id);
  try {
    const e = await client.readContract({ address: hub, abi: agentPayHubAbi, functionName: "getEscrow", args: [escrowId] });
    if (e.status !== 2) return fail(409, `Escrow #${record.escrow.id} isn't released on-chain (status ${e.status}).`);
  } catch {
    return fail(503, chainDown(cfg));
  }
  let receipt: Awaited<ReturnType<typeof client.getTransactionReceipt>>;
  try {
    receipt = await client.getTransactionReceipt({ hash: txHash });
  } catch {
    return fail(400, `Transaction ${shortHash(txHash)} wasn't found on this chain.`);
  }
  const released = parseEventLogs({
    abi: agentPayHubAbi,
    eventName: "EscrowReleased",
    logs: receipt.logs.filter((l) => sameAddress(l.address, hub)),
  }).some((l) => l.args.id === escrowId);
  if (receipt.status !== "success" || !released) return fail(400, `Transaction ${shortHash(txHash)} didn't release escrow #${record.escrow.id}.`);

  let synced: OrderRecord;
  try {
    synced = await syncOrder(cfg, record, true);
  } catch {
    return fail(503, chainDown(cfg));
  }
  return viewResult(cfg, synced, await accessFor(cfg, synced, h), true);
}

/** POST /api/orders/[id]/sync: re-reads the escrow on-chain now (after a refund, a merchant cancel or a release). */
export async function syncOrderNow(cfg: AppConfig, id: string, h: Headers): Promise<ApiResult> {
  const loaded = await loadCurrent(cfg, id);
  if ("error" in loaded) return loaded.error;
  let record: OrderRecord;
  try {
    record = await syncOrder(cfg, loaded.record, true);
  } catch {
    return fail(503, chainDown(cfg));
  }
  return viewResult(cfg, record, await accessFor(cfg, record, h), true);
}

/**
 * GET /api/orders?scope=desk[&sponsor=0x…][&merchant=0x…]
 * Open orders anyone can sponsor (public view), the orders a sponsor has locked (sponsor view with a valid Sponsor
 * Desk signature, public view without), and locked orders paying a merchant.
 */
export async function listDesk(cfg: AppConfig, h: Headers, params: URLSearchParams): Promise<ApiResult> {
  if (!cfg.hub) return fail(503, "The hub isn't configured on this server yet.");
  let instance: string;
  try {
    instance = await chainInstance(cfg);
  } catch {
    return fail(503, chainDown(cfg));
  }
  const now = Date.now();
  const scope: OrderScope = { chainId: cfg.chainId, instance };
  const addressParam = (name: string) => {
    const v = params.get(name);
    return v && isAddress(v) ? getAddress(v) : null;
  };
  const sponsorAddr = addressParam("sponsor");
  const merchantAddr = addressParam("merchant");
  const authed = sponsorAddr ? await verifySponsorAuth(cfg, h) : null;
  const authorized = !!authed && !!sponsorAddr && sameAddress(authed, sponsorAddr);

  // Active orders, plus finished ones from the last RECENT_MS.
  const recentSince = now - RECENT_MS;
  const [open, mineRecords, merchantRecords] = await Promise.all([
    listOrderRecords(scope, { status: "OPEN", createdSince: now - OPEN_ORDER_TTL_MS, limit: 50 }),
    sponsorAddr ? listOrderRecords(scope, { sponsor: sponsorAddr, activeOrUpdatedAfter: recentSince, limit: 100 }) : [],
    merchantAddr ? listOrderRecords(scope, { merchant: merchantAddr, hasEscrow: true, activeOrUpdatedAfter: recentSince, limit: 100 }) : [],
  ]);

  const synced = new Map<string, OrderRecord>();
  let chainChecked = true;
  await Promise.all(
    [...mineRecords, ...merchantRecords].map(async (o) => {
      if (synced.has(o.id)) return;
      try {
        synced.set(o.id, await syncOrder(cfg, o));
      } catch {
        chainChecked = false;
        synced.set(o.id, o);
      }
    }),
  );
  const fulfillments = sponsorAddr ? await sponsorFulfillments(cfg, sponsorAddr).catch(() => null) : null;
  const order = (a: OrderRecord, b: OrderRecord) => Number(isTerminal(a.status)) - Number(isTerminal(b.status)) || b.updatedAt - a.updatedAt;
  const latest = (o: OrderRecord) => synced.get(o.id) ?? o;

  const body: Omit<DeskResponse, "ok"> = {
    open: open.map((o) => toView(o, "public", { fulfillments: null, chainChecked: true })),
    mine: mineRecords
      .map(latest)
      .sort(order)
      .map((o) => toView(o, authorized ? "sponsor" : "public", { fulfillments, chainChecked })),
    merchant: merchantRecords
      .map(latest)
      .sort(order)
      .map((o) => toView(o, "public", { fulfillments: null, chainChecked })),
    sponsor: sponsorAddr ? { address: sponsorAddr, authorized, fulfillments } : null,
  };
  return ok(body);
}
