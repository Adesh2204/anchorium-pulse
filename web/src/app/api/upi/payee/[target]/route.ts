import { NextResponse, type NextRequest } from "next/server";
import { resolveOptedIn } from "@/lib/chain.server";
import { getAppConfig } from "@/lib/config.server";
import { bad, NO_STORE, rateLimit, tooMany } from "@/lib/guard.server";
import { getUpiPayee } from "@/lib/upi.server";

export const dynamic = "force-dynamic";

/**
 * GET /api/upi/payee/:target → { upi: {vpa, name} | null } for the pay page. Only for an opted-in .ai name (or its
 * address) whose owner added a UPI ID; there is no way to list or search UPI IDs. 60 per IP per minute.
 */
export async function GET(request: NextRequest, ctx: { params: Promise<{ target: string }> }) {
  if (!(await rateLimit(request, "upi-payee", 60, 60))) return tooMany();
  const { target } = await ctx.params;
  const cfg = getAppConfig();
  try {
    const profile = await resolveOptedIn(cfg, target);
    if (!profile) return NextResponse.json({ ok: true, upi: null }, { headers: NO_STORE });
    const payee = await getUpiPayee(cfg.chainId, profile.address);
    return NextResponse.json({ ok: true, address: profile.address, upi: payee ? { vpa: payee.vpa, name: payee.name } : null }, { headers: NO_STORE });
  } catch (error) {
    console.error("[api/upi/payee]", (error as Error).message);
    return bad("Couldn't look that up right now.", 503);
  }
}
