"use client";

import { useQuery } from "@tanstack/react-query";
import { StartGuide } from "@/components/start-guide";
import { useApp } from "@/components/app-context";
import type { GasAction, GasCost } from "@/lib/pricing.server";

/** /start with live network fees (null until /api/gas answers, or when a price had to fall back). */
export function StartPage() {
  const { cfg } = useApp();
  const gas = useQuery({
    queryKey: ["gas"],
    staleTime: 30_000,
    queryFn: async () => {
      const res = await fetch("/api/gas");
      const body = (await res.json()) as { estimates: Record<GasAction, GasCost> | null };
      return body.estimates;
    },
  });
  return <StartGuide appUrl={cfg.siteUrl ?? (typeof window !== "undefined" ? window.location.origin : "")} gas={gas.data ?? null} />;
}
