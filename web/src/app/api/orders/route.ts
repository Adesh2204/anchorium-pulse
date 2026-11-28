import type { NextRequest } from "next/server";
import { readJsonBody, respond } from "@/lib/api.server";
import { getAppConfig } from "@/lib/config.server";
import { createOrder, listDesk } from "@/lib/orders.server";

export const dynamic = "force-dynamic";

/** GET /api/orders?scope=desk[&sponsor=0x…][&merchant=0x…] → Sponsor Desk lists. */
export async function GET(request: NextRequest) {
  return respond("api/orders GET", () => listDesk(getAppConfig(), request.headers, request.nextUrl.searchParams));
}

/**
 * POST /api/orders → new OPEN order + buyer key. Marketplace: {itemId, fiat: INR|USD|EUR, token, buyerName?}.
 * Connected website: {siteUrl, siteName?, itemName, priceMinor, fiat, token, relay?, buyerName?}.
 * token: NATIVE|USDT|USDC|BTC|SOL|NEAR|ETH.
 */
export async function POST(request: NextRequest) {
  const body = await readJsonBody(request);
  return respond("api/orders POST", () => createOrder(getAppConfig(), body));
}
