import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import { readJsonBody } from "@/lib/api.server";
import { resolveOptedIn } from "@/lib/chain.server";
import { getAppConfig } from "@/lib/config.server";
import { bad, NO_STORE, rateLimit, tooMany } from "@/lib/guard.server";
import { UPI_REF_RE, upiAmount, upiNote } from "@/lib/upi";
import { addUpiClaim, getUpiPayee } from "@/lib/upi.server";

export const dynamic = "force-dynamic";

const Body = z.object({
  target: z.string().trim().min(1).max(80),
  amount: z.string().trim().max(12),
  note: z.string().max(200).optional().default(""),
  ref: z.union([z.literal(""), z.string().trim().regex(UPI_REF_RE, "The UPI reference is 6 to 35 letters or digits.")]).optional().default(""),
});

/**
 * POST /api/upi/claims {target, amount, note, ref?} → records "I've paid by UPI" for the recipient to see.
 * Marked "UPI, confirmed by payer": we never see bank payments, so it is never shown as verified or counted in
 * on-chain stats. 10 per IP per 10 minutes.
 */
export async function POST(request: NextRequest) {
  if (!(await rateLimit(request, "upi-claim", 10, 600))) return tooMany();
  const parsed = Body.safeParse(await readJsonBody(request));
  if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Check the amount and reference.");
  const amountInr = upiAmount(parsed.data.amount);
  if (!amountInr) return bad("Enter the amount you paid in ₹.");
  const cfg = getAppConfig();
  try {
    const profile = await resolveOptedIn(cfg, parsed.data.target);
    if (!profile || !(await getUpiPayee(cfg.chainId, profile.address))) return bad("This name doesn't accept UPI.", 404);
    const session = await auth();
    await addUpiClaim(cfg.chainId, {
      payee: profile.address,
      amountInr,
      note: upiNote(parsed.data.note),
      ref: parsed.data.ref || null,
      payer: session?.user?.address ?? null,
    });
    return NextResponse.json({ ok: true, status: "payer_confirmed" }, { headers: NO_STORE });
  } catch (error) {
    console.error("[api/upi/claims]", (error as Error).message);
    return bad("Couldn't save that. Please try again.", 503);
  }
}
