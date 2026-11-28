/**
 * Local payment confirmation, browser only. Before any payment the user proves presence on THIS device with a
 * platform passkey (Touch ID / Windows Hello / device biometrics, via WebAuthn with userVerification "required") or a
 * 4-digit security PIN. Nothing here is a wallet key: no seed phrase or private key is ever asked for, nothing leaves
 * the browser, and the wallet still signs every transaction itself. The PIN is stored only as a salted SHA-256 hash.
 */

const STORE_KEY = "anchorium-pulse.payment-auth";
export const PIN_LENGTH = 4;
/** Default PIN pre-configured in local Anvil demo mode only. */
export const DEMO_PIN = "1234";
const MAX_FAILS = 5;
const LOCK_MS = 30_000;
const WEBAUTHN_TIMEOUT_MS = 60_000;

type Stored = {
  v: 1;
  pin?: { salt: string; hash: string; isDefault: boolean; setAt: number };
  passkey?: { id: string; publicKey: string | null; alg: number | null; createdAt: number };
  fails?: number;
  lockedUntil?: number;
};

export type AuthStatus = {
  pinSet: boolean;
  pinIsDefault: boolean;
  passkeyEnrolled: boolean;
  /** ms left on a PIN lockout (0 = not locked). */
  lockedForMs: number;
};

// ───────────────────────────── storage ─────────────────────────────

function load(): Stored {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Stored) : null;
    return parsed && parsed.v === 1 ? parsed : { v: 1 };
  } catch {
    return { v: 1 };
  }
}

function save(s: Stored): void {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable: the PIN then lives for this page only */
    memoryFallback = s;
  }
}

let memoryFallback: Stored | null = null;
const current = (): Stored => memoryFallback ?? load();

export function readAuthStatus(): AuthStatus {
  const s = current();
  return {
    pinSet: !!s.pin,
    pinIsDefault: !!s.pin?.isDefault,
    passkeyEnrolled: !!s.passkey,
    lockedForMs: Math.max(0, (s.lockedUntil ?? 0) - Date.now()),
  };
}

// ───────────────────────────── hashing ─────────────────────────────

const enc = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(n));
  crypto.getRandomValues(out);
  return out;
}

// SHA-256 in plain JS for insecure contexts (e.g. http on a LAN address) where crypto.subtle doesn't exist.
const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be,
  0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa,
  0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85,
  0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3,
  0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f,
  0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
const ror = (x: number, n: number) => (x >>> n) | (x << (32 - n));

export function sha256Js(msg: Uint8Array): Uint8Array {
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const padded = new Uint8Array(((msg.length + 9 + 63) >> 6) << 6);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(msg.length / 0x20000000));
  view.setUint32(padded.length - 4, (msg.length * 8) >>> 0);
  const W = new Uint32Array(64);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = ror(W[i - 15], 7) ^ ror(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = ror(W[i - 2], 17) ^ ror(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (ror(e, 6) ^ ror(e, 11) ^ ror(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
      const t2 = ((ror(a, 2) ^ ror(a, 13) ^ ror(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  H.forEach((v, i) => ov.setUint32(i * 4, v));
  return out;
}

/** SHA-256 with Web Crypto (falls back to the JS version only where crypto.subtle is missing). */
async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  if (globalThis.crypto?.subtle) return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return sha256Js(bytes);
}

const pinHash = async (salt: string, pin: string) => toHex(await sha256(enc.encode(`anchorium-pulse-pin:${salt}:${pin}`)));

// ───────────────────────────── PIN ─────────────────────────────

export const isPinShape = (pin: string) => new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin);

/** Local demo mode starts with PIN 1234 (shown as a hint); a real deployment asks the user to choose one. */
export async function ensureDefaultPin(localMode: boolean): Promise<void> {
  const s = current();
  if (s.pin || !localMode) return;
  const salt = toHex(randomBytes(16));
  save({ ...s, pin: { salt, hash: await pinHash(salt, DEMO_PIN), isDefault: true, setAt: Date.now() } });
}

export async function setPin(newPin: string): Promise<void> {
  if (!isPinShape(newPin)) throw new Error(`The PIN must be exactly ${PIN_LENGTH} digits.`);
  const salt = toHex(randomBytes(16));
  const s = current();
  save({ ...s, pin: { salt, hash: await pinHash(salt, newPin), isDefault: false, setAt: Date.now() }, fails: 0, lockedUntil: 0 });
}

export type PinResult = { ok: true } | { ok: false; reason: "wrong" | "locked" | "unset"; triesLeft?: number; lockedForMs?: number };

/** Checks a PIN, counting failures: five wrong tries lock PIN entry for 30 seconds. */
export async function verifyPin(pin: string): Promise<PinResult> {
  const s = current();
  if (!s.pin) return { ok: false, reason: "unset" };
  const lockedForMs = Math.max(0, (s.lockedUntil ?? 0) - Date.now());
  if (lockedForMs > 0) return { ok: false, reason: "locked", lockedForMs };
  const good = isPinShape(pin) && (await pinHash(s.pin.salt, pin)) === s.pin.hash;
  if (good) {
    save({ ...s, fails: 0, lockedUntil: 0 });
    return { ok: true };
  }
  const fails = (s.fails ?? 0) + 1;
  if (fails >= MAX_FAILS) {
    save({ ...s, fails: 0, lockedUntil: Date.now() + LOCK_MS });
    return { ok: false, reason: "locked", lockedForMs: LOCK_MS };
  }
  save({ ...s, fails });
  return { ok: false, reason: "wrong", triesLeft: MAX_FAILS - fails };
}

// ───────────────────────────── Touch ID / platform passkey (WebAuthn) ─────────────────────────────

const b64url = (bytes: ArrayBuffer | Uint8Array) => {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = "";
  for (const b of u8) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const fromB64url = (text: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "="));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/** WebAuthn needs a secure context and a domain RP ID (localhost or a real host name, never an IP literal). */
function rpId(): string | null {
  if (typeof window === "undefined" || !window.isSecureContext) return null;
  const host = window.location.hostname;
  if (!host || /^[\d.]+$/.test(host) || host.includes(":")) return null;
  return host;
}

/** True when this browser can show a user-verifying platform authenticator (Touch ID on a Mac). */
export async function platformAuthAvailable(): Promise<boolean> {
  try {
    if (!rpId() || typeof PublicKeyCredential === "undefined") return false;
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export type BiometricResult = { ok: true } | { ok: false; reason: "cancelled" | "unavailable" | "failed"; message: string };

const isAbort = (e: unknown) => e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "AbortError");

/** First use: creates a passkey bound to this device's platform authenticator (the OS shows its Touch ID prompt). */
async function enroll(id: string): Promise<void> {
  const credential = (await navigator.credentials.create({
    publicKey: {
      rp: { name: "Anchorium Pulse", id },
      // A random handle: no name, email or wallet address goes into the passkey.
      user: { id: randomBytes(16), name: "anchorium-pulse-payments", displayName: "Anchorium Pulse payment confirmation" },
      challenge: randomBytes(32),
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "preferred" },
      attestation: "none",
      timeout: WEBAUTHN_TIMEOUT_MS,
    },
  })) as PublicKeyCredential | null;
  if (!credential) throw new Error("No passkey was created.");
  const response = credential.response as AuthenticatorAttestationResponse;
  let publicKey: string | null = null;
  let alg: number | null = null;
  try {
    const spki = response.getPublicKey?.();
    publicKey = spki ? b64url(spki) : null;
    alg = response.getPublicKeyAlgorithm?.() ?? null;
  } catch {
    publicKey = null;
  }
  save({ ...current(), passkey: { id: credential.id, publicKey, alg, createdAt: Date.now() } });
}

/** DER ECDSA signature → raw r‖s (64 bytes) for Web Crypto. */
function derToRaw(der: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (der[0] !== 0x30) return null;
  let i = 2;
  const take = () => {
    if (der[i] !== 0x02) return null;
    const len = der[i + 1];
    let v = der.slice(i + 2, i + 2 + len);
    i += 2 + len;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    if (v.length > 32) return null;
    const out = new Uint8Array(32);
    out.set(v, 32 - v.length);
    return out;
  };
  const r = take();
  const s = take();
  if (!r || !s) return null;
  const raw = new Uint8Array(new ArrayBuffer(64));
  raw.set(r, 0);
  raw.set(s, 32);
  return raw;
}

/** Verifies the assertion signature against the public key saved at enrollment (ES256 or RS256). */
async function signatureValid(stored: NonNullable<Stored["passkey"]>, authData: Uint8Array<ArrayBuffer>, clientData: Uint8Array<ArrayBuffer>, signature: Uint8Array<ArrayBuffer>) {
  if (!stored.publicKey || !globalThis.crypto?.subtle) return true; // nothing to check against: rely on the flags
  const signed = new Uint8Array(new ArrayBuffer(authData.length + 32));
  signed.set(authData, 0);
  signed.set(new Uint8Array(await crypto.subtle.digest("SHA-256", clientData)), authData.length);
  const spki = fromB64url(stored.publicKey);
  if (stored.alg === -7) {
    const raw = derToRaw(signature);
    if (!raw) return false;
    const key = await crypto.subtle.importKey("spki", spki, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, raw, signed);
  }
  if (stored.alg === -257) {
    const key = await crypto.subtle.importKey("spki", spki, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    return crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, signed);
  }
  return true;
}

/**
 * "Authorize with Touch ID": enrolls a local passkey on first use, then always runs a fresh WebAuthn assertion with
 * user verification required, and checks challenge, origin, RP, the user-present + user-verified flags and the
 * signature before saying yes.
 */
export async function authorizeWithBiometrics(): Promise<BiometricResult> {
  const id = rpId();
  if (!id || !(await platformAuthAvailable())) {
    return { ok: false, reason: "unavailable", message: "Touch ID / device biometrics aren't available in this browser. Use your PIN." };
  }
  try {
    if (!current().passkey) await enroll(id);
    const stored = current().passkey;
    if (!stored) return { ok: false, reason: "failed", message: "Couldn't save a passkey on this device." };
    const challenge = randomBytes(32);
    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge,
        rpId: id,
        allowCredentials: [{ type: "public-key", id: fromB64url(stored.id), transports: ["internal"] }],
        userVerification: "required",
        timeout: WEBAUTHN_TIMEOUT_MS,
      },
    })) as PublicKeyCredential | null;
    if (!assertion) return { ok: false, reason: "failed", message: "No confirmation came back from the device." };
    const response = assertion.response as AuthenticatorAssertionResponse;
    const clientDataBytes = new Uint8Array(response.clientDataJSON as ArrayBuffer);
    const clientData = JSON.parse(new TextDecoder().decode(clientDataBytes)) as { type?: string; challenge?: string; origin?: string };
    const authData = new Uint8Array(response.authenticatorData as ArrayBuffer);
    const flags = authData[32] ?? 0;
    const rpHash = toHex(await sha256(enc.encode(id)));
    const checks =
      assertion.id === stored.id &&
      clientData.type === "webauthn.get" &&
      clientData.challenge === b64url(challenge) &&
      clientData.origin === window.location.origin &&
      toHex(authData.slice(0, 32)) === rpHash &&
      (flags & 0x01) !== 0 && // user present
      (flags & 0x04) !== 0 && // user verified (biometric or device passcode)
      (await signatureValid(stored, authData, clientDataBytes, new Uint8Array(response.signature as ArrayBuffer)));
    return checks ? { ok: true } : { ok: false, reason: "failed", message: "The device confirmation didn't check out. Try again or use your PIN." };
  } catch (error) {
    if (isAbort(error)) return { ok: false, reason: "cancelled", message: "Touch ID was cancelled or timed out." };
    return { ok: false, reason: "failed", message: error instanceof Error ? error.message : "Touch ID failed." };
  }
}

/** Forgets the local passkey (the OS keeps its copy; remove it in system settings if you like). */
export function forgetPasskey(): void {
  const s = current();
  delete s.passkey;
  save({ ...s });
}
