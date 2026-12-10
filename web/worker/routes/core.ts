import { Hono } from "hono";
import { getAddress, isAddress } from "viem";
import { z } from "zod";
import { agentPayHubAbi } from "@/lib/abi";
import { db } from "@/lib/bindings.server";
import { getPublicClient, readPublicProfile, resolveOptedIn } from "@/lib/chain.server";
import { getCoinStatus } from "@/lib/coins.server";
import { getAppConfig } from "@/lib/config.server";
import { formatUsd, usdE8ToNumber } from "@/lib/fiat";
import { bad, json, NO_STORE, rateLimit, readJsonBody, teamWallets, tooMany } from "@/lib/guard.server";
import { indexState, publicActivity, queryEvents, uniqueUsers } from "@/lib/indexer.server";
import { estimateActionGas, type GasAction } from "@/lib/pricing.server";
import { buildQuote } from "@/lib/quote.server";
import { loadReceipt } from "@/lib/receipt.server";
import { stripeEnabled } from "@/lib/stripe.server";
import { cached } from "../cache";
import type { Env } from "../env";

/** Public read routes, analytics, testers and receipts. Everything here is a few ms of CPU at most. */
export const core = new Hono<Env>();

const PKG_VERSION = "0.2.0";

core.get("/api/config", () => {
  const cfg = getAppConfig();
  return json({
    ok: !!cfg.hub,
    launched: !!cfg.hub,
    mode: cfg.mode,
    chainId: cfg.chainId,
    chainName: cfg.chainName,
    hub: cfg.hub,
    agentId: cfg.agentId,
    usdt: cfg.usdt,
    native: "0x0000000000000000000000000000000000000000",
    tokens: cfg.tokens,
    deployBlock: cfg.deployBlock,
    configSource: cfg.configSource,
    orderStorage: "d1",
  });
});

/**
 * GET /api/health → version, commit, chain, RPC status, hub code check, database and indexer progress.
 * 200 when everything that is configured works. Before launch (no hub address yet) that means RPC + database; the
 * contract values are listed in `missingConfig`. 503 when something configured is down.
 */
core.get("/api/health", async () => {
  const cfg = getAppConfig();
  const started = Date.now();
  const rpc: { ok: boolean; latestBlock: number | null; latencyMs: number | null; error: string | null } = { ok: false, latestBlock: null, latencyMs: null, error: null };
  let hubDeployed = false;
  try {
    const client = getPublicClient(cfg);
    const [block, code] = await Promise.all([client.getBlockNumber(), cfg.hub ? client.getCode({ address: cfg.hub }) : Promise.resolve(undefined)]);
    rpc.ok = true;
    rpc.latestBlock = Number(block);
    rpc.latencyMs = Date.now() - started;
    hubDeployed = !!code && code !== "0x";
  } catch (error) {
    rpc.error = (error as Error).message?.split("\n")[0]?.slice(0, 160) ?? "unreachable";
  }
  let database: { ok: boolean; backend: string; error: string | null } = { ok: true, backend: "d1", error: null };
  try {
    await db().prepare("SELECT 1").first();
  } catch (error) {
    database = { ok: false, backend: "d1", error: (error as Error).message?.slice(0, 120) ?? "unreachable" };
  }
  let indexer: Record<string, unknown> = { ok: !cfg.hub, note: cfg.hub ? undefined : "starts when the hub address is set" };
  if (cfg.hub && database.ok) {
    try {
      const s = await indexState(cfg);
      const lag = rpc.latestBlock !== null ? Math.max(0, rpc.latestBlock - s.lastIndexedBlock) : null;
      indexer = { ok: !s.lastError && lag !== null && lag < 2_000, ...s, lagBlocks: lag };
    } catch (error) {
      indexer = { ok: false, error: (error as Error).message?.slice(0, 160) };
    }
  }
  const missingConfig: string[] = ["NEXT_PUBLIC_HUB_ADDRESS", "NEXT_PUBLIC_DEPLOY_BLOCK", "NEXT_PUBLIC_SITE_URL", "AUTH_SECRET"].filter((k) => !(process.env[k] ?? "").trim());
  const contractMissing: string[] = missingConfig.filter((k) => k === "NEXT_PUBLIC_HUB_ADDRESS" || k === "NEXT_PUBLIC_DEPLOY_BLOCK");
  const otherMissing = missingConfig.filter((k) => !contractMissing.includes(k));
  const launched = !!cfg.hub;
  const ok = rpc.ok && database.ok && otherMissing.length === 0 && (!launched || (hubDeployed && indexer.ok === true));
  return json(
    {
      ok,
      launched,
      version: PKG_VERSION,
      commit: process.env.APP_COMMIT ?? "local",
      env: process.env["APP_ENV"] ?? "local",
      mode: cfg.mode,
      chainId: cfg.chainId,
      hub: cfg.hub,
      hubDeployed,
      rpc,
      db: database,
      indexer,
      missingConfig,
      // Optional: card payments on payment links. Reported, never part of `ok`.
      stripe: { enabled: stripeEnabled(), mode: (process.env["STRIPE_SECRET_KEY"] ?? "").startsWith("sk_live_") ? "live" : "test" },
      tookMs: Date.now() - started,
      time: new Date().toISOString(),
    },
    ok ? 200 : 503,
  );
});

const FUNNEL = ["visit", "wallet_connected", "right_chain", "has_agent_id", "claim_started", "claim_completed", "profile_activated", "first_tx_sent", "shared_link", "feedback_sent"];

async function funnelCounts(chainId: number, team: Set<string>): Promise<Record<string, number> | null> {
  try {
    const { results } = await db()
      .prepare("SELECT event, address FROM funnel WHERE chain_id = ?1")
      .bind(chainId)
      .all<{ event: string; address: string | null }>();
    const counts: Record<string, number> = Object.fromEntries(FUNNEL.map((e) => [e, 0]));
    for (const r of results) if (r.event in counts && !(r.address && team.has(r.address))) counts[r.event] += 1;
    return counts;
  } catch {
    return null;
  }
}

/**
 * GET /api/stats → the contract's stats() plus team-excluded numbers from the indexer and the funnel counts.
 * Before launch: 200 {ok:false, launched:false} so the UI hides the row (never "offline", never fake).
 */
core.get("/api/stats", async () => {
  const cfg = getAppConfig();
  const headers = { "Cache-Control": "public, max-age=5" };
  if (!cfg.hub) return json({ ok: false, launched: false, error: "The AgentPayHub contract isn't deployed yet." }, 200, headers);
  try {
    const body = await cached(`stats:${cfg.hub}`, 5_000, async () => {
      const [onchainUsers, totalActions, totalUsdVolumeE8] = await getPublicClient(cfg).readContract({ address: cfg.hub!, abi: agentPayHubAbi, functionName: "stats" });
      const usd = usdE8ToNumber(totalUsdVolumeE8);
      const team = teamWallets();
      const [users, funnel, activity] = await Promise.all([uniqueUsers(cfg, team).catch(() => null), funnelCounts(cfg.chainId, team), publicActivity(cfg, team).catch(() => null)]);
      const publicUsd = activity ? usdE8ToNumber(activity.usdVolumeE8) : null;
      return {
        ok: true,
        launched: true,
        uniqueUsers: Number(onchainUsers),
        totalActions: Number(totalActions),
        totalUsdVolume: Number(usd.toFixed(2)),
        totalUsdVolumeE8: totalUsdVolumeE8.toString(),
        totalUsdVolumeFormatted: formatUsd(usd),
        realUsers: users?.real ?? null,
        realUsers24h: users?.real24h ?? null,
        publicActions: activity?.actions ?? null,
        publicUsdVolume: publicUsd === null ? null : Number(publicUsd.toFixed(2)),
        teamWalletsExcluded: team.size,
        funnel,
        chainId: cfg.chainId,
        mode: cfg.mode,
        hub: cfg.hub,
      };
    });
    return json(body, 200, headers);
  } catch {
    return json({ ok: false, launched: true, error: "Could not reach the chain" }, 503, NO_STORE);
  }
});

const NAMES = ["PaymentSent", "EscrowCreated", "EscrowReleased", "EscrowCancelled", "EscrowRefunded", "SplitCreated", "SplitSharePaid", "SplitClosed", "ProfileActivated", "ProfileDeactivated"];

/**
 * GET /api/activity?address=0x…   → that wallet's indexed hub events (newest first)
 * GET /api/activity?split=<id>     → one split bill's events (progress view)
 * GET /api/activity?escrow=<id>    → one escrow's events (timeline)
 * GET /api/activity                → the latest hub events with no identities (Live Pulse)
 */
core.get("/api/activity", async (c) => {
  if (!(await rateLimit(c.req.raw, "activity", "read"))) return tooMany();
  const cfg = getAppConfig();
  if (!cfg.hub) return json({ ok: true, launched: false, events: [] }, 200, { "Cache-Control": "public, max-age=30" });
  const address = c.req.query("address") ?? null;
  const split = c.req.query("split") ?? null;
  const escrow = c.req.query("escrow") ?? null;
  if (address && !isAddress(address)) return bad("Not a wallet address");
  for (const id of [split, escrow]) if (id !== null && !/^\d{1,12}$/.test(id)) return bad("Bad id");
  const names = split ? NAMES.filter((n) => n.startsWith("Split")) : escrow ? NAMES.filter((n) => n.startsWith("Escrow")) : NAMES;
  const limit = Number(c.req.query("limit") ?? 50);
  const anonymous = !address && !split && !escrow;
  const rows = await cached(`act:${address}:${split}:${escrow}:${limit}`, 5_000, () => queryEvents(cfg, { party: address ?? undefined, names, id: split ?? escrow ?? undefined, limit }));
  return json(
    {
      ok: true,
      launched: true,
      events: rows.map((e) => ({
        name: e.name,
        block: e.block,
        at: e.at,
        txHash: e.txHash,
        url: cfg.explorerTxBase ? `${cfg.explorerTxBase}${e.txHash}` : null,
        ...(anonymous ? {} : { args: e.args }),
      })),
    },
    200,
    { "Cache-Control": "public, max-age=5" },
  );
});

/** GET /api/coins → the settlement coins: address, hub.allowedToken, live USD price. */
core.get("/api/coins", async () => {
  try {
    const coins = await cached("coins", 30_000, () => getCoinStatus(getAppConfig()));
    return json({ ok: true, coins }, 200, { "Cache-Control": "public, max-age=30" });
  } catch (error) {
    console.error("[api/coins]", (error as Error).message);
    return json({ ok: false, error: "Coins unavailable" }, 503);
  }
});

const GAS_ACTIONS: GasAction[] = ["activate", "payNative", "payToken", "escrowCreate", "splitCreate", "splitShare"];

/** GET /api/gas → the network fee of each composer action in BNB and ₹, at the live gas price (null if not live). */
core.get("/api/gas", async (c) => {
  if (!(await rateLimit(c.req.raw, "gas", "read"))) return tooMany();
  const est = await cached("gas", 30_000, () => estimateActionGas(getAppConfig(), GAS_ACTIONS));
  const live = est && !Object.values(est).some((e) => e.fallback) ? est : null;
  return json({ ok: true, estimates: live }, 200, { "Cache-Control": "public, max-age=30" });
});

/**
 * GET /api/quote?fiat=INR|USD|EUR&amount=50&token=NATIVE|USDT&action=pay|escrow|split|share&recipient=&memo=
 *   optional: from=<sender>, durationHours= (escrow/split), shares= (split), id= (share).
 */
core.get("/api/quote", async (c) => {
  if (!(await rateLimit(c.req.raw, "quote", "read"))) return tooMany();
  try {
    const params = new URL(c.req.url).searchParams;
    const { status, body } = await cached(`quote:${params.toString()}`, 15_000, () => buildQuote(getAppConfig(), params));
    return json(body, status, { "Cache-Control": "public, max-age=15" });
  } catch (error) {
    console.error("[api/quote]", (error as Error).message);
    return json({ ok: false, error: "Quote failed" }, 500);
  }
});

/** GET /api/resolve/:name → the address behind an opted-in .ai name. Anyone else gets the same 404. */
core.get("/api/resolve/:name", async (c) => {
  if (!(await rateLimit(c.req.raw, "resolve", "read"))) return tooMany();
  const handle = decodeURIComponent(c.req.param("name")).trim().replace(/^@/, "");
  if (!/^[a-z0-9-]{1,63}(\.ai)?$/i.test(handle)) return bad("Use an Agent ID name like <their-name>.ai");
  const cfg = getAppConfig();
  if (!cfg.hub) return json({ ok: false, launched: false, error: "The AgentPayHub contract isn't deployed yet." }, 404, NO_STORE);
  try {
    const p = await cached(`resolve:${handle.toLowerCase()}`, 15_000, () => resolveOptedIn(cfg, handle));
    if (!p) return json({ ok: false, error: "Not found, or this Agent ID hasn't turned on payments." }, 404, { "Cache-Control": "public, max-age=15" });
    return json({ ok: true, name: `${p.handle ?? handle.replace(/\.ai$/i, "")}.ai`, address: p.address, trustScore: p.uniqueTrustedPayers, active: true }, 200, { "Cache-Control": "public, max-age=30" });
  } catch {
    return bad("Can't reach the network right now", 503);
  }
});

/** GET /api/reverse/:address → its .ai name, only when that wallet opted in. Otherwise 404. */
core.get("/api/reverse/:address", async (c) => {
  if (!(await rateLimit(c.req.raw, "reverse", "read"))) return tooMany();
  const address = c.req.param("address");
  if (!isAddress(address)) return bad("Not a wallet address");
  const cfg = getAppConfig();
  if (!cfg.hub) return json({ ok: false, launched: false, error: "The AgentPayHub contract isn't deployed yet." }, 404, NO_STORE);
  try {
    const p = await readPublicProfile(cfg, getAddress(address));
    if (!p.active || !p.handle) return json({ ok: false, error: "Not found" }, 404, { "Cache-Control": "public, max-age=15" });
    return json({ ok: true, address: p.address, name: `${p.handle}.ai`, trustScore: p.uniqueTrustedPayers }, 200, { "Cache-Control": "public, max-age=30" });
  } catch {
    return bad("Can't reach the network right now", 503);
  }
});

// ---------- analytics (never fail the page) ----------

const EVENTS = ["visit", "wallet_connected", "right_chain", "has_agent_id", "claim_started", "claim_completed", "profile_activated", "first_tx_sent", "shared_link", "feedback_sent"] as const;
const EventBody = z.object({
  event: z.enum(EVENTS),
  vid: z.string().regex(/^[0-9a-f]{8,64}$/),
  address: z.string().regex(/^0x[0-9a-f]{40}$/).nullable().optional(),
  ref: z.string().regex(/^[a-z0-9-]{1,63}$/).nullable().optional(),
  chainId: z.number().int().nullable().optional(),
  path: z.string().max(200).optional(),
});

/** POST /api/events → one funnel step, stored once per (step, wallet or browser). No IP, user agent or cookies. */
core.post("/api/events", async (c) => {
  if (!(await rateLimit(c.req.raw, "events", "write"))) return tooMany();
  const parsed = EventBody.safeParse(await readJsonBody(c.req.raw));
  if (!parsed.success) return bad("bad event");
  const cfg = getAppConfig();
  const e = parsed.data;
  const who = e.address ?? `v:${e.vid}`;
  c.executionCtx.waitUntil(
    db()
      .prepare("INSERT OR IGNORE INTO funnel (id, chain_id, event, address, vid, ref, path, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)")
      .bind(`${cfg.chainId}:${e.event}:${who}`, cfg.chainId, e.event, e.address ?? null, e.vid, e.ref ?? null, e.path ?? null, Date.now())
      .run()
      .catch(() => null),
  );
  return new Response(null, { status: 204 });
});

const FeedbackBody = z.object({
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/).nullable().optional(),
  rating: z.number().int().min(1).max(5),
  confused: z.string().trim().max(1_000).optional().default(""),
  wouldUse: z.enum(["yes", "maybe", "no"]),
  txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).nullable().optional(),
  ref: z.string().regex(/^[a-z0-9-]{1,63}$/).nullable().optional(),
});

/** POST /api/feedback → stores tester feedback (wallet address, rating, two answers). */
core.post("/api/feedback", async (c) => {
  if (!(await rateLimit(c.req.raw, "feedback", "strict"))) return tooMany();
  const parsed = FeedbackBody.safeParse(await readJsonBody(c.req.raw));
  if (!parsed.success) return bad("Please pick a rating and an answer.");
  const f = parsed.data;
  try {
    await db()
      .prepare("INSERT INTO feedback (chain_id, address, rating, confused, would_use, tx_hash, ref, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)")
      .bind(getAppConfig().chainId, f.address?.toLowerCase() ?? null, f.rating, f.confused, f.wouldUse, f.txHash ?? null, f.ref ?? null, Date.now())
      .run();
    return json({ ok: true });
  } catch (error) {
    console.error("[api/feedback]", (error as Error).message);
    return bad("Couldn't save that. Please try again.", 503);
  }
});

const ErrorBody = z.object({ message: z.string().max(500), source: z.string().max(200).nullable().optional(), path: z.string().max(200), vid: z.string().max(64).optional() });

/** POST /api/client-errors → first-party error capture (message + page only), read in docs/RUNBOOK.md. */
core.post("/api/client-errors", async (c) => {
  if (!(await rateLimit(c.req.raw, "client-errors", "write"))) return new Response(null, { status: 204 });
  const parsed = ErrorBody.safeParse(await readJsonBody(c.req.raw));
  if (parsed.success) {
    const e = parsed.data;
    console.error("[client-error]", e.path, e.message);
    c.executionCtx.waitUntil(
      db()
        .prepare("INSERT INTO client_errors (chain_id, message, source, path, vid, commit_sha, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
        .bind(getAppConfig().chainId, e.message, e.source ?? null, e.path, e.vid ?? null, process.env.APP_COMMIT ?? "local", Date.now())
        .run()
        .catch(() => null),
    );
  }
  return new Response(null, { status: 204 });
});

// ---------- early testers wall ----------

const TesterBody = z.object({ name: z.string().regex(/^[a-z0-9-]{1,63}(\.ai)?$/i), consent: z.literal(true) });

/** GET /api/testers → approved names only (team approves after confirming consent). Team wallets never listed. */
core.get("/api/testers", async (c) => {
  if (!(await rateLimit(c.req.raw, "testers-get", "read"))) return tooMany();
  const team = teamWallets();
  const names = await cached("testers", 30_000, async () => {
    const { results } = await db()
      .prepare("SELECT name, address FROM testers WHERE chain_id = ?1 AND approved = 1 ORDER BY at LIMIT 100")
      .bind(getAppConfig().chainId)
      .all<{ name: string; address: string }>();
    return results.filter((r) => !team.has(r.address)).map((r) => r.name);
  }).catch(() => [] as string[]);
  return json({ ok: true, names }, 200, { "Cache-Control": "public, max-age=30" });
});

/** POST /api/testers {name, consent:true} → a PENDING request; only opted-in names are accepted. */
core.post("/api/testers", async (c) => {
  if (!(await rateLimit(c.req.raw, "testers-post", "strict"))) return tooMany();
  const parsed = TesterBody.safeParse(await readJsonBody(c.req.raw));
  if (!parsed.success) return bad("Tick the consent box and enter your .ai name.");
  const cfg = getAppConfig();
  if (!cfg.hub) return bad("The wall needs the AgentPayHub contract, which isn't deployed yet.", 409);
  const handle = parsed.data.name.toLowerCase().replace(/\.ai$/, "");
  const profile = await resolveOptedIn(cfg, handle).catch(() => null);
  if (!profile) return bad("That name hasn't turned on payments yet. Activate your profile first.", 404);
  await db()
    .prepare("INSERT OR IGNORE INTO testers (id, chain_id, name, address, approved, at) VALUES (?1, ?2, ?3, ?4, 0, ?5)")
    .bind(`${cfg.chainId}:${handle}`, cfg.chainId, `${handle}.ai`, profile.address.toLowerCase(), Date.now())
    .run();
  return json({ ok: true, pending: true });
});

// ---------- receipts ----------

/** GET /api/receipt/data?tx=&fiat=&amount=&to=&from=&mode=&memo= → receipt values (the browser draws the image). */
core.get("/api/receipt/data", async (c) => {
  if (!(await rateLimit(c.req.raw, "receipt", "read"))) return tooMany();
  const params = new URL(c.req.url).searchParams;
  const r = await cached(`receipt:${params.toString()}`, 60_000, () => loadReceipt(getAppConfig(), params));
  const body = JSON.stringify({ ok: true, receipt: r }, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  return new Response(body, { headers: { "content-type": "application/json", "Cache-Control": r.verified ? "public, max-age=300" : "no-store" } });
});

/** GET /api/receipt?… (old image links) → the receipt page, which renders the shareable image in the browser. */
core.get("/api/receipt", (c) => {
  const q = new URL(c.req.url).search;
  return Response.redirect(`${new URL(c.req.url).origin}/receipt${q}`, 302);
});
