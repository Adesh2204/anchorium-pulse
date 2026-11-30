"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { createPublicClient, fallback, http, type PublicClient } from "viem";
import { WagmiProvider } from "wagmi";
import { chainFromConfig } from "@/lib/chains";
import type { AppConfig } from "@/lib/config-types";
import { makeWagmiConfig } from "@/lib/wagmi";
import { AppContext } from "./app-context";
import { AuthGateProvider } from "./auth-gate-modal";
import { ConnectSheet } from "./connect-sheet";
import { DevModeDrawer } from "./dev-mode-drawer";
import { FeedbackPrompt } from "./feedback-prompt";
import { FunnelTracker } from "./funnel-tracker";
import { PrefsProvider } from "./prefs";
import { ToastProvider } from "./toast";

type UiState = { openConnect: () => void; openGuide: () => void };
const UiContext = createContext<UiState | null>(null);

export function useUi(): UiState {
  const value = useContext(UiContext);
  if (!value) throw new Error("useUi must be used inside <Providers>");
  return value;
}

export function Providers({ config, children }: { config: AppConfig; children: ReactNode }) {
  const [wagmiConfig] = useState(() => makeWagmiConfig(config));
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, refetchOnWindowFocus: false, retry: 1 } } }),
  );
  const [publicClient] = useState(
    () =>
      createPublicClient({
        chain: chainFromConfig(config),
        // Primary RPC, then public fallbacks: a timeout on one endpoint retries on the next.
        transport: fallback(config.rpcUrls.map((url) => http(url, { batch: { batchSize: 50 }, timeout: 10_000 }))),
      }) as PublicClient,
  );
  const [connectOpen, setConnectOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const ui = useMemo<UiState>(() => ({ openConnect: () => setConnectOpen(true), openGuide: () => setGuideOpen(true) }), []);
  const app = useMemo(() => ({ cfg: config, publicClient }), [config, publicClient]);

  return (
    <AppContext.Provider value={app}>
      <WagmiProvider config={wagmiConfig}>
        <QueryClientProvider client={queryClient}>
          <PrefsProvider>
            <ToastProvider>
              <AuthGateProvider>
                <UiContext.Provider value={ui}>
                  {children}
                  <ConnectSheet open={connectOpen} onClose={() => setConnectOpen(false)} />
                  <DevModeDrawer open={guideOpen} onClose={() => setGuideOpen(false)} />
                  <FunnelTracker />
                  <FeedbackPrompt />
                </UiContext.Provider>
              </AuthGateProvider>
            </ToastProvider>
          </PrefsProvider>
        </QueryClientProvider>
      </WagmiProvider>
    </AppContext.Provider>
  );
}
