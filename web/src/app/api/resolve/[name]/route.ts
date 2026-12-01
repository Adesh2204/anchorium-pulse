import { NextResponse, type NextRequest } from "next/server";
import { getAppConfig } from "@/lib/config.server";
import { resolveOptedIn } from "@/lib/chain.server";
import { bad, rateLimit, tooMany } from "@/lib/guard.server";

export const dynamic = "force-dynamic";

/**
 * GET /api/resolve/:name → the address behind an Agent ID handle ("chai" or "chai.ai"), ONLY if that holder opted in
 * with activateProfile(). Anyone else gets the same 404, so this can't be used as a lookup directory.
 */
export async function GET(request: NextRequest, ctx: { params: Promise<{ name: string }> }) {
  if (!(await rateLimit(request, "resolve", 60, 60))) return tooMany();
  const { name } = await ctx.params;
  const handle = decodeURIComponent(name).trim().replace(/^@/, "");
  if (!/^[a-z0-9-]{1,63}(\.ai)?$/i.test(handle)) return bad("Use an Agent ID name like <their-name>.ai");
  const cfg = getAppConfig();
  if (!cfg.hub) return bad("Not configured yet", 503);
  try {
    const p = await resolveOptedIn(cfg, handle);
    if (!p) return NextResponse.json({ ok: false, error: "Not found, or this Agent ID hasn't turned on payments." }, { status: 404, headers: { "Cache-Control": "public, s-maxage=15" } });
    return NextResponse.json(
      { ok: true, name: `${p.handle ?? handle.replace(/\.ai$/i, "")}.ai`, address: p.address, trustScore: p.uniqueTrustedPayers, active: true },
      { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" } },
    );
  } catch {
    return bad("Can't reach the network right now", 503);
  }
}
