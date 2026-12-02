import { Hono } from "hono";
import { z } from "zod";
import { resolveOptedIn } from "@/lib/chain.server";
import { getAppConfig } from "@/lib/config.server";
import { bad, json, rateLimit, readJsonBody, tooMany } from "@/lib/guard.server";
import { isValidUpiName, isValidVpa, UPI_REF_RE, upiAmount, upiNote } from "@/lib/upi";
import { addUpiClaim, getUpiPayee, listUpiClaims, removeUpiPayee, setUpiPayee } from "@/lib/upi.server";
import { getSession } from "../auth";
import type { Env } from "../env";

/** Direct UPI: opt-in UPI ID per wallet, the pay page lookup, and payer-confirmed "I've paid" notes. */
export const upi = new Hono<Env>();

const MeBody = z.object({
  vpa: z.string().trim().max(320).refine(isValidVpa, "Enter a UPI ID like name@bank."),
  name: z.string().trim().max(50).refine(isValidUpiName, "Use letters, spaces, dots or hyphens (2 to 50)."),
  consent: z.literal(true, { errorMap: () => ({ message: "Please tick the box to agree." }) }),
});

/** Only a wallet sign-in can own a UPI ID: it ties the UPI ID to the wallet behind the .ai name. */
async function walletOf(request: Request): Promise<string | null> {
  const s = await getSession(request);
  return s?.provider === "wallet" && s.address ? s.address : null;
}

upi.get("/api/upi/me", async (c) => {
  if (!(await rateLimit(c.req.raw, "upi-me", "read"))) return tooMany();
  const address = await walletOf(c.req.raw);
  if (!address) return bad("Sign in with your wallet to manage UPI.", 401);
  const cfg = getAppConfig();
  const [payee, claims] = await Promise.all([getUpiPayee(cfg.chainId, address), listUpiClaims(cfg.chainId, address)]);
  return json({ ok: true, upi: payee ? { vpa: payee.vpa, name: payee.name } : null, claims });
});

upi.put("/api/upi/me", async (c) => {
  if (!(await rateLimit(c.req.raw, "upi-set", "write"))) return tooMany();
  const address = await walletOf(c.req.raw);
  if (!address) return bad("Sign in with your wallet to add a UPI ID.", 401);
  const parsed = MeBody.safeParse(await readJsonBody(c.req.raw));
  if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Check the UPI ID and name.");
  try {
    await setUpiPayee(getAppConfig().chainId, address, parsed.data.vpa, parsed.data.name);
    return json({ ok: true });
  } catch (error) {
    console.error("[api/upi/me PUT]", (error as Error).message);
    return bad("Couldn't save that. Please try again.", 503);
  }
});

upi.delete("/api/upi/me", async (c) => {
  if (!(await rateLimit(c.req.raw, "upi-set", "write"))) return tooMany();
  const address = await walletOf(c.req.raw);
  if (!address) return bad("Sign in with your wallet to remove your UPI ID.", 401);
  try {
    await removeUpiPayee(getAppConfig().chainId, address);
    return json({ ok: true });
  } catch (error) {
    console.error("[api/upi/me DELETE]", (error as Error).message);
    return bad("Couldn't remove it. Please try again.", 503);
  }
});

/**
 * GET /api/upi/payee/:target → { upi: {vpa, name} | null } for the pay page. Only for an opted-in .ai name (or its
 * address) whose owner added a UPI ID; there is no way to list or search UPI IDs.
 */
upi.get("/api/upi/payee/:target", async (c) => {
  if (!(await rateLimit(c.req.raw, "upi-payee", "read"))) return tooMany();
  const cfg = getAppConfig();
  if (!cfg.hub) return json({ ok: true, upi: null });
  try {
    const profile = await resolveOptedIn(cfg, c.req.param("target"));
    if (!profile) return json({ ok: true, upi: null });
    const payee = await getUpiPayee(cfg.chainId, profile.address);
    return json({ ok: true, address: profile.address, upi: payee ? { vpa: payee.vpa, name: payee.name } : null });
  } catch (error) {
    console.error("[api/upi/payee]", (error as Error).message);
    return bad("Couldn't look that up right now.", 503);
  }
});

const ClaimBody = z.object({
  target: z.string().trim().min(1).max(80),
  amount: z.string().trim().max(12),
  note: z.string().max(200).optional().default(""),
  ref: z.union([z.literal(""), z.string().trim().regex(UPI_REF_RE, "The UPI reference is 6 to 35 letters or digits.")]).optional().default(""),
});

/**
 * POST /api/upi/claims {target, amount, note, ref?} → records "I've paid by UPI" for the recipient to see.
 * Marked "UPI · confirmed by payer": we never see bank payments, so it is never shown as verified or counted in stats.
 */
upi.post("/api/upi/claims", async (c) => {
  if (!(await rateLimit(c.req.raw, "upi-claim", "write"))) return tooMany();
  const parsed = ClaimBody.safeParse(await readJsonBody(c.req.raw));
  if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Check the amount and reference.");
  const amountInr = upiAmount(parsed.data.amount);
  if (!amountInr) return bad("Enter the amount you paid in ₹.");
  const cfg = getAppConfig();
  try {
    const profile = await resolveOptedIn(cfg, parsed.data.target);
    if (!profile || !(await getUpiPayee(cfg.chainId, profile.address))) return bad("This name doesn't accept UPI.", 404);
    const session = await getSession(c.req.raw);
    await addUpiClaim(cfg.chainId, { payee: profile.address, amountInr, note: upiNote(parsed.data.note), ref: parsed.data.ref || null, payer: session?.address ?? null });
    return json({ ok: true, status: "payer_confirmed" });
  } catch (error) {
    console.error("[api/upi/claims]", (error as Error).message);
    return bad("Couldn't save that. Please try again.", 503);
  }
});
