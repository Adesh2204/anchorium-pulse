/**
 * Direct UPI, person to person. Pure helpers (no imports) shared by the browser, the API and the unit tests.
 *
 * The money goes from the payer's bank to the recipient's bank through their own UPI apps. Anchorium Pulse only shows
 * the recipient's UPI ID (with their consent) and a standard `upi://pay` link; it never receives, holds or checks it.
 */

/** A UPI ID (VPA): `<handle>@<psp>`, e.g. `name@okaxis`. Handle: letters, digits, . - _ (2–256). PSP: a letter then letters/digits. */
export const VPA_RE = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$/;
/** Name shown to payers: letters in any script (with combining marks, e.g. Devanagari matras), spaces and . ' - only, 2–50 characters. */
export const UPI_NAME_RE = /^\p{L}[\p{L}\p{M} .'-]{1,49}$/u;
/** UPI transaction reference (UTR / RRN) the payer may add after paying: 6–35 letters or digits. */
export const UPI_REF_RE = /^[A-Za-z0-9]{6,35}$/;
/** Largest amount we put in a link (₹1 lakh, the common per-transaction UPI limit for person-to-person payments). */
export const UPI_MAX_INR = 100_000;

export function normaliseVpa(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidVpa(raw: string): boolean {
  return VPA_RE.test(normaliseVpa(raw));
}

export function isValidUpiName(raw: string): boolean {
  return UPI_NAME_RE.test(raw.trim());
}

/** "250", "250.5", "250.50" → "250.50"; anything else (0, negatives, >2 decimals, over the cap) → null. */
export function upiAmount(raw: string): string | null {
  const v = raw.trim();
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(v)) return null;
  const n = Number(v);
  if (!(n > 0) || n > UPI_MAX_INR) return null;
  return n.toFixed(2);
}

/** Note shown in the payer's UPI app: plain text, at most 50 characters (some apps cut longer notes). */
export function upiNote(raw: string): string {
  return raw.replace(/[^\p{L}\p{N} .,'&()/-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 50);
}

/**
 * The standard UPI deep link (NPCI "UPI Linking Specification"): upi://pay?pa=&pn=&am=&cu=INR&tn=
 * Every field is URL-encoded. Returns null if the UPI ID or the amount is invalid.
 */
export function buildUpiLink(p: { vpa: string; name: string; amount: string; note?: string }): string | null {
  const vpa = normaliseVpa(p.vpa);
  const am = upiAmount(p.amount);
  if (!VPA_RE.test(vpa) || !am) return null;
  const parts: [string, string][] = [
    ["pa", vpa],
    ["pn", p.name.trim().slice(0, 50)],
    ["am", am],
    ["cu", "INR"],
  ];
  const tn = upiNote(p.note ?? "");
  if (tn) parts.push(["tn", tn]);
  return `upi://pay?${parts.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;
}

/** A UPI ID shown to payers with the middle of the handle masked, for places that don't need the full ID. */
export function maskVpa(vpa: string): string {
  const [h, psp] = normaliseVpa(vpa).split("@");
  if (!h || !psp) return "";
  return h.length <= 3 ? `${h[0]}••@${psp}` : `${h.slice(0, 2)}${"•".repeat(Math.min(6, h.length - 3))}${h.slice(-1)}@${psp}`;
}
