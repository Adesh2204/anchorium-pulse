"use client";

import { Clock, TriangleExclamationPoint } from "lucide-react";
import { useChainHealth } from "@/lib/hooks";
import { useApp } from "./app-context";

/** Tells the user exactly what to run when the local chain or the hub isn't there. */
export function HealthBanner() {
  const { cfg } = useApp();
  const health = useChainHealth();
  let message: string | null = null;
  if (!cfg.hub) {
    message =
      !(process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet") && cfg.mode === "local"
        ? "No local deployment found. Start `anvil`, then run ./contracts/script/local-dev.sh"
        : "Live now: payment links paid by card (Stripe) or wallet, and direct BNB or USDT payments to any wallet. Escrow, split bills and Guest Checkout open when the AgentPayHub contract goes live.";
  } else if (health.data && !health.data.reachable) {
    message = !(process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet") && cfg.mode === "local" ? `Local chain offline. Start it with \`anvil\` (${cfg.rpcUrl}).` : "Can't reach the network right now. We're retrying on a backup connection.";
  } else if (health.data && !health.data.hubDeployed) {
    message =
      !(process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet") && cfg.mode === "local"
        ? "Anvil is running but the hub isn't deployed on it. Run ./contracts/script/local-dev.sh"
        : `Payments are paused: the payment contract isn't reachable on ${cfg.chainName} right now. Please try again later.`;
  }
  if (!message) return null;
  // Before launch (no contract yet, on a deployed build) the note is calm gold; real problems stay amber.
  const calm = !cfg.hub && ((process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet") || cfg.mode !== "local");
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
