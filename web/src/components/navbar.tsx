"use client";

import { FlaskConical, Globe, HeartHandshake, LayoutGrid, ShieldCheck, ShoppingBag, Terminal, UserRound, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useApp } from "./app-context";
import { LogoMark } from "./logo";
import { useUi } from "./providers";
import { RoleSwitcher } from "./role-switcher";
import { Pill, cx } from "./ui";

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

type NavLink = { href: string; label: string; icon: LucideIcon; match: string[] };

const LINKS: NavLink[] = [
  { href: "/", label: "Dashboard", icon: LayoutGrid, match: ["/"] },
  { href: "/checkout", label: "Demo Shop", icon: ShoppingBag, match: ["/checkout", "/order"] },
  { href: "/sponsor", label: "Sponsor", icon: HeartHandshake, match: ["/sponsor"] },
  { href: "/profile", label: "Profile", icon: UserRound, match: ["/profile"] },
];

function isActive(pathname: string, match: string[]): boolean {
  return match.some((m) => (m === "/" ? pathname === "/" : pathname === m || pathname.startsWith(`${m}/`)));
}

function RailTip({ children }: { children: string }) {
  return (
    <span
      className="pointer-events-none absolute left-full top-1/2 ml-3 -translate-x-1 -translate-y-1/2 whitespace-nowrap rounded-full border border-white/10 bg-ink-900 px-3 py-1.5 text-xs font-medium text-mist-50 opacity-0 shadow-xl transition duration-200 group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100"
      aria-hidden
    >
      {children}
    </span>
  );
}

/** Desktop navigation: a slim rail of round icon buttons (the active one is solid gold). */
export function SideRail() {
  const { openGuide } = useUi();
  const pathname = usePathname();
  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-[88px] flex-col items-center py-5 lg:flex">
      <Link href="/" aria-label="Anchorium Pulse dashboard" className="group relative rounded-full transition hover:scale-105">
        <LogoMark className="size-12 drop-shadow-[0_10px_24px_rgba(226,176,68,0.35)]" />
      </Link>
      <nav aria-label="Main" className="mt-8 flex flex-col items-center gap-2.5 rounded-full border border-white/[0.07] bg-ink-950/80 p-2 backdrop-blur-xl">
        {LINKS.map(({ href, label, icon: Icon, match }) => {
          const active = isActive(pathname, match);
          return (
            <Link
              key={href}
              href={href}
              aria-label={label}
              aria-current={active ? "page" : undefined}
              className={cx(
                "group relative grid size-12 place-items-center rounded-full transition duration-300",
                active
                  ? "bg-gold text-ink-950 shadow-[0_10px_26px_-10px_rgba(226,176,68,0.9)]"
                  : "text-mist-300 hover:bg-white/[0.06] hover:text-pulse-200",
              )}
            >
              <Icon className="size-5" aria-hidden />
              <RailTip>{label}</RailTip>
            </Link>
          );
        })}
      </nav>
      <div className="mt-auto flex flex-col items-center gap-3">
        <button
          type="button"
          onClick={openGuide}
          aria-label="AI Agent CLI & Dev Mode Guide"
          className="group relative grid size-12 place-items-center rounded-full border border-white/[0.08] bg-ink-950/80 text-mist-200 transition hover:border-pulse-400/40 hover:text-pulse-200"
        >
          <Terminal className="size-5" aria-hidden />
          <RailTip>AI Agent CLI &amp; Dev Mode Guide</RailTip>
        </button>
        <span className="grid size-12 place-items-center" title="No fees · No yield · No custody">
          <ShieldCheck className="size-5 text-mist-500" aria-hidden />
        </span>
      </div>
    </aside>
  );
}

/** Phone navigation: a floating pill tab bar, so no destination hides behind a sideways scroll. */
export function MobileTabBar() {
  const { openGuide } = useUi();
  const pathname = usePathname();
  const item =
    "flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 whitespace-nowrap rounded-full py-1.5 text-[10.5px] font-semibold transition";
  return (
    <nav
      aria-label="Main mobile"
      className="fixed inset-x-3 bottom-[calc(0.75rem_+_env(safe-area-inset-bottom))] z-40 rounded-full border border-white/[0.09] bg-ink-950/90 p-1.5 shadow-[0_20px_50px_-20px_rgba(0,0,0,1)] backdrop-blur-xl lg:hidden"
    >
      <div className="mx-auto flex max-w-md gap-1">
        {LINKS.map(({ href, label, icon: Icon, match }) => {
          const active = isActive(pathname, match);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cx(item, active ? "bg-gold text-ink-950" : "text-mist-400 hover:text-mist-100")}
            >
              <Icon className="size-[18px]" aria-hidden />
              {label}
            </Link>
          );
        })}
        <button type="button" onClick={openGuide} className={cx(item, "text-mist-400 hover:text-mist-100")}>
          <Terminal className="size-[18px]" aria-hidden />
          CLI
        </button>
      </div>
    </nav>
  );
}

/** Network, the local demo role switcher and the agent guide, under the top bar. */
export function MetaChips() {
  const { openGuide } = useUi();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <NetworkBadge />
      <RoleSwitcher />
      <button
        type="button"
        onClick={openGuide}
        className="hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-mist-100 transition hover:border-pulse-400/40 hover:bg-white/[0.08] md:inline-flex"
      >
        <Terminal className="size-3.5 text-pulse-300" aria-hidden /> AI Agent CLI &amp; Dev Mode Guide
      </button>
      <span className="ml-auto hidden shrink-0 items-center gap-1.5 text-xs text-mist-500 lg:inline-flex">
        <ShieldCheck className="size-3.5 text-pulse-400/70" aria-hidden /> No fees · No yield · No custody
      </span>
    </div>
  );
}
