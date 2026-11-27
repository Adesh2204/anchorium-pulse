import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { HealthBanner } from "@/components/health-banner";
import { Navbar } from "@/components/navbar";
import { Providers } from "@/components/providers";
import { getBaseUrl } from "@/lib/base-url.server";
import { getAppConfig } from "@/lib/config.server";
import "./globals.css";

// Config (chain mode, addresses) is read from the server environment on every request, so flipping
// NEXT_PUBLIC_CHAIN_MODE only needs a restart, not a rebuild.
export const dynamic = "force-dynamic";

const inter = localFont({
  src: [
    { path: "./fonts/Inter-Regular.woff2", weight: "400", style: "normal" },
    { path: "./fonts/Inter-Medium.woff2", weight: "500", style: "normal" },
    { path: "./fonts/Inter-SemiBold.woff2", weight: "600", style: "normal" },
    { path: "./fonts/Inter-Bold.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-inter",
  display: "swap",
});

export async function generateMetadata(): Promise<Metadata> {
  const base = await getBaseUrl();
  return {
    metadataBase: new URL(base),
    title: { default: "Anchorium Pulse: pay any verified Agent ID in ₹, $ or €", template: "%s · Anchorium Pulse" },
    description:
      "Instant payments, smart escrow and split bills on BSC, gated to verified Agent ID holders. Fiat-labelled, settled on-chain, no fees.",
    applicationName: "Anchorium Pulse",
    openGraph: { siteName: "Anchorium Pulse", type: "website" },
    twitter: { card: "summary_large_image" },
  };
}

export const viewport: Viewport = {
  themeColor: "#05080f",
  width: "device-width",
  initialScale: 1,
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const config = getAppConfig();
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-dvh font-sans text-mist-50">
        <Providers config={config}>
          <Navbar />
          <HealthBanner />
          <main className="mx-auto w-full max-w-5xl px-4 pb-20 pt-6">{children}</main>
          <footer className="mx-auto max-w-5xl px-4 pb-[calc(6rem_+_env(safe-area-inset-bottom))] md:pb-10 text-xs leading-relaxed text-mist-500">
            <p>
              Anchorium Pulse · Payments are final once confirmed on-chain. No fees, no yield, no custody of your keys. Fiat amounts are receipt
              labels; you pay in Native or USDT.
            </p>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
