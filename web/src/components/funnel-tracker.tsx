"use client";

import { useEffect } from "react";
import { useConnection } from "wagmi";
import { useMe, useSelfAccount } from "@/lib/hooks";
import { captureRef, reportClientError, track } from "@/lib/track";
import { useApp } from "./app-context";

/**
 * Records the funnel once per browser + wallet: visit → wallet_connected → right_chain → has_agent_id. Later steps
 * (profile_activated, first_tx_sent, shared_link, claim_*) are tracked where they happen. Also forwards uncaught
 * client errors to /api/client-errors. Renders nothing.
 */
export function FunnelTracker() {
  const { cfg } = useApp();
  const { address } = useConnection();
  const me = useMe();
  const self = useSelfAccount();

  useEffect(() => {
    captureRef(window.location.search);
    track("visit", { chainId: cfg.chainId });
    const onError = (e: ErrorEvent) => reportClientError(e.message || "error", e.filename ? `${e.filename}:${e.lineno}` : undefined);
    const onRejection = (e: PromiseRejectionEvent) => {
      const r = e.reason as { message?: string } | undefined;
      // Wallet "user rejected" noise is expected, not an error.
      if (r?.message && !/reject|denied|cancel/i.test(r.message)) reportClientError(r.message, "unhandledrejection");
    };
    // Any share action (X, WhatsApp, copy pay link, receipt link) counts as shared_link.
    const onClick = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest?.('a[href^="https://x.com/intent"], a[href^="https://wa.me/"], [data-share]');
      if (el) track("shared_link", { chainId: cfg.chainId });
    };
    document.addEventListener("click", onClick, { capture: true });
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      document.removeEventListener("click", onClick, { capture: true });
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, [cfg.chainId]);

  useEffect(() => {
    if (address) track("wallet_connected", { address, chainId: cfg.chainId });
  }, [address, cfg.chainId]);
  useEffect(() => {
    if (address && me.isConnected && !me.wrongChain) track("right_chain", { address, chainId: cfg.chainId });
  }, [address, me.isConnected, me.wrongChain, cfg.chainId]);
  useEffect(() => {
    if (address && self.data?.holder) track("has_agent_id", { address, chainId: cfg.chainId });
    if (address && self.data?.profile.active) track("profile_activated", { address, chainId: cfg.chainId });
  }, [address, self.data?.holder, self.data?.profile.active, cfg.chainId]);
  return null;
}
