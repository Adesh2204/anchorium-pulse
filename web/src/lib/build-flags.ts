/**
 * Flags fixed at BUILD time. Next.js inlines static `process.env.NEXT_PUBLIC_*` reads as string literals, so in a
 * mainnet build these become `false` and the minifier drops the code behind them. `scripts/check-prod-bundle.mjs`
 * greps the build output to prove it.
 */
export const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";
export const IS_STAGING_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "testnet";

/** Demo Shop, orders and the sponsor desk: local and staging only (see src/proxy.ts). */
export const GUEST_CHECKOUT_ENABLED = !IS_MAINNET_BUILD;
