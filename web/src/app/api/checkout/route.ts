import { NextResponse } from "next/server";
import { getAppConfig } from "@/lib/config.server";
import { getCheckoutInfo } from "@/lib/orders.server";

export const dynamic = "force-dynamic";

/** GET /api/checkout → Demo Shop catalogue, live on-chain amounts and the (opted-in) merchant's trust score. */
export async function GET() {
  try {
    return NextResponse.json(await getCheckoutInfo(getAppConfig()), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[api/checkout]", error);
    return NextResponse.json({ ok: false, error: "Checkout unavailable" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
