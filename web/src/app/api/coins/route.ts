import { NextResponse } from "next/server";
import { getCoinStatus } from "@/lib/coins.server";
import { getAppConfig } from "@/lib/config.server";

export const dynamic = "force-dynamic";

/** GET /api/coins → the seven settlement coins: address on this chain, hub.allowedToken, live USD price. */
export async function GET() {
  try {
    const coins = await getCoinStatus(getAppConfig());
    return NextResponse.json({ ok: true, coins }, { headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
  } catch (error) {
    console.error("[api/coins]", error);
    return NextResponse.json({ ok: false, error: "Coins unavailable" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
