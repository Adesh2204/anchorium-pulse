"use client";

import { ChevronDown, HeartHandshake, Store, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useConnect, useConnectors, useDisconnect } from "wagmi";
import { merchantKey } from "@/lib/catalog";
import type { TestAccount } from "@/lib/config-types";
import { describeTxError } from "@/lib/errors";
import { sameAddress } from "@/lib/format";
import { useMe } from "@/lib/hooks";
import { useApp } from "./app-context";
import { useToast } from "./toast";
import { Sheet, cx } from "./ui";

// Build-time flag, declared in this module so the minifier folds it and drops the dead branch (and its strings).
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

type Role = { id: string; label: string; sub: string; href: string; account: TestAccount | null; icon: typeof UserRound };

/**
 * Local Anvil only: one tap to play each part of the Guest Checkout demo. Sponsor and merchant are Anvil's unlocked
 * test accounts (Anvil signs, so no key is ever handled); the guest simply has no wallet connected.
 */
export function RoleSwitcher() {
  // Dev-only: local Anvil roles. A mainnet build drops the whole switcher (and its strings) at compile time.
  if (IS_MAINNET_BUILD) return null;
  const { cfg } = useApp();
  const me = useMe();
  const router = useRouter();
  const toast = useToast();
  const connectors = useConnectors();
  const { mutateAsync: connect } = useConnect();
  const { mutateAsync: disconnect } = useDisconnect();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<Role["id"] | null>(null);
  if ((IS_MAINNET_BUILD || cfg.mode !== "local")) return null;

  const find = (handle: string | null) => (handle ? (cfg.testAccounts.find((a) => a.handle === handle) ?? null) : null);
  const sponsor = find(cfg.demoSponsor);
  // Every configured shop merchant that has a local test account (chai, cloudnode and globalpass in the local demo).
  const merchants = [...new Set(cfg.merchants.map(merchantKey))]
    .map((key) => find(key))
    .filter((a): a is TestAccount => !!a && (!sponsor || !sameAddress(a.address, sponsor.address)));
  const roles: Role[] = [
    { id: "guest", label: "Guest buyer", sub: "No wallet · shops in the Demo Shop", href: "/checkout", account: null, icon: UserRound },
    ...(sponsor
      ? [{ id: "sponsor", label: `Sponsor ${sponsor.handle}.ai`, sub: `Anvil #${sponsor.index} · locks escrow for guests`, href: "/sponsor", account: sponsor, icon: HeartHandshake }]
      : []),
    ...merchants.map((m) => ({
      id: `merchant:${m.handle}`,
      label: `Merchant ${m.handle}.ai`,
      sub: `Anvil #${m.index} · receives crypto and trust`,
      href: "/sponsor",
      account: m,
      icon: Store,
    })),
  ];
  const current: Role | undefined = !me.isConnected
    ? roles[0]
    : roles.find((r) => r.account && sameAddress(r.account.address, me.address));

  async function choose(role: Role) {
    setBusy(role.id);
    try {
      const already = role.account ? me.isConnected && sameAddress(me.address, role.account.address) : !me.isConnected;
      if (!already) {
        if (me.isConnected) await disconnect();
        if (role.account) {
          const connector = connectors.find((c) => c.id === `anvil-${role.account?.index}`);
          if (!connector) throw new Error(`Anvil #${role.account.index} isn't in deployments/31337.json. Re-run local-dev.sh.`);
          await connect({ connector, chainId: cfg.chainId });
        }
      }
      setOpen(false);
      router.push(role.href);
    } catch (error) {
      toast({ kind: "error", title: "Couldn't switch role", body: describeTxError(error) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Switch Local Anvil Role (now: ${current?.label ?? "custom wallet"})`}
        className="-mx-2 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1 text-[13px] text-mist-300 transition-colors hover:bg-white/[0.05] hover:text-mist-50"
      >
        <UserRound className="size-4 text-mist-400" aria-hidden />
        Switch Local Anvil Role
        {/* The current role fits from 420px up; on narrower phones the sheet marks it "Current". */}
        <span className="hidden min-[420px]:inline" aria-hidden>
          · <span className="font-medium text-mist-50">{current?.label ?? "Custom wallet"}</span>
        </span>
        <ChevronDown className="size-4 text-mist-500" aria-hidden />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Switch Local Anvil Role" description="Play each side of the Guest Checkout demo on local Anvil (₹0).">
        <ul className="space-y-2">
          {roles.map((r) => {
            const Icon = r.icon;
            const active = current?.id === r.id;
            return (
              <li key={r.id}>
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => void choose(r)}
                  className={cx(
                    "flex w-full items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors disabled:opacity-60",
                    active ? "border-pulse-400/50 bg-pulse-400/[0.05]" : "border-white/[0.08] hover:border-white/20 hover:bg-white/[0.03]",
                  )}
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-white/[0.05]">
                    <Icon className={cx("size-[18px]", active ? "text-pulse-300" : "text-mist-300")} aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-mist-50">{r.label}</span>
                    <span className="block truncate text-[13px] text-mist-400">{busy === r.id ? "Switching…" : r.sub}</span>
                  </span>
                  {active ? <span className="text-xs font-medium text-pulse-300">Current</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
        <p className="mt-4 text-[13px] leading-relaxed text-mist-400">
          Tip: open the guest&apos;s order in one tab and the Sponsor Desk in another to watch it update live.
        </p>
      </Sheet>
    </>
  );
}
