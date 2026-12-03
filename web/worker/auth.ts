import { getAddress } from "viem";
import { generateSiweNonce, parseSiweMessage, verifySiweMessage } from "viem/siwe";
import { OAUTH_PROVIDERS, safeCallback, SIWE_NONCE_COOKIE, type OAuthProviderId } from "@/lib/auth-shared";
import { getPublicClient } from "@/lib/chain.server";
import { getAppConfig } from "@/lib/config.server";
import { bad, json, NO_STORE, rateLimit, readJsonBody, tooMany } from "@/lib/guard.server";
import { recordSignIn } from "@/lib/users.server";

/**
 * Sign-in for Anchorium Pulse, without an auth library (each request stays well under 1 ms of CPU):
 *
 * - Wallets: Sign-In with Ethereum (EIP-4361). The server checks the nonce (httpOnly cookie), domain and age, then
 *   verifies the signature with an eth_call to the ERC-6492 universal validator (EOAs and smart wallets), so the
 *   elliptic-curve math runs on the RPC node, not in the Worker.
 * - Google and GitHub: the OAuth authorization-code flow (PKCE for Google), on the same callback URLs as before
 *   (/api/auth/callback/google, /api/auth/callback/github), so nothing changes in the provider consoles.
 * - Session: an HMAC-SHA256 signed cookie (AUTH_SECRET, WebCrypto). No database read per request.
 *
 * Users only ever get stored as {provider, account id, wallet address, timestamps}; see lib/user-record.ts.
 */

export const SESSION_COOKIE = "ap_session";
const OAUTH_COOKIE = "ap_oauth";
const SESSION_DAYS = 30;
const MAX_MESSAGE_AGE_MS = 10 * 60 * 1000;

export type Session = { sub: string; provider: string; address: string | null; name: string | null; iat: number; exp: number };

function env(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

export function enabledOAuthProviders(): OAuthProviderId[] {
  return OAUTH_PROVIDERS.filter((p) => env(`AUTH_${p.env}_ID`) && env(`AUTH_${p.env}_SECRET`)).map((p) => p.id);
}

// ---------- signing ----------

const enc = new TextEncoder();
// The resolved key is cached, never the promise: Workers drop a promise that outlives the request that created it.
let key: CryptoKey | null = null;
let keyFor = "";

async function hmacKey(): Promise<CryptoKey> {
  const secret = env("AUTH_SECRET");
  if (!secret) throw new Error("AUTH_SECRET is not set");
  if (!key || keyFor !== secret) {
    key = await crypto.subtle.importKey("raw", enc.encode(`anchorium-pulse/session/v1:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    keyFor = secret;
  }
  return key;
}

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function sign(payload: unknown): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(), enc.encode(body)));
  return `${body}.${b64url(mac)}`;
}

async function unsign<T>(token: string | undefined): Promise<T | null> {
  if (!token) return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(), fromB64url(mac), enc.encode(body));
    return ok ? (JSON.parse(new TextDecoder().decode(fromB64url(body))) as T) : null;
  } catch {
    return null;
  }
}

// ---------- cookies ----------

export function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

function cookie(request: Request, name: string, value: string, maxAgeSec: number): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
}

/** The signed-in session, or null. Pure CPU (one HMAC verify), no database. */
export async function getSession(request: Request): Promise<Session | null> {
  const s = await unsign<Session>(readCookie(request, SESSION_COOKIE));
  return s && s.exp > Date.now() / 1000 ? s : null;
}

async function startSession(
  request: Request,
  input: { provider: string; accountId: string; address: string | null; name: string | null },
  waitUntil: (p: Promise<unknown>) => void,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const session: Session = { sub: `${input.provider}:${input.accountId}`, provider: input.provider, address: input.address, name: input.name, iat: now, exp: now + SESSION_DAYS * 86_400 };
  // Recorded in the background: a database hiccup never blocks or slows a sign-in.
  waitUntil(
    recordSignIn({ provider: input.provider, providerAccountId: input.accountId, address: input.address }).catch((e: unknown) =>
      console.warn("[auth] sign-in not recorded:", (e as Error).message),
    ),
  );
  return cookie(request, SESSION_COOKIE, await sign(session), SESSION_DAYS * 86_400);
}

// ---------- routes ----------

/** GET /api/auth/session → { user, providers }. */
export async function sessionRoute(request: Request): Promise<Response> {
  const s = await getSession(request);
  return json({ user: s ? { provider: s.provider, address: s.address, name: s.name } : null, providers: ["wallet", ...enabledOAuthProviders()] });
}

/** GET /api/auth/nonce (and the old /api/siwe-nonce) → a one-time SIWE nonce, held in an httpOnly cookie for 10 minutes. */
export function nonceRoute(request: Request): Response {
  const nonce = generateSiweNonce();
  return new Response(JSON.stringify({ nonce }), {
    headers: { "content-type": "application/json", ...NO_STORE, "set-cookie": cookie(request, SIWE_NONCE_COOKIE, nonce, 600) },
  });
}

/** POST /api/auth/wallet {message, signature} → sets the session cookie. */
export async function walletRoute(request: Request, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  if (!(await rateLimit(request, "auth-wallet", "write"))) return tooMany();
  const body = (await readJsonBody(request)) as { message?: unknown; signature?: unknown } | null;
  const message = typeof body?.message === "string" ? body.message : "";
  const signature = typeof body?.signature === "string" ? body.signature : "";
  if (!message || message.length > 2_000 || !/^0x[0-9a-fA-F]+$/.test(signature)) return bad("Sign-in failed. Please try again.");

  const fields = parseSiweMessage(message);
  if (!fields.address || !fields.nonce || !fields.issuedAt || !fields.domain) return bad("Sign-in failed. Please try again.");
  // The nonce must be the one this browser was handed (httpOnly cookie), so a captured signature can't be replayed.
  const expectedNonce = readCookie(request, SIWE_NONCE_COOKIE);
  if (!expectedNonce || expectedNonce !== fields.nonce) return bad("That sign-in request expired. Please try again.", 401);
  // The message must name this site and be fresh.
  const allowedHosts = new Set([new URL(request.url).host]);
  const siteUrl = env("NEXT_PUBLIC_SITE_URL");
  if (siteUrl) {
    try {
      allowedHosts.add(new URL(siteUrl).host);
    } catch {
      /* malformed NEXT_PUBLIC_SITE_URL: ignore */
    }
  }
  if (!allowedHosts.has(fields.domain)) return bad("Sign-in failed: wrong site.", 401);
  const age = Date.now() - fields.issuedAt.getTime();
  if (age < -60_000 || age > MAX_MESSAGE_AGE_MS) return bad("That sign-in request expired. Please try again.", 401);
  if (fields.expirationTime && fields.expirationTime.getTime() < Date.now()) return bad("That sign-in request expired. Please try again.", 401);

  const valid = await verifySiweMessage(getPublicClient(getAppConfig()), {
    message,
    signature: signature as `0x${string}`,
    domain: fields.domain,
    nonce: expectedNonce,
  }).catch(() => false);
  if (!valid) return bad("The signature didn't match. Please try again.", 401);

  const address = getAddress(fields.address);
  const headers = new Headers({ "content-type": "application/json", ...NO_STORE });
  headers.append("set-cookie", await startSession(request, { provider: "wallet", accountId: address, address, name: `${address.slice(0, 6)}…${address.slice(-4)}` }, waitUntil));
  headers.append("set-cookie", cookie(request, SIWE_NONCE_COOKIE, "", 0));
  return new Response(JSON.stringify({ ok: true }), { headers });
}

/** POST /api/auth/signout → clears the session. */
export function signoutRoute(request: Request): Response {
  return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json", ...NO_STORE, "set-cookie": cookie(request, SESSION_COOKIE, "", 0) } });
}

// ---------- OAuth ----------

type OAuthState = { p: OAuthProviderId; state: string; verifier: string; cb: string; exp: number };

const PROVIDERS = {
  google: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    scope: "openid profile",
  },
  github: {
    authorize: "https://github.com/login/oauth/authorize",
    token: "https://github.com/login/oauth/access_token",
    scope: "read:user",
  },
} as const;

function origin(request: Request): string {
  return new URL(request.url).origin;
}

function redirectUri(request: Request, p: OAuthProviderId): string {
  return `${origin(request)}/api/auth/callback/${p}`;
}

function randomToken(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

function loginError(request: Request, code: string): Response {
  return Response.redirect(`${origin(request)}/login?error=${encodeURIComponent(code)}`, 302);
}

/** GET /api/auth/signin/:provider?callbackUrl=/dashboard → redirect to Google/GitHub. */
export async function oauthStartRoute(request: Request, p: string): Promise<Response> {
  if (p !== "google" && p !== "github") return bad("Unknown sign-in method", 404);
  if (!enabledOAuthProviders().includes(p)) return loginError(request, "Configuration");
  const url = new URL(request.url);
  const st: OAuthState = { p, state: randomToken(16), verifier: randomToken(32), cb: safeCallback(url.searchParams.get("callbackUrl")), exp: Date.now() + 10 * 60_000 };
  const conf = PROVIDERS[p];
  const q = new URLSearchParams({
    client_id: env(`AUTH_${p.toUpperCase()}_ID`) as string,
    redirect_uri: redirectUri(request, p),
    response_type: "code",
    scope: conf.scope,
    state: st.state,
  });
  if (p === "google") {
    const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(st.verifier))));
    q.set("code_challenge", challenge);
    q.set("code_challenge_method", "S256");
    q.set("prompt", "select_account");
  }
  return new Response(null, { status: 302, headers: { location: `${conf.authorize}?${q}`, "set-cookie": cookie(request, OAUTH_COOKIE, await sign(st), 600), ...NO_STORE } });
}

function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  const part = jwt.split(".")[1];
  if (!part) return null;
  try {
    return JSON.parse(new TextDecoder().decode(fromB64url(part))) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** GET /api/auth/callback/:provider?code&state → exchanges the code, starts the session, redirects back. */
export async function oauthCallbackRoute(request: Request, p: string, waitUntil: (pr: Promise<unknown>) => void): Promise<Response> {
  if (p !== "google" && p !== "github") return bad("Unknown sign-in method", 404);
  const url = new URL(request.url);
  if (url.searchParams.get("error")) return loginError(request, "AccessDenied");
  const st = await unsign<OAuthState>(readCookie(request, OAUTH_COOKIE));
  const code = url.searchParams.get("code");
  if (!st || st.p !== p || st.exp < Date.now() || !code || url.searchParams.get("state") !== st.state) return loginError(request, "OAuthCallback");

  const clientId = env(`AUTH_${p.toUpperCase()}_ID`);
  const clientSecret = env(`AUTH_${p.toUpperCase()}_SECRET`);
  if (!clientId || !clientSecret) return loginError(request, "Configuration");

  let accountId = "";
  let name: string | null = null;
  try {
    const form = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri(request, p), grant_type: "authorization_code" });
    if (p === "google") form.set("code_verifier", st.verifier);
    const tokenRes = await fetch(PROVIDERS[p].token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: form });
    const token = (await tokenRes.json()) as { id_token?: string; access_token?: string };
    if (p === "google") {
      // The id_token comes straight from Google's token endpoint over TLS, so its claims can be read directly
      // (OpenID Connect Core 3.1.3.7). Checked anyway: issuer, audience, expiry.
      const claims = token.id_token ? decodeJwtPayload(token.id_token) : null;
      const iss = claims?.iss;
      if (!claims || (iss !== "https://accounts.google.com" && iss !== "accounts.google.com") || claims.aud !== clientId || Number(claims.exp) * 1000 < Date.now()) {
        return loginError(request, "OAuthCallback");
      }
      accountId = String(claims.sub ?? "");
      name = typeof claims.given_name === "string" ? claims.given_name : typeof claims.name === "string" ? claims.name : null;
    } else {
      if (!token.access_token) return loginError(request, "OAuthCallback");
      const userRes = await fetch("https://api.github.com/user", {
        headers: { authorization: `Bearer ${token.access_token}`, accept: "application/vnd.github+json", "user-agent": "anchorium-pulse" },
      });
      const user = (await userRes.json()) as { id?: number; login?: string; name?: string | null };
      accountId = user.id !== undefined ? String(user.id) : "";
      name = user.name || user.login || null;
    }
  } catch (e) {
    console.warn("[auth] oauth exchange failed:", (e as Error).message);
    return loginError(request, "OAuthCallback");
  }
  if (!accountId) return loginError(request, "OAuthCallback");

  const headers = new Headers({ location: `${origin(request)}${st.cb}`, ...NO_STORE });
  headers.append("set-cookie", await startSession(request, { provider: p, accountId, address: null, name: name?.slice(0, 60) ?? null }, waitUntil));
  headers.append("set-cookie", cookie(request, OAUTH_COOKIE, "", 0));
  return new Response(null, { status: 302, headers });
}
