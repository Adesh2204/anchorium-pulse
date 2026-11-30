import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { readJsonBody } from "@/lib/api.server";
import { getAppConfig } from "@/lib/config.server";
import { bad, rateLimit, tooMany } from "@/lib/guard.server";
import { insertDoc } from "@/lib/store.server";

export const dynamic = "force-dynamic";

const Body = z.object({
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/).nullable().optional(),
  rating: z.number().int().min(1).max(5),
  confused: z.string().trim().max(1_000).optional().default(""),
  wouldUse: z.enum(["yes", "maybe", "no"]),
  txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).nullable().optional(),
  ref: z.string().regex(/^[a-z0-9-]{1,63}$/).nullable().optional(),
});

/** POST /api/feedback → stores tester feedback (wallet address, rating, two answers). 5 per IP per 10 minutes. */
export async function POST(request: NextRequest) {
  if (!(await rateLimit(request, "feedback", 5, 600))) return tooMany();
  const parsed = Body.safeParse(await readJsonBody(request));
  if (!parsed.success) return bad("Please pick a rating and an answer.");
  const cfg = getAppConfig();
  try {
    await insertDoc("feedback", { ...parsed.data, address: parsed.data.address?.toLowerCase() ?? null, chainId: cfg.chainId, at: new Date() });
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[api/feedback]", (error as Error).message);
    return bad("Couldn't save that. Please try again.", 503);
  }
}
