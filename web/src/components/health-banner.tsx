"use client";

import { TriangleExclamationPoint } from "lucide-react";
import { useChainHealth } from "@/lib/hooks";
import { useApp } from "./app-context";

/** Tells the user exactly what to run when the local chain or the hub isn't there. */
export function HealthBanner() {
  const { cfg } = useApp();
  const health = useChainHealth();
  let message: string | null = null;
  if (!cfg.hub) {
    message =
      cfg.mode === "local"
        ? "No local deployment found. Start `anvil`, then run ./contracts/script/local-dev.sh"
        : `Payments open very soon. The payment contract for ${cfg.chainName} is being deployed; sending switches on automatically.`;
  } else if (health.data && !health.data.reachable) {
    message = cfg.mode === "local" ? `Local chain offline. Start it with \`anvil\` (${cfg.rpcUrl}).` : "Can't reach the network right now. We're retrying on a backup connection.";
  } else if (health.data && !health.data.hubDeployed) {
    message =
      cfg.mode === "local"
        ? "Anvil is running but the hub isn't deployed on it. Run ./contracts/script/local-dev.sh"
        : `Payments are paused: the payment contract isn't reachable on ${cfg.chainName} right now. Please try again later.`;
  }
  if (!message) return null;
  return (
    <div role="status" className="border-y border-ember-300/20 bg-ember-300/[0.08]">
      <p className="mx-auto flex max-w-5xl items-start gap-2 px-4 py-2.5 text-sm text-ember-100">
        <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>{message}</span>
      </p>
    </div>
  );
}
