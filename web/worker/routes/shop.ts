import { Hono } from "hono";
import type { Address } from "viem";
import { getAppConfig } from "@/lib/config.server";
import { bad, json, rateLimit, readJsonBody, tooMany, type Tier } from "@/lib/guard.server";
import {
  acceptOrder,
  bindEscrow,
  cancelOrder,
  closeLink,
  confirmRelease,
  createLink,
  createOrder,
  getLink,
  getOrder,
  listDesk,
  markPaid,
  myLinks,
  openOrderCount,
  recordLinkPayment,
  syncNow,
  unacceptOrder,
  creatorOf,
  walletAddress,
  type ApiResult,
  type Creator,
} from "@/lib/shop.server";
import { LINK_ID_RE, ORDER_ID_RE } from "@/lib/shop-shared";
import { getSession } from "../auth";
import type { Env } from "../env";

/** Payment links, Guest Checkout orders and the Sponsor Desk. Logic and on-chain checks live in lib/shop.server.ts. */
export const shop = new Hono<Env>();

async function wallet(request: Request): Promise<Address | null> {
  const s = await getSession(request);
  return s?.provider === "wallet" ? walletAddress(s.address) : null;
}

/** Any signed-in account (Google, GitHub or wallet). */
async function creator(request: Request): Promise<Creator | null> {
  const s = await getSession(request);
  return s ? creatorOf(s) : null;
}

function send(r: ApiResult): Response {
  return json(r.body, r.status);
}

async function body(request: Request): Promise<Record<string, unknown>> {
  const b = await readJsonBody(request);
  return b && typeof b === "object" ? (b as Record<string, unknown>) : {};
}

/** Wraps a handler: rate limit, then a readable 500 on any unexpected error. */
function route(name: string, tier: Tier, run: (request: Request, params: Record<string, string>) => Promise<Response>) {
  return async (c: { req: { raw: Request; param: () => Record<string, string> } }) => {
    if (!(await rateLimit(c.req.raw, name, tier))) return tooMany();
    try {
      return await run(c.req.raw, c.req.param());
    } catch (error) {
      console.error(`[api/${name}]`, (error as Error).message);
      return bad("Something went wrong. Please try again.", 500);
    }
  };
}

const NEED_WALLET = "Sign in with a browser wallet that holds your Agent ID first.";
const NEED_SIGNIN = "Sign in first (Google, GitHub or a wallet).";
const orderKey = (r: Request) => r.headers.get("x-order-key");

// ---------- payment links ----------

shop.post(
  "/api/links",
  route("links-create", "write", async (r) => {
    const c = await creator(r);
    if (!c) return bad(NEED_SIGNIN, 401);
    return send(await createLink(getAppConfig(), c, await body(r)));
  }),
);

shop.get(
  "/api/links/mine",
  route("links-mine", "read", async (r) => {
    const c = await creator(r);
    if (!c) return bad(NEED_SIGNIN, 401);
    return send(await myLinks(getAppConfig(), c));
  }),
);

shop.get(
  "/api/links/:id",
  route("links-get", "read", async (_r, p) => {
    // Not found is a normal answer for a lookup: 200 {notFound:true}, so the browser logs no error for a mistyped link.
    const r = LINK_ID_RE.test(p.id) ? await getLink(getAppConfig(), p.id) : { status: 404, body: { ok: false, error: "This payment link doesn't exist." } };
    return r.status === 404 ? json({ ...r.body, notFound: true }, 200) : send(r);
  }),
);

shop.post(
  "/api/links/:id/close",
  route("links-close", "write", async (r, p) => {
    const c = await creator(r);
    if (!c) return bad(NEED_SIGNIN, 401);
    return send(await closeLink(getAppConfig(), c, p.id));
  }),
);

shop.post(
  "/api/links/:id/paid",
  route("links-paid", "write", async (r, p) => {
    if (!LINK_ID_RE.test(p.id)) return bad("This payment link doesn't exist.", 404);
    return send(await recordLinkPayment(getAppConfig(), p.id, await body(r)));
  }),
);

// ---------- guest orders ----------

shop.post(
  "/api/orders",
  route("orders-create", "strict", async (r) => send(await createOrder(getAppConfig(), await body(r)))),
);

shop.get(
  "/api/orders/:id",
  route("orders-get", "read", async (r, p) => {
    const res = ORDER_ID_RE.test(p.id) ? await getOrder(getAppConfig(), p.id, orderKey(r), await wallet(r)) : { status: 404, body: { ok: false, error: "Order not found." } };
    return res.status === 404 ? json({ ...res.body, notFound: true }, 200) : send(res);
  }),
);

shop.post(
  "/api/orders/:id/cancel",
  route("orders-cancel", "write", async (r, p) => send(await cancelOrder(getAppConfig(), p.id, orderKey(r)))),
);

shop.post(
  "/api/orders/:id/mark-paid",
  route("orders-paid", "write", async (r, p) => send(await markPaid(getAppConfig(), p.id, orderKey(r), await body(r)))),
);

shop.post(
  "/api/orders/:id/sync",
  route("orders-sync", "write", async (r, p) => send(await syncNow(getAppConfig(), p.id, orderKey(r), await wallet(r)))),
);

// ---------- sponsor desk ----------

const sponsorRoute = (name: string, run: (w: Address, r: Request, p: Record<string, string>) => Promise<ApiResult>) =>
  route(name, "write", async (r, p) => {
    const w = await wallet(r);
    if (!w) return bad(NEED_WALLET, 401);
    return send(await run(w, r, p));
  });

shop.get(
  "/api/sponsor/open-count",
  route("sponsor-count", "read", async () => {
    const cfg = getAppConfig();
    return json({ ok: true, open: cfg.hub ? await openOrderCount(cfg) : 0 }, 200, { "Cache-Control": "public, max-age=15" });
  }),
);

shop.get(
  "/api/sponsor/desk",
  route("sponsor-desk", "read", async (r) => {
    const q = new URL(r.url).searchParams.get("sponsor");
    return send(await listDesk(getAppConfig(), walletAddress(q) ?? (await wallet(r))));
  }),
);
shop.post("/api/orders/:id/accept", sponsorRoute("orders-accept", (w, _r, p) => acceptOrder(getAppConfig(), p.id, w)));
shop.post("/api/orders/:id/unaccept", sponsorRoute("orders-unaccept", (w, _r, p) => unacceptOrder(getAppConfig(), p.id, w)));
// No sign-in: the escrow on-chain is the proof (see bindEscrow / confirmRelease). Strict rate limits.
shop.post(
  "/api/orders/:id/bind-escrow",
  route("orders-bind", "strict", async (r, p) => send(await bindEscrow(getAppConfig(), p.id, await body(r)))),
);
shop.post(
  "/api/orders/:id/confirm-release",
  route("orders-release", "strict", async (r, p) => send(await confirmRelease(getAppConfig(), p.id, await body(r)))),
);
