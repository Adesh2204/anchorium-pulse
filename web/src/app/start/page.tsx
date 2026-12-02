import type { Metadata } from "next";
import { StartGuide } from "@/components/start-guide";
import { getAppConfig } from "@/lib/config.server";
import { estimateActionGas } from "@/lib/pricing.server";

// Build-time flag, declared in this module so the minifier drops local-only code (and its strings) from mainnet.
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

export const metadata: Metadata = {
  title: "Start in 60 seconds",
  description: "Get your .ai Agent ID, turn on payments, then pay a friend ₹10 or join a split. A 60-second guide.",
};
// Rendered per request (the root layout is force-dynamic too), so it needs no incremental cache on Workers.
export const dynamic = "force-dynamic";

export default async function StartPage() {
  const cfg = getAppConfig();
  const est = (!IS_MAINNET_BUILD && cfg.mode === "local") ? null : await estimateActionGas(cfg, ["activate", "payNative", "payToken", "splitShare"]);
  // Only live numbers: hide the estimate if the gas price, coin price or FX rate had to fall back.
  const gas = est && !Object.values(est).some((g) => g.fallback) ? est : null;
  const appUrl = cfg.siteUrl ?? "https://<this-site>";
  return <StartGuide appUrl={appUrl} gas={gas} />;
}
