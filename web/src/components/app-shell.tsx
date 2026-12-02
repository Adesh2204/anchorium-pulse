"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { HealthBanner } from "./health-banner";
import { LogoMark } from "./logo";
import { MetaChips, MobileTabBar, SideRail } from "./navbar";
import { PulseBar } from "./pulse-bar";
import { PulseBell } from "./pulse-bell";
import { cx } from "./ui";
import { WalletButton } from "./wallet-button";

// Build-time flag, declared in this module so the minifier folds it and drops the dead branch (and its strings).
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

/**
 * Page frame: icon rail (desktop) or docked tab bar (phone), a sticky top bar with the Live Pulse timeline,
 * activity bell and wallet, then the page. The dashboard gets the full-width canvas; other pages keep a reading width.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // The marketing landing page and the sign-in page draw their own full-bleed frame.
  if (pathname === "/" || pathname === "/login" || pathname === "/privacy" || pathname === "/terms") return <>{children}</>;
  // The dashboard gets the wide canvas (main column + right-hand composer column from 1280px).
  const wide = pathname === "/dashboard";
  const frame = cx("mx-auto w-full px-4 sm:px-6 lg:px-8", wide ? "max-w-[1480px]" : "max-w-5xl");
  return (
    <div className="relative min-h-dvh overflow-x-clip">
      <SideRail />
      <div className="lg:pl-[76px]">
        <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-ink-950/90 py-3 backdrop-blur-md">
          <div className={cx(frame, "flex items-center gap-2 sm:gap-3")}>
            <Link href="/dashboard" aria-label="Anchorium Pulse dashboard" className="shrink-0 rounded-full lg:hidden">
              <LogoMark className="size-9" />
            </Link>
            <PulseBar className="min-w-0 flex-1" />
            <PulseBell />
            <WalletButton />
          </div>
        </header>
        <div className={cx(frame, "pt-3")}>
          <MetaChips />
        </div>
        <HealthBanner />
        <main className={cx(frame, "pb-28 pt-6 lg:pb-14 lg:pt-8")}>{children}</main>
        <footer className={cx(frame, "pb-[calc(5.5rem_+_env(safe-area-inset-bottom))] lg:pb-10")}>
          <div className="flex items-start gap-3 border-t border-white/[0.06] pt-6 text-[13px] leading-relaxed text-mist-500">
            <LogoMark className="mt-0.5 size-4 shrink-0" />
            <p>
              Anchorium Pulse · Payments are final once confirmed on-chain. Zero protocol fee, no yield, no custody of your keys. Fiat amounts are receipt
              labels; you settle in {IS_MAINNET_BUILD ? "BNB or USDT" : "USDT, Native, USDC, BTC, SOL, NEAR or ETH"}.
            </p>
          </div>
        </footer>
      </div>
      <MobileTabBar />
    </div>
  );
}
