#!/usr/bin/env node
/**
 * End-to-end wallet sign-in test (SIWE) with a throwaway wallet created in memory for this run only: its key is never
 * printed, stored or funded. Also checks the session cookie, sign-out and the Google/GitHub redirects.
 *
 *   node scripts/test-auth.mjs [baseUrl]        (run from the repo root; uses web/node_modules/viem)
 *
 * The test account is recorded in D1 `users` like any sign-in (provider "wallet", the throwaway address). Remove it
 * afterwards with the DELETE statement this script prints.
 */
import { createRequire } from "node:module";

const require = createRequire(new URL("../web/package.json", import.meta.url));
const { generatePrivateKey, privateKeyToAccount } = require("viem/accounts");
const { createSiweMessage } = require("viem/siwe");

const base = (process.argv[2] ?? "https://anchorium-pulse.anchorium-pulse-web.workers.dev").replace(/\/$/, "");
const host = new URL(base).host;
let pass = 0;
let fail = 0;
const check = (name, ok, detail = "") => {
  ok ? pass++ : fail++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const cookieOf = (res, name) => {
  for (const c of res.headers.getSetCookie?.() ?? []) if (c.startsWith(`${name}=`)) return c.split(";")[0];
  return null;
};

const account = privateKeyToAccount(generatePrivateKey());

// 1. Nonce (httpOnly cookie + body).
const n = await fetch(`${base}/api/auth/nonce`);
const { nonce } = await n.json();
const nonceCookie = cookieOf(n, "pulse_siwe_nonce");
check("nonce issued with an httpOnly cookie", !!nonce && !!nonceCookie);

// 2. Sign and post.
const now = new Date();
const message = createSiweMessage({
  domain: host,
  address: account.address,
  statement: "Sign in to Anchorium Pulse. This is not a transaction and costs no gas.",
  uri: base,
  version: "1",
  chainId: 56,
  nonce,
  issuedAt: now,
  expirationTime: new Date(now.getTime() + 10 * 60 * 1000),
});
const signature = await account.signMessage({ message });
const bad = await fetch(`${base}/api/auth/wallet`, {
  method: "POST",
  headers: { "content-type": "application/json", cookie: nonceCookie },
  body: JSON.stringify({ message, signature: signature.slice(0, -4) + "0000" }),
});
check("a wrong signature is refused", bad.status === 401 || bad.status === 400, `HTTP ${bad.status}`);
const noNonce = await fetch(`${base}/api/auth/wallet`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, signature }) });
check("a signature without this browser's nonce is refused", noNonce.status === 401, `HTTP ${noNonce.status}`);
const ok = await fetch(`${base}/api/auth/wallet`, {
  method: "POST",
  headers: { "content-type": "application/json", cookie: nonceCookie },
  body: JSON.stringify({ message, signature }),
});
const session = cookieOf(ok, "ap_session");
check("valid signature signs in and sets the session cookie", ok.status === 200 && !!session, `HTTP ${ok.status}`);

// 3. Session.
const s = await (await fetch(`${base}/api/auth/session`, { headers: { cookie: session ?? "" } })).json();
check("session reports the wallet", s.user?.provider === "wallet" && s.user?.address === account.address, s.user?.address ?? "no user");
const tampered = await (await fetch(`${base}/api/auth/session`, { headers: { cookie: (session ?? "").replace(/.$/, (c) => (c === "A" ? "B" : "A")) } })).json();
check("a tampered session cookie is rejected", tampered.user === null);

// 4. Sign out clears the cookie.
const out = await fetch(`${base}/api/auth/signout`, { method: "POST", headers: { cookie: session ?? "" } });
check("sign-out clears the cookie", (cookieOf(out, "ap_session") ?? "x") === "ap_session=");

// 5. OAuth redirects go to the providers with our callback URL.
for (const p of ["google", "github"]) {
  const r = await fetch(`${base}/api/auth/signin/${p}?callbackUrl=/dashboard`, { redirect: "manual" });
  const loc = r.headers.get("location") ?? "";
  const providerHost = p === "google" ? "accounts.google.com" : "github.com";
  const enabled = s.providers?.includes(p) || (await (await fetch(`${base}/api/auth/session`)).json()).providers.includes(p);
  if (!enabled) {
    check(`${p}: not configured here, sends to /login?error=Configuration`, loc.includes("error=Configuration"));
    continue;
  }
  const cb = new URL(loc).searchParams.get("redirect_uri");
  check(`${p}: redirects to ${providerHost}`, r.status === 302 && loc.includes(providerHost), `HTTP ${r.status}`);
  check(`${p}: callback is ${base}/api/auth/callback/${p}`, cb === `${base}/api/auth/callback/${p}`, cb ?? "");
  const cbBad = await fetch(`${base}/api/auth/callback/${p}?code=x&state=y`, { redirect: "manual" });
  check(`${p}: callback without our state cookie is refused`, (cbBad.headers.get("location") ?? "").includes("error=OAuthCallback"));
}

console.log(`\n${pass} passed, ${fail} failed`);
console.log(`Cleanup: npx wrangler d1 execute anchorium-pulse --remote --command "DELETE FROM users WHERE provider = 'wallet' AND provider_account_id = '${account.address.toLowerCase()}'"`);
process.exit(fail ? 1 : 0);
