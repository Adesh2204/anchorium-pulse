"use client";

import { LogOut, RefreshCw, TriangleExclamationPoint, UserRound, Wallet } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useDisconnect, useSwitchChain } from "wagmi";
import { describeTxError } from "@/lib/errors";
import { shortAddress } from "@/lib/format";
import { useMe, useSelfAccount } from "@/lib/hooks";
import { useApp } from "./app-context";
import { useUi } from "./providers";
import { useToast } from "./toast";
import { Button, CopyButton, Pill, Sheet, cx } from "./ui";

/** Switch-network button shown wherever a wallet is on the wrong chain. */
export function SwitchChainButton({ className, size = "md" }: { className?: string; size?: "sm" | "md" | "lg" }) {
  const { cfg } = useApp();
  const { mutateAsync, isPending } = useSwitchChain();
  const toast = useToast();
  return (
    <Button
      size={size}
      className={className}
      loading={isPending}
      onClick={async () => {
        try {
          await mutateAsync({ chainId: cfg.chainId });
        } catch (error) {
          toast({ kind: "error", title: "Couldn't switch network", body: describeTxError(error) });
        }
      }}
    >
      <RefreshCw className="size-4" aria-hidden /> Switch to {cfg.chainName}
    </Button>
  );
}

export function WalletButton() {
  const { openConnect } = useUi();
  const { cfg } = useApp();
  const me = useMe();
  const self = useSelfAccount();
  const { mutate: disconnect } = useDisconnect();
  const [open, setOpen] = useState(false);

  if (!me.isConnected || !me.address) {
    return (
      <Button
        onClick={openConnect}
        loading={me.status === "connecting" || me.status === "reconnecting"}
        className="h-11 shrink-0 px-3.5 sm:h-12 sm:px-5"
      >
        {me.status === "connecting" || me.status === "reconnecting" ? null : <Wallet className="size-[18px]" aria-hidden />}
        <span className="sr-only sm:not-sr-only">Connect Wallet</span>
      </Button>
    );
  }
  const label = self.data?.handle ? `${self.data.handle}.ai` : shortAddress(me.address);
  const initial = (self.data?.handle ?? me.address.slice(2, 3)).slice(0, 1).toUpperCase();
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Wallet: ${label}${me.wrongChain ? " (wrong network)" : ""}`}
        className="flex h-11 shrink-0 items-center gap-2 rounded-full border border-white/[0.08] bg-ink-950/85 p-1 backdrop-blur-xl transition hover:border-pulse-400/40 sm:h-12 sm:pr-4"
      >
        <span className="relative grid size-9 place-items-center rounded-full bg-gold text-sm font-bold text-ink-950 sm:size-10">
          {initial}
          <span
            className={cx("absolute -bottom-0.5 -right-0.5 size-3 rounded-full ring-2 ring-ink-950", me.wrongChain ? "bg-ember-400" : "bg-pulse-300")}
            aria-hidden
          />
        </span>
        <span className="hidden max-w-[9rem] truncate text-sm font-semibold text-mist-50 sm:block">{label}</span>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Your wallet" description={me.connector?.name}>
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-ink-950/60 p-4">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid size-11 shrink-0 place-items-center rounded-full bg-gold text-base font-bold text-ink-950">{initial}</span>
              <div className="min-w-0">
                <p className="truncate text-base font-semibold text-mist-50">{label}</p>
                <p className="truncate font-mono text-xs text-mist-400">{me.address}</p>
              </div>
            </div>
            <CopyButton text={me.address} label="Copy address" iconOnly />
          </div>
          <div className="flex flex-wrap gap-2">
            {self.data?.holder ? <Pill tone="pulse">✓ Agent ID holder</Pill> : self.data ? <Pill tone="rose">No Agent ID</Pill> : null}
            {self.data ? (
              self.data.profile.active ? <Pill tone="pulse">Profile active</Pill> : <Pill>Profile not activated</Pill>
            ) : null}
            {me.wrongChain ? (
              <Pill tone="amber">
                <TriangleExclamationPoint className="size-3.5" aria-hidden /> Wrong network
              </Pill>
            ) : (
              <Pill tone="sky">{cfg.chainName}</Pill>
            )}
          </div>
          {me.wrongChain ? <SwitchChainButton className="w-full" /> : null}
          <div className="grid grid-cols-2 gap-2">
            <Link
              href="/profile"
              onClick={() => setOpen(false)}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-white/10 bg-white/[0.04] text-sm font-semibold text-mist-50 transition hover:border-pulse-400/35 hover:bg-white/[0.08]"
            >
              <UserRound className="size-4" aria-hidden /> Profile
            </Link>
            <Button
              variant="danger"
              onClick={() => {
                disconnect();
                setOpen(false);
              }}
            >
              <LogOut className="size-4" aria-hidden /> Disconnect
            </Button>
          </div>
        </div>
      </Sheet>
    </>
  );
}
