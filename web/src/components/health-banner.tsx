"use client";

import { Clock, TriangleExclamationPoint } from "lucide-react";
import { useChainHealth } from "@/lib/hooks";
import { useApp } from "./app-context";

// Build-time flag, declared in this module so the minifier drops local-only code (and its strings) from mainnet.
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

/** Tells the user exactly what to run when the local chain or the hub isn't there. */
export function HealthBanner() {
  const { cfg } = useApp();
  const health = useChainHealth();
  let message: string | null = null;
  if (!cfg.hub) {
    message =
      !IS_MAINNET_BUILD && cfg.mode === "local"
        ? "No local deployment found. Start `anvil`, then run ./contracts/script/local-dev.sh"
        : "Payments open very soon. You can sign in and set up your profile now.";
  } else if (health.data && !health.data.reachable) {
    message = !IS_MAINNET_BUILD && cfg.mode === "local" ? `Local chain offline. Start it with \`anvil\` (${cfg.rpcUrl}).` : "Can't reach the network right now. We're retrying on a backup connection.";
  } else if (health.data && !health.data.hubDeployed) {
    message =
      !IS_MAINNET_BUILD && cfg.mode === "local"
        ? "Anvil is running but the hub isn't deployed on it. Run ./contracts/script/local-dev.sh"
        : `Payments are paused: the payment contract isn't reachable on ${cfg.chainName} right now. Please try again later.`;
  }
  if (!message) return null;
  // Before launch (no contract yet, on a deployed build) the note is calm gold; real problems stay amber.
  const calm = !cfg.hub && (IS_MAINNET_BUILD || cfg.mode !== "local");
  const Icon = calm ? Clock : TriangleExclamationPoint;
  return (
    <div role="status" className={calm ? "border-y border-pulse-400/20 bg-pulse-400/[0.06]" : "border-y border-ember-300/20 bg-ember-300/[0.08]"}>
      <p className={`mx-auto flex max-w-5xl items-start gap-2 px-4 py-2.5 text-sm ${calm ? "text-pulse-100" : "text-ember-100"}`}>
        <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>{message}</span>
      </p>
    </div>
  );
}
