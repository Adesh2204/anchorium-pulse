import type { NextConfig } from "next";

/**
 * Static export: every page becomes plain HTML/JS in out/, served by Cloudflare Workers Static Assets with zero
 * Worker CPU. The API lives in worker/ (a small Hono Worker). See docs/DEPLOY.md.
 *
 * The build is always BNB Smart Chain mainnet: NEXT_PUBLIC_CHAIN_MODE is pinned here, so no local or testnet code
 * path can ship. The other NEXT_PUBLIC_* values come from web/wrangler.jsonc (scripts/cf-deploy.mjs passes them).
 */
const site = process.env.NEXT_PUBLIC_SITE_URL?.trim() ?? "";
if (/staging|testnet/i.test(site)) throw new Error("[config] mainnet build has a staging/testnet NEXT_PUBLIC_SITE_URL");
if (!process.env.NEXT_PUBLIC_HUB_ADDRESS?.trim() && process.env.npm_lifecycle_event === "build") {
  console.warn("[config] building without NEXT_PUBLIC_HUB_ADDRESS: on-chain buttons say \"Payments open very soon\" until it is set.");
}

const nextConfig: NextConfig = {
  output: "export",
  reactStrictMode: true,
  poweredByHeader: false,
  images: { unoptimized: true },
  // The deployed git SHA for /api/health and browser error reports. scripts/cf-deploy.mjs sets APP_COMMIT; CI has GITHUB_SHA.
  env: {
    NEXT_PUBLIC_CHAIN_MODE: "mainnet",
    APP_COMMIT: (process.env.APP_COMMIT ?? process.env.GITHUB_SHA ?? "local").slice(0, 12),
  },
  turbopack: { root: process.cwd() },
};

export default nextConfig;
