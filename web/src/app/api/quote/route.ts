import { NextResponse, type NextRequest } from "next/server";
import { getAppConfig } from "@/lib/config.server";
import { buildQuote } from "@/lib/quote.server";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" };

/**
 * GET /api/quote?fiat=INR|USD|EUR&amount=50&token=NATIVE|USDT&action=pay|escrow|split|share&recipient=&memo=
 *   optional: from=<sender> (fills --from and checks USDT allowance), durationHours= (escrow/split),
 *   shares= (split, amount is the total bill), id= (share: pay your share of split #id).
 */
export async function GET(request: NextRequest) {
  try {
    const { status, body } = await buildQuote(getAppConfig(), request.nextUrl.searchParams);
    return NextResponse.json(body, { status, headers: HEADERS });
  } catch (error) {
    console.error("[api/quote]", error);
    return NextResponse.json({ ok: false, error: "Quote failed" }, { status: 500, headers: HEADERS });
  }
}
