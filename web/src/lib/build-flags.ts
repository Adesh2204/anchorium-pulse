/**
 * Flags fixed at BUILD time. Next.js inlines static `process.env.NEXT_PUBLIC_*` reads as string literals.
 *
 * To make a mainnet build DROP code (and its strings), write the check in the module that uses it, e.g.
 * `const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";`. An imported constant is not folded
 * across webpack modules, so its dead branch would still ship. `scripts/check-prod-bundle.mjs` greps the output.
 */
export const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";
export const IS_STAGING_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "testnet";

/** Demo Shop, orders and the sponsor desk: local and staging only (see src/proxy.ts). */
export const GUEST_CHECKOUT_ENABLED = !IS_MAINNET_BUILD;
