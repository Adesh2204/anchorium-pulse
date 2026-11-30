import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { readJsonBody } from "@/lib/api.server";
import { getAppConfig } from "@/lib/config.server";
import { bad, rateLimit, tooMany } from "@/lib/guard.server";
import { upsertDoc } from "@/lib/store.server";

export const dynamic = "force-dynamic";

const EVENTS = ["visit", "wallet_connected", "right_chain", "has_agent_id", "claim_started", "claim_completed", "profile_activated", "first_tx_sent", "shared_link", "feedback_sent"] as const;

const Body = z.object({
  event: z.enum(EVENTS),
  vid: z.string().regex(/^[0-9a-f]{8,64}$/),
  address: z.string().regex(/^0x[0-9a-f]{40}$/).nullable().optional(),
  ref: z.string().regex(/^[a-z0-9-]{1,63}$/).nullable().optional(),
  chainId: z.number().int().nullable().optional(),
  path: z.string().max(200).optional(),
});

/**
 * POST /api/events → one funnel step. Stored once per (step, wallet or browser): wallet address, a random browser id,
 * the invite ref and the path. No IP, user agent or cookies.
 */
export async function POST(request: NextRequest) {
  if (!(await rateLimit(request, "events", 60, 60))) return tooMany();
  const parsed = Body.safeParse(await readJsonBody(request));
  if (!parsed.success) return bad("bad event");
  const cfg = getAppConfig();
  const e = parsed.data;
  const who = e.address ?? `v:${e.vid}`;
  try {
    await upsertDoc("funnel", `${cfg.chainId}:${e.event}:${who}`, { chainId: cfg.chainId, event: e.event, address: e.address ?? null, vid: e.vid, ref: e.ref ?? null, path: e.path ?? null, at: new Date() });
  } catch {
    /* analytics never fails the page */
  }
  return new NextResponse(null, { status: 204 });
}
