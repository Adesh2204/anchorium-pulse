import type { NextConfig } from "next";

// Commands always run from web/, so the working directory is the app root.
const appRoot = process.cwd();

// Fail the build loudly when a deployed (testnet/mainnet) build is missing config it can't work without.
// Only names are printed, never values. /api/health reports the same list at runtime.
const mode = process.env.NEXT_PUBLIC_CHAIN_MODE?.trim();
if (mode === "testnet" || mode === "mainnet") {
  const required = ["NEXT_PUBLIC_HUB_ADDRESS", "NEXT_PUBLIC_DEPLOY_BLOCK", "NEXT_PUBLIC_SITE_URL"];
  if (mode === "testnet") required.push("NEXT_PUBLIC_AGENT_ID_ADDRESS", "NEXT_PUBLIC_USDT_ADDRESS");
  if (process.env.VERCEL) required.push("MONGODB_URI");
  const missing = required.filter((k) => !process.env[k]?.trim());
  if (missing.length) throw new Error(`[config] ${mode} build is missing: ${missing.join(", ")}. See web/.env.example.`);
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  turbopack: { root: appRoot },
  outputFileTracingRoot: appRoot,
  // The receipt image route reads the bundled Inter fonts from disk.
  outputFileTracingIncludes: { "/api/receipt": ["./assets/fonts/**/*"] },
  poweredByHeader: false,
};

export default nextConfig;
