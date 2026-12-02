import { NextResponse, type NextRequest } from "next/server";
import { getAppConfig } from "@/lib/config.server";
import { rateLimit, tooMany } from "@/lib/guard.server";
import { estimateActionGas, type GasAction } from "@/lib/pricing.server";

export const dynamic = "force-dynamic";

const ACTIONS: GasAction[] = ["payNative", "payToken", "escrowCreate", "splitCreate", "splitShare"];

/**
 * GET /api/gas → the network fee of each composer action in the gas coin and in ₹, at the live gas price.
 * Only live numbers: if the gas price, coin price or FX rate had to fall back, `estimates` is null.
 */
export async function GET(request: NextRequest) {
  if (!(await rateLimit(request, "gas", 60, 60))) return tooMany();
  const est = await estimateActionGas(getAppConfig(), ACTIONS);
  const live = est && !Object.values(est).some((e) => e.fallback) ? est : null;
  return NextResponse.json({ ok: true, estimates: live }, { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" } });
}
