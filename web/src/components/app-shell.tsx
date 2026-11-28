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

/**
 * Page frame: icon rail (desktop) or floating tab bar (phone), a sticky top bar with the Live Pulse timeline,
 * activity bell and wallet, then the page. The dashboard gets the full-width canvas; other pages keep a reading width.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const wide = pathname === "/";
  const frame = cx("mx-auto w-full px-4 sm:px-6 lg:px-8", wide ? "max-w-[1480px]" : "max-w-5xl");
  return (
    <div className="relative min-h-dvh overflow-x-clip">
      <SideRail />
      <div className="lg:pl-[88px]">
        <header className="sticky top-0 z-30 bg-gradient-to-b from-ink-950 via-ink-950/85 to-transparent pb-3 pt-3 lg:pt-5">
          <div className={cx(frame, "flex items-center gap-2 sm:gap-3")}>
            <Link href="/" aria-label="Anchorium Pulse dashboard" className="shrink-0 rounded-full lg:hidden">
              <LogoMark className="size-10 sm:size-11" />
            </Link>
            <PulseBar className="min-w-0 flex-1" />
            <PulseBell />
            <WalletButton />
          </div>
        </header>
        <div className={cx(frame, "pb-1 pt-1")}>
          <MetaChips />
        </div>
        <HealthBanner />
        <main className={cx(frame, "pb-32 pt-5 lg:pb-14")}>{children}</main>
        <footer className={cx(frame, "pb-[calc(7rem_+_env(safe-area-inset-bottom))] lg:pb-10")}>
          <div className="flex items-start gap-3 border-t border-white/[0.06] pt-6 text-xs leading-relaxed text-mist-500">
            <LogoMark className="mt-0.5 size-5 shrink-0 opacity-80" />
            <p>
              Anchorium Pulse · Payments are final once confirmed on-chain. No fees, no yield, no custody of your keys. Fiat amounts are receipt
              labels; you pay in Native or USDT.
            </p>
          </div>
        </footer>
      </div>
      <MobileTabBar />
    </div>
  );
}
