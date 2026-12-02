import { NextResponse, type NextRequest } from "next/server";

/**
 * CORS for /api: browsers may call the API only from our own site (NEXT_PUBLIC_SITE_URL), its Vercel preview URLs and
 * any extra origins in CORS_ORIGINS. Same-origin requests and non-browser clients (curl, the agent skill) carry no
 * Origin header and pass. A cross-site POST from any other origin is refused outright.
 */
function allowedOrigin(origin: string, host: string | null): boolean {
  try {
    const u = new URL(origin);
    if (host && u.host === host) return true;
    const site = process.env["NEXT_PUBLIC_SITE_URL"]?.trim();
    if (site && new URL(site).origin === u.origin) return true;
    const extra = (process.env["CORS_ORIGINS"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (extra.includes(u.origin)) return true;
    const project = process.env["VERCEL_PROJECT_NAME"] ?? "anchorium-pulse";
    if (u.protocol === "https:" && u.hostname.endsWith(".vercel.app") && u.hostname.startsWith(project)) return true;
    return process.env.NODE_ENV !== "production" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

/**
 * Guest Checkout (Demo Shop, orders, sponsor desk) is off on mainnet: its buyer settles with a sponsor in rupees
 * off-chain, which is too close to converting rupees to crypto ourselves. Local and staging builds keep it.
 */
const GUEST_CHECKOUT_PATHS = /^\/(checkout|order|sponsor)(\/|$)|^\/api\/(checkout|orders)(\/|$)/;

export function proxy(request: NextRequest) {
  if (process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet" && GUEST_CHECKOUT_PATHS.test(request.nextUrl.pathname)) {
    return request.nextUrl.pathname.startsWith("/api/")
      ? NextResponse.json({ ok: false, error: "Not available" }, { status: 404 })
      : NextResponse.redirect(new URL("/dashboard", request.url), 307);
  }
  const origin = request.headers.get("origin");
  if (!origin) return NextResponse.next();
  const ok = allowedOrigin(origin, request.headers.get("host"));
  const cors: Record<string, string> = ok
    ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "content-type",
        "Access-Control-Max-Age": "600",
        Vary: "Origin",
      }
    : { Vary: "Origin" };
  if (request.method === "OPTIONS") return new NextResponse(null, { status: ok ? 204 : 403, headers: cors });
  if (!ok && request.method !== "GET" && request.method !== "HEAD") {
    return NextResponse.json({ ok: false, error: "Cross-site request blocked" }, { status: 403, headers: cors });
  }
  const res = NextResponse.next();
  for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
  return res;
}

export const config = { matcher: ["/api/:path*", "/checkout", "/order/:path*", "/sponsor"] };
