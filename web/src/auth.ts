import NextAuth, { type NextAuthConfig } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";
import Google from "next-auth/providers/google";
import { cookies } from "next/headers";
import { createPublicClient, getAddress, http } from "viem";
import { bsc } from "viem/chains";
import { parseSiweMessage, verifySiweMessage } from "viem/siwe";
import { getAppConfig } from "@/lib/config.server";
import { OAUTH_PROVIDERS, SIWE_NONCE_COOKIE, type OAuthProviderId } from "@/lib/auth-shared";
import { recordSignInSoon } from "@/lib/users.server";

/**
 * Sign-in for Anchorium Pulse.
 *
 * - Wallets (Brave Wallet, MetaMask, Binance Wallet, Trust, Rabby…): Sign-In with Ethereum (EIP-4361). The wallet signs a
 *   one-time message; the server checks the signature (EOAs and smart-contract wallets via ERC-1271/6492). No key ever
 *   leaves the wallet and nothing is sent on-chain.
 * - OAuth (Google, GitHub): each provider turns on as soon as its AUTH_<PROVIDER>_ID and AUTH_<PROVIDER>_SECRET are
 *   set on the server. Callbacks: /api/auth/callback/google and /api/auth/callback/github.
 *
 * Sessions are signed JWT cookies (AUTH_SECRET), so no database round-trip per page view. MongoDB only records the
 * first and latest sign-in per account (see users.server.ts), and a database outage never blocks a sign-in.
 */

/** Runtime env read (Workers populate process.env per request, so read lazily). */
function env(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

export function enabledOAuthProviders(): OAuthProviderId[] {
  return OAUTH_PROVIDERS.filter((p) => env(`AUTH_${p.env}_ID`) && env(`AUTH_${p.env}_SECRET`)).map((p) => p.id);
}

const MAX_MESSAGE_AGE_MS = 10 * 60 * 1000;

const wallet = Credentials({
  id: "wallet",
  name: "Wallet",
  credentials: { message: { type: "text" }, signature: { type: "text" } },
  async authorize(credentials, request) {
    const message = typeof credentials?.message === "string" ? credentials.message : "";
    const signature = typeof credentials?.signature === "string" ? credentials.signature : "";
    if (!message || !/^0x[0-9a-fA-F]+$/.test(signature)) return null;

    const fields = parseSiweMessage(message);
    if (!fields.address || !fields.nonce || !fields.issuedAt || !fields.domain) return null;

    // The nonce must be the one this browser was handed (httpOnly cookie), so a captured signature can't be replayed elsewhere.
    const jar = await cookies();
    const expectedNonce = jar.get(SIWE_NONCE_COOKIE)?.value;
    if (!expectedNonce || expectedNonce !== fields.nonce) return null;

    // The message must name this site (the host serving the request, or the configured public URL when a proxy
    // rewrites the Host header) and be fresh.
    const allowedHosts = new Set([new URL(request.url).host]);
    const siteUrl = env("NEXT_PUBLIC_SITE_URL");
    if (siteUrl) {
      try {
        allowedHosts.add(new URL(siteUrl).host);
      } catch {
        /* malformed NEXT_PUBLIC_SITE_URL: ignore */
      }
    }
    if (!allowedHosts.has(fields.domain)) return null;
    const host = fields.domain;
    const age = Date.now() - fields.issuedAt.getTime();
    if (age < -60_000 || age > MAX_MESSAGE_AGE_MS) return null;
    if (fields.expirationTime && fields.expirationTime.getTime() < Date.now()) return null;

    const cfg = getAppConfig();
    const client = createPublicClient({ chain: bsc, transport: http(cfg.mode === "mainnet" ? cfg.rpcUrl : undefined) });
    const valid = await verifySiweMessage(client, {
      message,
      signature: signature as `0x${string}`,
      domain: host,
      nonce: expectedNonce,
    }).catch(() => false);
    if (!valid) return null;

    jar.delete(SIWE_NONCE_COOKIE);
    const address = getAddress(fields.address);
    return { id: address, name: `${address.slice(0, 6)}…${address.slice(-4)}`, address };
  },
});

function buildConfig(): NextAuthConfig {
  const oauth = enabledOAuthProviders();
  const providers: NextAuthConfig["providers"] = [wallet];
  if (oauth.includes("google")) providers.push(Google);
  if (oauth.includes("github")) providers.push(GitHub);

  return {
    providers,
    trustHost: true,
    session: { strategy: "jwt", maxAge: 30 * 24 * 60 * 60 },
    pages: { signIn: "/login", error: "/login" },
    callbacks: {
      async jwt({ token, user, account }) {
        if (account) {
          token.provider = account.provider;
          if (user && "address" in user && typeof user.address === "string") token.address = user.address;
        }
        return token;
      },
      async session({ session, token }) {
        session.user.provider = typeof token.provider === "string" ? token.provider : undefined;
        session.user.address = typeof token.address === "string" ? token.address : undefined;
        return session;
      },
    },
    events: {
      async signIn({ user, account }) {
        if (!account) return;
        // Never stores name or email (see /privacy). Bounded and non-blocking: a database outage can't stall sign-in.
        await recordSignInSoon({
          provider: account.provider,
          providerAccountId: account.providerAccountId,
          address: "address" in user && typeof user.address === "string" ? user.address : null,
        });
      },
    },
  };
}

// Lazy config: the provider list is rebuilt from the runtime env on each request.
export const { handlers, auth, signIn, signOut } = NextAuth(() => buildConfig());
