import { getAddress, isAddress, parseEventLogs, zeroAddress, type Address, type Hex } from "viem";
import { agentPayHubAbi } from "./abi";
import { agentIdAbi } from "./agent-id-abi";
import { db } from "./bindings.server";
import { getPublicClient } from "./chain.server";
import { coinForAddress } from "./coins";
import type { AppConfig } from "./config-types";
import { fiatMinorToUsdE8, fiatToHex, isFiat, type Fiat } from "./fiat";
import { sameAddress, shortAddress, shortHash } from "./format";
import { getFxRates, getNativeUsdE8 } from "./pricing.server";
import {
  ACCEPT_WINDOW_MS,
  BUYER_NAME_MAX,
  guestCapInr,
  isClosed,
  LINK_EXPIRY_HOURS,
  LINK_NOTE_MAX,
  linkMemo,
  MAX_OPEN_LINKS,
  MIN_ESCROW_VALUE_RATIO,
  ORDER_OPEN_MS,
  orderMemo,
  SPONSOR_ESCROW_HOURS,
  SPONSOR_TERMS_VERSION,
  type LinkView,
  type OrderAccess,
  type OrderStatus,
  type OrderView,
} from "./shop-shared";
import { UPI_REF_RE } from "./upi";
import { getUpiPayee } from "./upi.server";

/**
 * Payment links, Guest Checkout orders and the Sponsor Desk, stored in D1. Every money step is checked against
 * AgentPayHub on-chain: the server never trusts a client's word that something was paid, locked or released.
 */

export type ApiResult = { status: number; body: Record<string, unknown> };
const ok = (body: Record<string, unknown>): ApiResult => ({ status: 200, body: { ok: true, ...body } });
const fail = (status: number, error: string): ApiResult => ({ status, body: { ok: false, error } });

const ALPHA_LOWER = "abcdefghjkmnpqrstuvwxyz23456789";
const ALPHA_UPPER = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function randomId(alphabet: string, n: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

function cleanText(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  return Array.from(raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()).slice(0, max).join("");
}

function chainDown(): ApiResult {
  return fail(503, "Can't reach BNB Smart Chain right now. Please try again in a moment.");
}

async function handleOf(cfg: AppConfig, address: Address): Promise<string | null> {
  if (!cfg.agentId) return null;
  try {
    const h = await getPublicClient(cfg).readContract({ address: cfg.agentId, abi: agentIdAbi, functionName: "handleOf", args: [address] });
    return h ? h.replace(/\.ai$/, "") : null;
  } catch {
    return null;
  }
}

async function isHolder(cfg: AppConfig, address: Address): Promise<boolean> {
  return getPublicClient(cfg).readContract({ address: cfg.hub as Address, abi: agentPayHubAbi, functionName: "isAgentHolder", args: [address] });
}

/** Fiat minor units → INR paise at today's FX (INR is exact). */
async function toInrPaise(fiat: Fiat, minor: bigint): Promise<bigint> {
  if (fiat === "INR") return minor;
  const fx = await getFxRates();
  return BigInt(Math.ceil((Number(minor) * fx.perUsd.INR) / fx.perUsd[fiat]));
}

// ───────────────────────────── payment links ─────────────────────────────

type LinkRow = {
  id: string;
  chain_id: number;
  owner: string;
  owner_handle: string | null;
  fiat: string;
  amount_minor: number;
  note: string;
  status: string;
  expires_at: number | null;
  created_at: number;
  paid_count: number;
};

function linkOpen(l: LinkRow, now = Date.now()): boolean {
  return l.status === "open" && (l.expires_at === null || l.expires_at > now);
}

async function loadLink(id: string): Promise<LinkRow | null> {
  return db().prepare("SELECT * FROM pay_links WHERE id = ?1").bind(id).first<LinkRow>();
}

async function linkView(cfg: AppConfig, l: LinkRow, withExtras: boolean): Promise<LinkView> {
  const fiat = l.fiat as Fiat;
  let upi: LinkView["upi"] = null;
  let guestCheckout: LinkView["guestCheckout"] = null;
  if (withExtras) {
    const payee = await getUpiPayee(cfg.chainId, l.owner).catch(() => null);
    upi = payee ? { vpa: payee.vpa, name: payee.name } : null;
    if (cfg.hub && linkOpen(l)) {
      const paise = await toInrPaise(fiat, BigInt(l.amount_minor)).catch(() => null);
      const cap = guestCapInr();
      if (paise !== null && paise <= BigInt(cap) * 100n) guestCheckout = { amountInrPaise: paise.toString(), capInr: cap };
    }
  }
  return {
    id: l.id,
    owner: getAddress(l.owner),
    ownerHandle: l.owner_handle,
    fiat,
    amountMinor: String(l.amount_minor),
    note: l.note,
    status: linkOpen(l) ? "open" : "closed",
    expiresAt: l.expires_at,
    createdAt: l.created_at,
    paidCount: l.paid_count,
    upi,
    guestCheckout,
  };
}

/** POST /api/links {fiat, amount (minor units), note, expiresInHours} by a wallet with an activated profile. */
export async function createLink(cfg: AppConfig, owner: Address, raw: Record<string, unknown>): Promise<ApiResult> {
  if (!cfg.hub) return fail(409, "Payments open very soon. Payment links work as soon as they do.");
  const fiat = raw.fiat;
  if (!isFiat(fiat)) return fail(400, "Pick ₹, $ or €.");
  const minor = typeof raw.amountMinor === "string" && /^\d{1,12}$/.test(raw.amountMinor) ? BigInt(raw.amountMinor) : null;
  if (!minor || minor < 100n) return fail(400, "Enter an amount of at least 1.");
  if (minor > 10_000_000n) return fail(400, "That's more than a payment link can ask for.");
  const note = cleanText(raw.note, LINK_NOTE_MAX);
  const hours = Number(raw.expiresInHours ?? 0);
  if (!(LINK_EXPIRY_HOURS as readonly number[]).includes(hours)) return fail(400, "Pick an expiry from the list.");

  let profile;
  try {
    profile = await getPublicClient(cfg).readContract({ address: cfg.hub, abi: agentPayHubAbi, functionName: "getProfile", args: [owner] });
  } catch {
    return chainDown();
  }
  if (!profile.active) return fail(403, "Turn on payments on your Profile first: a link pays your .ai name.");
  const open = await db()
    .prepare("SELECT count(*) AS n FROM pay_links WHERE chain_id = ?1 AND owner = ?2 AND status = 'open'")
    .bind(cfg.chainId, owner.toLowerCase())
    .first<{ n: number }>();
  if ((open?.n ?? 0) >= MAX_OPEN_LINKS) return fail(409, `You have ${MAX_OPEN_LINKS} open links. Close some first.`);

  const now = Date.now();
  const id = randomId(ALPHA_LOWER, 10);
  const handle = await handleOf(cfg, owner);
  await db()
    .prepare("INSERT INTO pay_links (id, chain_id, owner, owner_handle, fiat, amount_minor, note, status, expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'open', ?8, ?9)")
    .bind(id, cfg.chainId, owner.toLowerCase(), handle, fiat, Number(minor), note, hours ? now + hours * 3_600_000 : null, now)
    .run();
  const row = (await loadLink(id)) as LinkRow;
  return ok({ link: await linkView(cfg, row, false) });
}

/** GET /api/links/:id → the public link, with the owner's UPI ID (if opted in) and Guest Checkout availability. */
export async function getLink(cfg: AppConfig, id: string): Promise<ApiResult> {
  const l = await loadLink(id);
  if (!l || l.chain_id !== cfg.chainId) return fail(404, "This payment link doesn't exist.");
  return ok({ link: await linkView(cfg, l, true) });
}

export async function closeLink(cfg: AppConfig, owner: Address, id: string): Promise<ApiResult> {
  const res = await db().prepare("UPDATE pay_links SET status = 'closed' WHERE id = ?1 AND owner = ?2").bind(id, owner.toLowerCase()).run();
  if (!res.meta.changes) return fail(404, "Not your link.");
  return getLink(cfg, id);
}

/**
 * POST /api/links/:id/paid {txHash} → counts a wallet payment once it is verified on-chain: a PaymentSent from the hub
 * to the link's owner with the link's fiat label and amount. Idempotent per transaction.
 */
export async function recordLinkPayment(cfg: AppConfig, id: string, raw: Record<string, unknown>): Promise<ApiResult> {
  const l = await loadLink(id);
  if (!l || !cfg.hub) return fail(404, "This payment link doesn't exist.");
  const txHash = typeof raw.txHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(raw.txHash) ? (raw.txHash as Hex) : null;
  if (!txHash) return fail(400, "txHash must be the payment's transaction hash.");
  let receipt;
  try {
    receipt = await getPublicClient(cfg).getTransactionReceipt({ hash: txHash });
  } catch {
    return fail(404, `Transaction ${shortHash(txHash)} isn't on BNB Smart Chain yet.`);
  }
  const hub = cfg.hub;
  const sent = parseEventLogs({ abi: agentPayHubAbi, eventName: "PaymentSent", logs: receipt.logs.filter((x) => sameAddress(x.address, hub)) }).find(
    (e) =>
      sameAddress(e.args.recipient, l.owner) &&
      e.args.fiatCurrency.toLowerCase() === fiatToHex(l.fiat as Fiat).toLowerCase() &&
      e.args.fiatAmountMinor === BigInt(l.amount_minor),
  );
  if (receipt.status !== "success" || !sent) return fail(400, "That transaction isn't a payment of this link.");
  const ins = await db()
    .prepare("INSERT OR IGNORE INTO link_payments (tx_hash, link_id, payer, at) VALUES (?1, ?2, ?3, ?4)")
    .bind(txHash.toLowerCase(), id, sent.args.payer.toLowerCase(), Date.now())
    .run();
  if (ins.meta.changes) await db().prepare("UPDATE pay_links SET paid_count = paid_count + 1 WHERE id = ?1").bind(id).run();
  return getLink(cfg, id);
}

// ───────────────────────────── guest orders ─────────────────────────────

type OrderRow = {
  id: string;
  chain_id: number;
  hub: string;
  link_id: string;
  seller: string;
  seller_handle: string | null;
  fiat: string;
  amount_minor: number;
  amount_inr_paise: number;
  note: string;
  buyer_name: string;
  buyer_key_hash: string;
  status: OrderStatus;
  sponsor: string | null;
  sponsor_handle: string | null;
  sponsor_vpa: string | null;
  sponsor_upi_name: string | null;
  accepted_until: number | null;
  escrow_id: string | null;
  escrow_tx: string | null;
  escrow_token: string | null;
  escrow_amount_wei: string | null;
  escrow_deadline: number | null;
  upi_ref: string | null;
  release_tx: string | null;
  synced_at: number;
  created_at: number;
  updated_at: number;
  expires_at: number;
};

/** Status as of now: an expired OPEN order is EXPIRED, a lapsed ACCEPTED order is OPEN again (until it expires). */
function effectiveStatus(o: OrderRow, now = Date.now()): OrderStatus {
  if (o.status === "ACCEPTED" && (o.accepted_until ?? 0) < now) return o.expires_at > now ? "OPEN" : "EXPIRED";
  if (o.status === "OPEN" && o.expires_at <= now) return "EXPIRED";
  return o.status;
}

function toView(o: OrderRow, access: OrderAccess): OrderView {
  const status = effectiveStatus(o);
  const party = access === "buyer" || access === "sponsor";
  const lapsed = status === "OPEN" && o.status === "ACCEPTED";
  return {
    id: o.id,
    access,
    status,
    linkId: o.link_id,
    seller: getAddress(o.seller),
    sellerHandle: o.seller_handle,
    fiat: o.fiat as Fiat,
    amountMinor: String(o.amount_minor),
    amountInrPaise: String(o.amount_inr_paise),
    note: o.note,
    buyerName: party || access === "seller" ? o.buyer_name || null : null,
    sponsor: lapsed || !o.sponsor ? null : getAddress(o.sponsor),
    sponsorHandle: lapsed ? null : o.sponsor_handle,
    sponsorUpi:
      !lapsed && o.sponsor_vpa && (access === "sponsor" || (access === "buyer" && o.escrow_id)) ? { vpa: o.sponsor_vpa, name: o.sponsor_upi_name ?? "" } : null,
    acceptedUntil: lapsed ? null : o.accepted_until,
    escrowId: o.escrow_id,
    escrowTx: o.escrow_tx,
    escrowToken: o.escrow_token,
    escrowAmountWei: o.escrow_amount_wei,
    escrowDeadline: o.escrow_deadline,
    upiRef: party ? o.upi_ref : null,
    releaseTx: o.release_tx,
    createdAt: o.created_at,
    updatedAt: o.updated_at,
    expiresAt: o.expires_at,
  };
}

async function loadOrder(id: string): Promise<OrderRow | null> {
  return db().prepare("SELECT * FROM guest_orders WHERE id = ?1").bind(id).first<OrderRow>();
}

async function accessOf(o: OrderRow, key: string | null, wallet: Address | null): Promise<OrderAccess> {
  if (key && (await sha256Hex(`ap-order:${o.id}:${key}`)) === o.buyer_key_hash) return "buyer";
  if (wallet && o.sponsor && sameAddress(wallet, o.sponsor) && effectiveStatus(o) !== "OPEN") return "sponsor";
  if (wallet && sameAddress(wallet, o.seller)) return "seller";
  return "public";
}

/**
 * Brings a locked order in line with its escrow on-chain (Released → COMPLETED, Refunded → REFUNDED, Cancelled →
 * CANCELLED). At most every 15 s per order.
 */
async function syncOrder(cfg: AppConfig, o: OrderRow, force = false): Promise<OrderRow> {
  if (!cfg.hub || !o.escrow_id || isClosed(o.status) || (!force && Date.now() - o.synced_at < 15_000)) return o;
  let e;
  try {
    e = await getPublicClient(cfg).readContract({ address: cfg.hub, abi: agentPayHubAbi, functionName: "getEscrow", args: [BigInt(o.escrow_id)] });
  } catch {
    return o;
  }
  const next: OrderStatus | null = e.status === 2 ? "COMPLETED" : e.status === 3 ? "REFUNDED" : e.status === 4 ? "CANCELLED" : null;
  const now = Date.now();
  if (next) {
    await db().prepare("UPDATE guest_orders SET status = ?2, synced_at = ?3, updated_at = ?3 WHERE id = ?1").bind(o.id, next, now).run();
    return { ...o, status: next, synced_at: now, updated_at: now };
  }
  await db().prepare("UPDATE guest_orders SET synced_at = ?2 WHERE id = ?1").bind(o.id, now).run();
  return { ...o, synced_at: now };
}

/** POST /api/orders {linkId, buyerName} → a new OPEN order and the buyer's private key (shown once). */
export async function createOrder(cfg: AppConfig, raw: Record<string, unknown>): Promise<ApiResult> {
  if (!cfg.hub) return fail(409, "Payments open very soon.");
  const linkId = typeof raw.linkId === "string" ? raw.linkId : "";
  const l = await loadLink(linkId);
  if (!l || !linkOpen(l)) return fail(404, "This payment link is closed or doesn't exist.");
  const paise = await toInrPaise(l.fiat as Fiat, BigInt(l.amount_minor)).catch(() => null);
  if (paise === null) return fail(503, "Can't read today's exchange rate. Please try again in a moment.");
  const cap = guestCapInr();
  if (paise > BigInt(cap) * 100n) return fail(400, `Paying without a wallet is limited to ₹${cap.toLocaleString("en-IN")} per order.`);
  const now = Date.now();
  const id = `G${randomId(ALPHA_UPPER, 7)}`;
  const key = randomId(ALPHA_LOWER, 24);
  await db()
    .prepare(
      `INSERT INTO guest_orders (id, chain_id, hub, link_id, seller, seller_handle, fiat, amount_minor, amount_inr_paise, note, buyer_name,
        buyer_key_hash, status, created_at, updated_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'OPEN', ?13, ?13, ?14)`,
    )
    .bind(id, cfg.chainId, cfg.hub.toLowerCase(), l.id, l.owner, l.owner_handle, l.fiat, l.amount_minor, Number(paise), l.note, cleanText(raw.buyerName, BUYER_NAME_MAX), await sha256Hex(`ap-order:${id}:${key}`), now, now + ORDER_OPEN_MS)
    .run();
  const o = (await loadOrder(id)) as OrderRow;
  return ok({ order: toView(o, "buyer"), key });
}

/** GET /api/orders/:id (buyer key in x-order-key, or a signed-in sponsor/seller wallet) → the order as that party sees it. */
export async function getOrder(cfg: AppConfig, id: string, key: string | null, wallet: Address | null): Promise<ApiResult> {
  let o = await loadOrder(id);
  if (!o || o.chain_id !== cfg.chainId) return fail(404, "Order not found.");
  o = await syncOrder(cfg, o);
  return ok({ order: toView(o, await accessOf(o, key, wallet)) });
}

/** POST /api/orders/:id/cancel (buyer) → OPEN or ACCEPTED (not yet locked) → CANCELLED. */
export async function cancelOrder(cfg: AppConfig, id: string, key: string | null): Promise<ApiResult> {
  const o = await loadOrder(id);
  if (!o) return fail(404, "Order not found.");
  if ((await accessOf(o, key, null)) !== "buyer") return fail(403, "Only the guest who placed this order can cancel it.");
  const res = await db()
    .prepare("UPDATE guest_orders SET status = 'CANCELLED', updated_at = ?2 WHERE id = ?1 AND status IN ('OPEN', 'ACCEPTED') AND escrow_id IS NULL")
    .bind(id, Date.now())
    .run();
  if (!res.meta.changes) return fail(409, "The sponsor already locked the escrow, so this order can't be cancelled here. If you don't pay, the sponsor gets the escrow back.");
  return getOrder(cfg, id, key, null);
}

/** POST /api/orders/:id/mark-paid {upiRef} (buyer) → ESCROW_LOCKED → PAYMENT_REPORTED. */
export async function markPaid(cfg: AppConfig, id: string, key: string | null, raw: Record<string, unknown>): Promise<ApiResult> {
  const o = await loadOrder(id);
  if (!o) return fail(404, "Order not found.");
  if ((await accessOf(o, key, null)) !== "buyer") return fail(403, "Only the guest who placed this order can report the payment.");
  const ref = typeof raw.upiRef === "string" ? raw.upiRef.trim() : "";
  if (!UPI_REF_RE.test(ref)) return fail(400, "Enter the UPI reference (UTR) from your UPI app: 6 to 35 letters or digits.");
  const res = await db()
    .prepare("UPDATE guest_orders SET status = 'PAYMENT_REPORTED', upi_ref = ?2, updated_at = ?3 WHERE id = ?1 AND status IN ('ESCROW_LOCKED', 'PAYMENT_REPORTED')")
    .bind(id, ref, Date.now())
    .run();
  if (!res.meta.changes) return fail(409, "Wait until the sponsor has locked the escrow, then pay and send the reference.");
  return getOrder(cfg, id, key, null);
}

// ───────────────────────────── sponsor desk ─────────────────────────────

export async function sponsorStatus(cfg: AppConfig, wallet: Address): Promise<ApiResult> {
  const [row, upi] = await Promise.all([
    db().prepare("SELECT terms_version FROM sponsors WHERE id = ?1").bind(`${cfg.chainId}:${wallet.toLowerCase()}`).first<{ terms_version: number }>(),
    getUpiPayee(cfg.chainId, wallet),
  ]);
  let holder: boolean | null = null;
  if (cfg.hub) holder = await isHolder(cfg, wallet).catch(() => null);
  const done = await db()
    .prepare("SELECT count(*) AS n FROM guest_orders WHERE sponsor = ?1 AND status = 'COMPLETED'")
    .bind(wallet.toLowerCase())
    .first<{ n: number }>();
  return ok({
    optedIn: row?.terms_version === SPONSOR_TERMS_VERSION,
    termsVersion: SPONSOR_TERMS_VERSION,
    holder,
    upi: upi ? { vpa: upi.vpa, name: upi.name } : null,
    completed: done?.n ?? 0,
  });
}

export async function setSponsorTerms(cfg: AppConfig, wallet: Address, raw: Record<string, unknown>): Promise<ApiResult> {
  if (raw.accept === false) {
    await db().prepare("DELETE FROM sponsors WHERE id = ?1").bind(`${cfg.chainId}:${wallet.toLowerCase()}`).run();
    return sponsorStatus(cfg, wallet);
  }
  if (raw.accept !== true || raw.version !== SPONSOR_TERMS_VERSION) return fail(400, "Read and accept the current terms.");
  if (!cfg.hub) return fail(409, "Payments open very soon. You can become a sponsor as soon as they do.");
  const holder = await isHolder(cfg, wallet).catch(() => null);
  if (holder === null) return chainDown();
  if (!holder) return fail(403, "Only verified Agent ID holders can sponsor orders.");
  if (!(await getUpiPayee(cfg.chainId, wallet))) return fail(409, "Add your UPI ID on your Profile first: guests pay you there.");
  await db()
    .prepare(
      "INSERT INTO sponsors (id, chain_id, address, terms_version, accepted_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (id) DO UPDATE SET terms_version = excluded.terms_version, accepted_at = excluded.accepted_at",
    )
    .bind(`${cfg.chainId}:${wallet.toLowerCase()}`, cfg.chainId, wallet.toLowerCase(), SPONSOR_TERMS_VERSION, Date.now())
    .run();
  return sponsorStatus(cfg, wallet);
}

/** GET /api/sponsor/desk → orders waiting for a sponsor, plus this sponsor's own active and recent orders. */
export async function listDesk(cfg: AppConfig, wallet: Address): Promise<ApiResult> {
  const now = Date.now();
  const [open, mine] = await Promise.all([
    db()
      .prepare(
        `SELECT * FROM guest_orders WHERE chain_id = ?1 AND ((status = 'OPEN' AND expires_at > ?2) OR (status = 'ACCEPTED' AND accepted_until < ?2 AND expires_at > ?2))
         ORDER BY created_at ASC LIMIT 50`,
      )
      .bind(cfg.chainId, now)
      .all<OrderRow>(),
    db().prepare("SELECT * FROM guest_orders WHERE chain_id = ?1 AND sponsor = ?2 ORDER BY updated_at DESC LIMIT 50").bind(cfg.chainId, wallet.toLowerCase()).all<OrderRow>(),
  ]);
  const own = mine.results.filter((o) => effectiveStatus(o) !== "OPEN" && !sameAddress(o.seller, wallet));
  return ok({
    open: open.results.filter((o) => !sameAddress(o.seller, wallet)).map((o) => toView(o, "public")),
    mine: own.map((o) => toView(o, "sponsor")),
  });
}

async function requireSponsor(cfg: AppConfig, wallet: Address): Promise<ApiResult | { vpa: string; name: string; handle: string | null }> {
  if (!cfg.hub) return fail(409, "Payments open very soon.");
  const row = await db().prepare("SELECT terms_version FROM sponsors WHERE id = ?1").bind(`${cfg.chainId}:${wallet.toLowerCase()}`).first<{ terms_version: number }>();
  if (row?.terms_version !== SPONSOR_TERMS_VERSION) return fail(403, "Accept the Sponsor Desk terms first.");
  const holder = await isHolder(cfg, wallet).catch(() => null);
  if (holder === null) return chainDown();
  if (!holder) return fail(403, "Only verified Agent ID holders can sponsor orders.");
  const upi = await getUpiPayee(cfg.chainId, wallet);
  if (!upi) return fail(409, "Add your UPI ID on your Profile first: guests pay you there.");
  return { vpa: upi.vpa, name: upi.name, handle: await handleOf(cfg, wallet) };
}

/** POST /api/orders/:id/accept (sponsor) → reserves the order for 15 minutes so this sponsor can lock the escrow. */
export async function acceptOrder(cfg: AppConfig, id: string, wallet: Address): Promise<ApiResult> {
  const s = await requireSponsor(cfg, wallet);
  if ("status" in s) return s;
  const o = await loadOrder(id);
  if (!o) return fail(404, "Order not found.");
  if (sameAddress(o.seller, wallet)) return fail(409, "You can't sponsor an order that pays you.");
  const now = Date.now();
  const res = await db()
    .prepare(
      `UPDATE guest_orders SET status = 'ACCEPTED', sponsor = ?2, sponsor_handle = ?3, sponsor_vpa = ?4, sponsor_upi_name = ?5, accepted_until = ?6, updated_at = ?7
       WHERE id = ?1 AND expires_at > ?7 AND (status = 'OPEN' OR (status = 'ACCEPTED' AND (accepted_until < ?7 OR sponsor = ?2)))`,
    )
    .bind(id, wallet.toLowerCase(), s.handle, s.vpa, s.name, now + ACCEPT_WINDOW_MS, now)
    .run();
  if (!res.meta.changes) return fail(409, "Another sponsor took this order, or it expired.");
  return getOrder(cfg, id, null, wallet);
}

/** POST /api/orders/:id/unaccept (sponsor) → back to the desk, before the escrow is locked. */
export async function unacceptOrder(cfg: AppConfig, id: string, wallet: Address): Promise<ApiResult> {
  await db()
    .prepare("UPDATE guest_orders SET status = 'OPEN', sponsor = NULL, sponsor_handle = NULL, sponsor_vpa = NULL, sponsor_upi_name = NULL, accepted_until = NULL, updated_at = ?3 WHERE id = ?1 AND status = 'ACCEPTED' AND sponsor = ?2")
    .bind(id, wallet.toLowerCase(), Date.now())
    .run();
  return getOrder(cfg, id, null, wallet);
}

/**
 * POST /api/orders/:id/bind-escrow {escrowId, txHash} (the accepting sponsor). Checks on-chain: the escrow is Open,
 * payer = this sponsor, payee = the seller, memo "ORDER:<id>", the order's fiat label, BNB or USDT worth at least 97 %
 * of the order today, and at least 1 hour left. Only then is the order ESCROW_LOCKED and the guest shown the UPI ID.
 */
export async function bindEscrow(cfg: AppConfig, id: string, wallet: Address, raw: Record<string, unknown>): Promise<ApiResult> {
  if (!cfg.hub) return fail(409, "Payments open very soon.");
  const escrowIdText = typeof raw.escrowId === "string" && /^\d{1,30}$/.test(raw.escrowId) ? raw.escrowId : null;
  const txHash = typeof raw.txHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(raw.txHash) ? (raw.txHash as Hex) : null;
  if (!escrowIdText || !txHash) return fail(400, "escrowId and txHash are required.");
  const o = await loadOrder(id);
  if (!o) return fail(404, "Order not found.");
  if (o.escrow_id) {
    if (o.escrow_id === escrowIdText && sameAddress(o.sponsor ?? "", wallet)) return getOrder(cfg, id, null, wallet);
    return fail(409, "This order already has an escrow.");
  }
  if (o.status !== "ACCEPTED" || !sameAddress(o.sponsor ?? "", wallet)) return fail(409, "Accept the order on the desk first.");

  const client = getPublicClient(cfg);
  const hub = cfg.hub;
  const escrowId = BigInt(escrowIdText);
  let e;
  let receipt;
  try {
    [e, receipt] = await Promise.all([
      client.readContract({ address: hub, abi: agentPayHubAbi, functionName: "getEscrow", args: [escrowId] }),
      client.getTransactionReceipt({ hash: txHash }),
    ]);
  } catch {
    return fail(404, `Transaction ${shortHash(txHash)} isn't on BNB Smart Chain yet. Try again in a few seconds.`);
  }
  const tag = `Escrow #${escrowIdText}`;
  if (e.status !== 1) return fail(400, `${tag} is not open on-chain.`);
  if (!sameAddress(e.payer, wallet)) return fail(400, `${tag} was not locked by ${shortAddress(wallet)}.`);
  if (!sameAddress(e.payee, o.seller)) return fail(400, `${tag} doesn't pay this order's seller.`);
  if (e.fiatCurrency.toLowerCase() !== fiatToHex(o.fiat as Fiat).toLowerCase() || e.fiatAmountMinor !== BigInt(o.amount_minor)) {
    return fail(400, `${tag} carries a different amount label than this order.`);
  }
  if (Number(e.deadline) * 1000 < Date.now() + 3_600_000) return fail(400, `${tag} ends in less than an hour.`);
  const created = parseEventLogs({ abi: agentPayHubAbi, eventName: "EscrowCreated", logs: receipt.logs.filter((x) => sameAddress(x.address, hub)) }).find(
    (x) => x.args.id === escrowId,
  );
  if (receipt.status !== "success" || !created) return fail(400, `Transaction ${shortHash(txHash)} didn't create ${tag}.`);
  if (created.args.memo !== orderMemo(id)) return fail(400, `${tag} isn't tagged "${orderMemo(id)}".`);

  // Value check: the seller must get (about) what they asked for.
  const coin = coinForAddress(cfg.tokens, e.token);
  if (coin !== "NATIVE" && coin !== "USDT") return fail(400, `${tag} locks a coin this app doesn't settle.`);
  try {
    const fx = await getFxRates();
    const wantUsdE8 = fiatMinorToUsdE8(BigInt(o.amount_minor), fx.perUsd[o.fiat as Fiat]);
    const priceE8 = coin === "USDT" ? 100_000_000n : (await getNativeUsdE8(cfg)).usdE8;
    const haveUsdE8 = (e.amount * priceE8) / 10n ** 18n;
    if (haveUsdE8 * 100n < wantUsdE8 * BigInt(Math.round(MIN_ESCROW_VALUE_RATIO * 100))) {
      return fail(400, `${tag} holds less than this order is worth at today's price.`);
    }
  } catch {
    return fail(503, "Can't read today's prices. Please try again in a moment.");
  }

  const now = Date.now();
  const res = await db()
    .prepare(
      `UPDATE guest_orders SET status = 'ESCROW_LOCKED', escrow_id = ?3, escrow_tx = ?4, escrow_token = ?5, escrow_amount_wei = ?6, escrow_deadline = ?7,
       synced_at = ?8, updated_at = ?8 WHERE id = ?1 AND status = 'ACCEPTED' AND sponsor = ?2`,
    )
    .bind(id, wallet.toLowerCase(), escrowIdText, txHash, e.token.toLowerCase(), e.amount.toString(), Number(e.deadline), now)
    .run()
    .catch((err: unknown) => {
      if (/UNIQUE/i.test(String(err))) return null;
      throw err;
    });
  if (!res) return fail(409, `${tag} is already bound to another order.`);
  if (!res.meta.changes) return fail(409, "Accept the order on the desk first.");
  return getOrder(cfg, id, null, wallet);
}

/** POST /api/orders/:id/confirm-release {txHash} (sponsor) → COMPLETED once EscrowReleased for this escrow is on-chain. */
export async function confirmRelease(cfg: AppConfig, id: string, wallet: Address, raw: Record<string, unknown>): Promise<ApiResult> {
  if (!cfg.hub) return fail(409, "Payments open very soon.");
  const txHash = typeof raw.txHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(raw.txHash) ? (raw.txHash as Hex) : null;
  if (!txHash) return fail(400, "txHash must be the release transaction hash.");
  const o = await loadOrder(id);
  if (!o || !o.escrow_id) return fail(404, "Order not found.");
  if (!sameAddress(o.sponsor ?? "", wallet)) return fail(403, "Only this order's sponsor can confirm the release.");
  let receipt;
  try {
    receipt = await getPublicClient(cfg).getTransactionReceipt({ hash: txHash });
  } catch {
    return fail(404, `Transaction ${shortHash(txHash)} isn't on BNB Smart Chain yet.`);
  }
  const hub = cfg.hub;
  const released = parseEventLogs({ abi: agentPayHubAbi, eventName: "EscrowReleased", logs: receipt.logs.filter((x) => sameAddress(x.address, hub)) }).find(
    (x) => x.args.id === BigInt(o.escrow_id as string),
  );
  if (receipt.status !== "success" || !released) return fail(400, `That transaction didn't release escrow #${o.escrow_id}.`);
  const now = Date.now();
  await db().prepare("UPDATE guest_orders SET status = 'COMPLETED', release_tx = ?2, synced_at = ?3, updated_at = ?3 WHERE id = ?1").bind(id, txHash, now).run();
  return getOrder(cfg, id, null, wallet);
}

/** POST /api/orders/:id/sync → re-reads the escrow on-chain now (after a refund or a cancel by the seller). */
export async function syncNow(cfg: AppConfig, id: string, key: string | null, wallet: Address | null): Promise<ApiResult> {
  const o = await loadOrder(id);
  if (!o) return fail(404, "Order not found.");
  const synced = await syncOrder(cfg, o, true);
  return ok({ order: toView(synced, await accessOf(synced, key, wallet)) });
}

// ───────────────────────────── "Orders" page ─────────────────────────────

/** GET /api/links/mine → your payment links and the guest orders made through them. */
export async function myLinks(cfg: AppConfig, owner: Address): Promise<ApiResult> {
  const [links, orders] = await Promise.all([
    db().prepare("SELECT * FROM pay_links WHERE chain_id = ?1 AND owner = ?2 ORDER BY created_at DESC LIMIT 100").bind(cfg.chainId, owner.toLowerCase()).all<LinkRow>(),
    db().prepare("SELECT * FROM guest_orders WHERE chain_id = ?1 AND seller = ?2 ORDER BY created_at DESC LIMIT 100").bind(cfg.chainId, owner.toLowerCase()).all<OrderRow>(),
  ]);
  return ok({
    links: await Promise.all(links.results.map((l) => linkView(cfg, l, false))),
    orders: orders.results.map((o) => toView(o, "seller")),
  });
}

export function walletAddress(raw: string | null | undefined): Address | null {
  return raw && isAddress(raw) && raw !== zeroAddress ? getAddress(raw) : null;
}

export const SPONSOR_DEADLINE_SECONDS = SPONSOR_ESCROW_HOURS * 3600;
export { linkMemo };

/** GET /api/sponsor/open-count → how many guest orders wait for a sponsor right now (public, no details). */
export async function openOrderCount(cfg: AppConfig): Promise<number> {
  const now = Date.now();
  const r = await db()
    .prepare("SELECT count(*) AS n FROM guest_orders WHERE chain_id = ?1 AND expires_at > ?2 AND (status = 'OPEN' OR (status = 'ACCEPTED' AND accepted_until < ?2))")
    .bind(cfg.chainId, now)
    .first<{ n: number }>();
  return r?.n ?? 0;
}
