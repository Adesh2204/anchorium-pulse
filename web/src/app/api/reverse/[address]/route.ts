import { NextResponse, type NextRequest } from "next/server";
import { getAddress, isAddress } from "viem";
import { getAppConfig } from "@/lib/config.server";
import { readPublicProfile } from "@/lib/chain.server";
import { bad, rateLimit, tooMany } from "@/lib/guard.server";

export const dynamic = "force-dynamic";

/** GET /api/reverse/:address → its .ai name, only when that wallet opted in. Otherwise 404 (no holder lookups). */
export async function GET(request: NextRequest, ctx: { params: Promise<{ address: string }> }) {
  if (!(await rateLimit(request, "reverse", 60, 60))) return tooMany();
  const { address } = await ctx.params;
  if (!isAddress(address)) return bad("Not a wallet address");
  const cfg = getAppConfig();
  if (!cfg.hub) return bad("Not configured yet", 503);
  try {
    const p = await readPublicProfile(cfg, getAddress(address));
    if (!p.active || !p.handle) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404, headers: { "Cache-Control": "public, s-maxage=15" } });
    return NextResponse.json({ ok: true, address: p.address, name: `${p.handle}.ai`, trustScore: p.uniqueTrustedPayers }, { headers: { "Cache-Control": "public, s-maxage=30" } });
  } catch {
    return bad("Can't reach the network right now", 503);
  }
}
