import { NextResponse, type NextRequest } from "next/server";
import { isAddress } from "viem";
import { getAppConfig } from "@/lib/config.server";
import { bad, rateLimit, tooMany } from "@/lib/guard.server";
import { catchUp, queryEvents } from "@/lib/indexer.server";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const NAMES = ["PaymentSent", "EscrowCreated", "EscrowReleased", "EscrowCancelled", "EscrowRefunded", "SplitCreated", "SplitSharePaid", "SplitClosed", "ProfileActivated", "ProfileDeactivated"];

/**
 * GET /api/activity?address=0x…   → that wallet's indexed hub events (newest first)
 * GET /api/activity?split=<id>     → one split bill's events (progress view)
 * GET /api/activity?escrow=<id>    → one escrow's events (timeline)
 * GET /api/activity                → the latest hub events with no identities (Live Pulse)
 */
export async function GET(request: NextRequest) {
  if (!(await rateLimit(request, "activity", 120, 60))) return tooMany();
  const cfg = getAppConfig();
  if (!cfg.hub) return bad("Not configured yet", 503);
  const sp = request.nextUrl.searchParams;
  const address = sp.get("address");
  const split = sp.get("split");
  const escrow = sp.get("escrow");
  if (address && !isAddress(address)) return bad("Not a wallet address");
  for (const id of [split, escrow]) if (id !== null && !/^\d{1,12}$/.test(id)) return bad("Bad id");
  await catchUp(cfg, 4_000).catch(() => null);
  const names = split ? NAMES.filter((n) => n.startsWith("Split")) : escrow ? NAMES.filter((n) => n.startsWith("Escrow")) : NAMES;
  const rows = await queryEvents(cfg, { party: address ?? undefined, names, id: split ?? escrow ?? undefined, limit: Number(sp.get("limit") ?? 50) });
  const anonymous = !address && !split && !escrow;
  return NextResponse.json(
    {
      ok: true,
      events: rows.map((e) => ({
        name: e.name,
        block: e.block,
        at: e.at,
        txHash: e.txHash,
        url: cfg.explorerTxBase ? `${cfg.explorerTxBase}${e.txHash}` : null,
        ...(anonymous ? {} : { args: e.args }),
      })),
    },
    { headers: { "Cache-Control": "public, s-maxage=5, stale-while-revalidate=20" } },
  );
}
