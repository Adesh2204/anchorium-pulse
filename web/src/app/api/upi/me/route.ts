import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import { readJsonBody } from "@/lib/api.server";
import { getAppConfig } from "@/lib/config.server";
import { bad, NO_STORE, rateLimit, tooMany } from "@/lib/guard.server";
import { isValidUpiName, isValidVpa } from "@/lib/upi";
import { getUpiPayee, listUpiClaims, removeUpiPayee, setUpiPayee } from "@/lib/upi.server";

export const dynamic = "force-dynamic";

const Body = z.object({
  vpa: z.string().trim().max(320).refine(isValidVpa, "Enter a UPI ID like name@bank."),
  name: z.string().trim().max(50).refine(isValidUpiName, "Use letters, spaces, dots or hyphens (2 to 50)."),
  consent: z.literal(true, { errorMap: () => ({ message: "Please tick the box to agree." }) }),
});

/** Only a wallet sign-in can own a UPI ID: it ties the UPI ID to the wallet behind the .ai name. */
async function walletSession(): Promise<string | null> {
  const s = await auth();
  return s?.user?.provider === "wallet" && s.user.address ? s.user.address : null;
}

/** GET /api/upi/me → your UPI ID (if you added one) and the latest "I've paid" notes payers left for you. */
export async function GET(request: NextRequest) {
  if (!(await rateLimit(request, "upi-me", 60, 60))) return tooMany();
  const address = await walletSession();
  if (!address) return bad("Sign in with your wallet to manage UPI.", 401);
  const cfg = getAppConfig();
  const [payee, claims] = await Promise.all([getUpiPayee(cfg.chainId, address), listUpiClaims(cfg.chainId, address)]);
  return NextResponse.json({ ok: true, upi: payee ? { vpa: payee.vpa, name: payee.name } : null, claims }, { headers: NO_STORE });
}

/** PUT /api/upi/me {vpa, name, consent: true} → saves (or replaces) your UPI ID. 10 per IP per 10 minutes. */
export async function PUT(request: NextRequest) {
  if (!(await rateLimit(request, "upi-set", 10, 600))) return tooMany();
  const address = await walletSession();
  if (!address) return bad("Sign in with your wallet to add a UPI ID.", 401);
  const parsed = Body.safeParse(await readJsonBody(request));
  if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Check the UPI ID and name.");
  try {
    await setUpiPayee(getAppConfig().chainId, address, parsed.data.vpa, parsed.data.name);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    console.error("[api/upi/me PUT]", (error as Error).message);
    return bad("Couldn't save that. Please try again.", 503);
  }
}

/** DELETE /api/upi/me → removes your UPI ID completely. The UPI tab disappears from your pay page. */
export async function DELETE(request: NextRequest) {
  if (!(await rateLimit(request, "upi-set", 10, 600))) return tooMany();
  const address = await walletSession();
  if (!address) return bad("Sign in with your wallet to remove your UPI ID.", 401);
  try {
    await removeUpiPayee(getAppConfig().chainId, address);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    console.error("[api/upi/me DELETE]", (error as Error).message);
    return bad("Couldn't remove it. Please try again.", 503);
  }
}
