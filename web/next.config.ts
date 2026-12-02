import path from "node:path";
import type { NextConfig } from "next";

// Commands always run from web/, so the working directory is the app root.
const appRoot = process.cwd();

// Fail the build loudly when a deployed (testnet/mainnet) build is missing config it can't work without.
// Only names are printed, never values. /api/health reports the same list at runtime.
const mode = process.env.NEXT_PUBLIC_CHAIN_MODE?.trim();
if (mode === "testnet" || mode === "mainnet") {
  // The hub address and deploy block are read at RUNTIME (config.server.ts), so on Cloudflare they can be set as Worker
  // vars after the contract is deployed. A mainnet build without them is allowed: the dashboard shows "Payments open
  // very soon" and every payment control stays off until they are set. Testnet still needs them at build time.
  const required = ["NEXT_PUBLIC_SITE_URL"];
  if (mode === "testnet") {
    required.push("NEXT_PUBLIC_HUB_ADDRESS", "NEXT_PUBLIC_DEPLOY_BLOCK", "NEXT_PUBLIC_AGENT_ID_ADDRESS", "NEXT_PUBLIC_USDT_ADDRESS");
  } else if (!process.env.NEXT_PUBLIC_HUB_ADDRESS?.trim() || !process.env.NEXT_PUBLIC_DEPLOY_BLOCK?.trim()) {
    console.warn("[config] mainnet build without NEXT_PUBLIC_HUB_ADDRESS/NEXT_PUBLIC_DEPLOY_BLOCK: payments stay off until they are set at runtime.");
  }
  // A mainnet build must never carry testnet addresses or a staging site URL.
  if (mode === "mainnet" && /staging|testnet/i.test(process.env.NEXT_PUBLIC_SITE_URL ?? "")) {
    throw new Error("[config] mainnet build has a staging/testnet NEXT_PUBLIC_SITE_URL");
  }
  const missing = required.filter((k) => !process.env[k]?.trim());
  if (missing.length) throw new Error(`[config] ${mode} build is missing: ${missing.join(", ")}. See web/.env.example.`);
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The deployed git SHA for /api/health and browser error reports. scripts/cf-deploy.mjs sets APP_COMMIT; CI has GITHUB_SHA.
  env: { APP_COMMIT: (process.env.APP_COMMIT ?? process.env.GITHUB_SHA ?? "local").slice(0, 12) },
  turbopack: { root: appRoot },
  outputFileTracingRoot: appRoot,
  // The receipt image route reads the bundled Inter fonts from disk.
  outputFileTracingIncludes: { "/api/receipt": ["./assets/fonts/**/*"] },
  poweredByHeader: false,
  // Mainnet: swap the local/staging-only Guest Checkout modules (demo shop, sample catalog, sponsor desk, order
  // tracker) for empty stand-ins, so none of their code or sample content ships. See src/mainnet-stubs/README.md.
  webpack(config, { webpack }) {
    if (mode === "mainnet") {
      const stub = (name: string) => path.join(appRoot, "src", "mainnet-stubs", name);
      const swaps: [RegExp, string][] = [
        [/[\\/]src[\\/]components[\\/]checkout-view\.tsx$/, stub("checkout-view.tsx")],
        [/[\\/]src[\\/]components[\\/]sponsor-desk\.tsx$/, stub("sponsor-desk.tsx")],
        [/[\\/]src[\\/]components[\\/]order-tracker\.tsx$/, stub("order-tracker.tsx")],
        [/[\\/]src[\\/]lib[\\/]catalog\.ts$/, stub("catalog.ts")],
      ];
      for (const [from, to] of swaps) config.plugins.push(new webpack.NormalModuleReplacementPlugin(from, to));
    }
    return config;
  },
  // Staging and local builds tell every crawler to stay out, on every response.
  async headers() {
    return mode === "mainnet" ? [] : [{ source: "/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }];
  },
};

export default nextConfig;
