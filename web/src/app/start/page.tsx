import type { Metadata } from "next";
import { StartGuide } from "@/components/start-guide";
import { getAppConfig } from "@/lib/config.server";
import { estimateActionGas } from "@/lib/pricing.server";

export const metadata: Metadata = {
  title: "Start in 60 seconds",
  description: "Get your .ai Agent ID, turn on payments, then pay a friend ₹10 or join a split. A 60-second guide.",
};
// Rendered per request (the root layout is force-dynamic too), so it needs no incremental cache on Workers.
export const dynamic = "force-dynamic";

export default async function StartPage() {
  const cfg = getAppConfig();
  const gas = cfg.mode === "local" ? null : await estimateActionGas(cfg, ["activate", "payNative", "payToken", "splitShare"]);
  const appUrl = cfg.siteUrl ?? "https://<this-site>";
  return <StartGuide appUrl={appUrl} gas={gas} />;
}
