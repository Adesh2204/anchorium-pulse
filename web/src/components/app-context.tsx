"use client";

import { createContext, useContext } from "react";
import type { PublicClient } from "viem";
import type { AppConfig } from "@/lib/config-types";

export type AppContextValue = { cfg: AppConfig; publicClient: PublicClient };

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp must be used inside <Providers>");
  return value;
}
