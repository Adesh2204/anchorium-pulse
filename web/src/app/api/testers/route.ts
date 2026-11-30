import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { readJsonBody } from "@/lib/api.server";
import { getAppConfig } from "@/lib/config.server";
import { resolveOptedIn } from "@/lib/chain.server";
import { bad, rateLimit, teamWallets, tooMany } from "@/lib/guard.server";
import { findDocs, upsertDoc } from "@/lib/store.server";

export const dynamic = "force-dynamic";

/**
 * Early testers wall. A tester ticks the consent box to have their .ai name shown.
 * - POST stores a PENDING request. Only opted-in names (active profile) are accepted.
 * - GET lists APPROVED entries only. The team approves a name after confirming consent with that person
 *   (`npm run testers -- approve <name>`), because an Agentic Wallet can't sign a plain message to prove it.
 * Team wallets are never listed.
 */
const Body = z.object({ name: z.string().regex(/^[a-z0-9-]{1,63}(\.ai)?$/i), consent: z.literal(true) });

export async function GET(request: NextRequest) {
  if (!(await rateLimit(request, "testers-get", 60, 60))) return tooMany();
  const cfg = getAppConfig();
  const team = teamWallets();
  const rows = await findDocs("testers", { chainId: cfg.chainId, approved: true }, 100).catch(() => []);
  const names = rows.filter((r) => !team.has(String(r.address))).map((r) => String(r.name));
  return NextResponse.json({ ok: true, names }, { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=120" } });
}

export async function POST(request: NextRequest) {
  if (!(await rateLimit(request, "testers-post", 5, 600))) return tooMany();
  const parsed = Body.safeParse(await readJsonBody(request));
  if (!parsed.success) return bad("Tick the consent box and enter your .ai name.");
  const cfg = getAppConfig();
  if (!cfg.hub) return bad("Not configured yet", 503);
  const handle = parsed.data.name.toLowerCase().replace(/\.ai$/, "");
  const profile = await resolveOptedIn(cfg, handle).catch(() => null);
  if (!profile) return bad("That name hasn't turned on payments yet. Activate your profile first.", 404);
  await upsertDoc("testers", `${cfg.chainId}:${handle}`, { chainId: cfg.chainId, name: `${handle}.ai`, address: profile.address.toLowerCase(), approved: false, at: new Date() });
  return NextResponse.json({ ok: true, pending: true });
}
