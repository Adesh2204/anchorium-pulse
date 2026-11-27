"use client";

import { Activity, FlaskConical, Globe, HeartHandshake, ShoppingBag, Terminal, UserRound, Zap } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useStats } from "@/lib/hooks";
import { useApp } from "./app-context";
import { LogoMark } from "./logo";
import { useUi } from "./providers";
import { RoleSwitcher } from "./role-switcher";
import { Pill, cx } from "./ui";
import { WalletButton } from "./wallet-button";

function StatsPill() {
  const { data, isError, isPending } = useStats();
  return (
    <Pill tone="pulse" className="tabular">
      <span className="relative flex size-2">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-pulse-400 opacity-60" />
        <span className="relative inline-flex size-2 rounded-full bg-pulse-400" />
      </span>
      {isPending ? (
        "Loading live stats…"
      ) : isError || !data ? (
        "Live stats offline"
      ) : (
        <>
          <span>
            <b className="font-semibold text-mist-50">{data.uniqueUsers.toLocaleString("en-US")}</b>{" "}
            <span className="hidden sm:inline">Verified </span>Agent IDs
          </span>
          <span className="text-pulse-400/70">•</span>
          <span>
            <b className="font-semibold text-mist-50">{data.totalActions.toLocaleString("en-US")}</b>{" "}
            <span className="hidden sm:inline">On-chain </span>Actions
          </span>
        </>
      )}
    </Pill>
  );
}

export function NetworkBadge({ className }: { className?: string }) {
  const { cfg } = useApp();
  return (
    <span className={cx("shrink-0", className)}>
      {cfg.mode === "local" ? (
        <Pill tone="amber">
          <FlaskConical className="size-3.5" aria-hidden /> Local Anvil ₹0 Mode
        </Pill>
      ) : (
        <Pill tone="sky">
          <Globe className="size-3.5" aria-hidden /> BSC Mainnet
        </Pill>
      )}
    </span>
  );
}

const LINKS = [
  { href: "/", label: "Pay", icon: Zap, match: ["/"] },
  { href: "/checkout", label: "Demo Shop", icon: ShoppingBag, match: ["/checkout", "/order"] },
  { href: "/sponsor", label: "Sponsor", icon: HeartHandshake, match: ["/sponsor"] },
  { href: "/profile", label: "Profile", icon: UserRound, match: ["/profile"] },
];

function isActive(pathname: string, match: string[]): boolean {
  return match.some((m) => (m === "/" ? pathname === "/" : pathname === m || pathname.startsWith(`${m}/`)));
}

/** Phone navigation: a fixed bottom tab bar, so no destination hides behind a sideways scroll. */
function MobileTabBar() {
  const { openGuide } = useUi();
  const pathname = usePathname();
  const item = "flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 whitespace-nowrap rounded-2xl py-2 text-[11px] font-semibold transition";
  return (
    <nav
      aria-label="Main mobile"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.06] bg-ink-950/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden"
    >
      <div className="mx-auto flex max-w-md gap-0.5 px-2 py-1">
        {LINKS.map(({ href, label, icon: Icon, match }) => {
          const active = isActive(pathname, match);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cx(item, active ? "text-pulse-300" : "text-mist-400 hover:text-mist-100")}
            >
              <Icon className="size-5" aria-hidden />
              {label}
            </Link>
          );
        })}
        <button type="button" onClick={openGuide} className={cx(item, "text-mist-400 hover:text-mist-100")}>
          <Terminal className="size-5" aria-hidden />
          CLI
        </button>
      </div>
    </nav>
  );
}

export function Navbar() {
  const { openGuide } = useUi();
  const pathname = usePathname();
  return (
    <>
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-ink-950/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3">
          <Link href="/" className="flex items-center gap-2.5 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pulse-300/60">
            <LogoMark className="size-8" />
            <span className="text-[15px] font-bold tracking-tight text-mist-50">Anchorium Pulse</span>
          </Link>
          <nav className="ml-4 hidden items-center gap-1 md:flex" aria-label="Main">
            {LINKS.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                aria-current={isActive(pathname, l.match) ? "page" : undefined}
                className={cx(
                  "whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium transition",
                  isActive(pathname, l.match) ? "bg-white/[0.06] text-mist-50" : "text-mist-400 hover:text-mist-50",
                )}
              >
                {l.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <NetworkBadge className="hidden lg:block" />
            <WalletButton />
          </div>
        </div>
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-2 px-4 pb-3">
          <StatsPill />
          <NetworkBadge className="lg:hidden" />
          <RoleSwitcher />
          <button
            type="button"
            onClick={openGuide}
            className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-mist-100 transition hover:border-pulse-400/40 hover:bg-white/[0.08] md:inline-flex"
          >
            <Terminal className="size-3.5 text-pulse-300" aria-hidden /> AI Agent CLI &amp; Dev Mode Guide
          </button>
          <span className="ml-auto hidden shrink-0 items-center gap-1 text-xs text-mist-500 lg:inline-flex">
            <Activity className="size-3.5" aria-hidden /> No fees · No yield
          </span>
        </div>
      </header>
      <MobileTabBar />
    </>
  );
}
