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
        : "NEXT_PUBLIC_HUB_ADDRESS is not set for mainnet mode.";
  } else if (health.data && !health.data.reachable) {
    message = cfg.mode === "local" ? "Local chain offline. Start it with `anvil` (http://127.0.0.1:8545)." : "Can't reach the BSC RPC right now.";
  } else if (health.data && !health.data.hubDeployed) {
    message =
      cfg.mode === "local"
        ? "Anvil is running but the hub isn't deployed on it. Run ./contracts/script/local-dev.sh"
        : "No contract found at NEXT_PUBLIC_HUB_ADDRESS on BSC mainnet.";
  }
  if (!message) return null;
  return (
    <div role="status" className="border-b border-amber-300/20 bg-amber-300/10">
      <p className="mx-auto flex max-w-5xl items-start gap-2 px-4 py-2.5 text-sm text-amber-100">
        <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>{message}</span>
      </p>
    </div>
  );
}
