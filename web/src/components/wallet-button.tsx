"use client";

import { LogOut, RefreshCw, TriangleExclamationPoint, UserRound } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useDisconnect, useSwitchChain } from "wagmi";
import { describeTxError } from "@/lib/errors";
import { shortAddress } from "@/lib/format";
import { useMe, useSelfAccount } from "@/lib/hooks";
import { useApp } from "./app-context";
import { useUi } from "./providers";
import { useToast } from "./toast";
import { Button, CopyButton, Pill, Sheet } from "./ui";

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
      <Button size="sm" onClick={openConnect} loading={me.status === "connecting" || me.status === "reconnecting"}>
        Connect Wallet
      </Button>
    );
  }
  const label = self.data?.handle ? `${self.data.handle}.ai` : shortAddress(me.address);
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)} className="max-w-[11rem]">
        {me.wrongChain ? (
          <TriangleExclamationPoint className="size-4 text-amber-300" aria-hidden />
        ) : (
          <span className="size-2 shrink-0 rounded-full bg-pulse-400" aria-hidden />
        )}
        <span className="truncate">{label}</span>
      </Button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Your wallet" description={me.connector?.name}>
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-ink-950/60 p-4">
            <div className="min-w-0">
              <p className="truncate text-base font-semibold text-mist-50">{label}</p>
              <p className="truncate font-mono text-xs text-mist-400">{me.address}</p>
            </div>
            <CopyButton text={me.address} label="Copy address" iconOnly />
          </div>
          <div className="flex flex-wrap gap-2">
            {self.data?.holder ? <Pill tone="pulse">✓ Agent ID holder</Pill> : self.data ? <Pill tone="rose">No Agent ID</Pill> : null}
            {self.data ? (
              self.data.profile.active ? <Pill tone="pulse">Profile active</Pill> : <Pill>Profile not activated</Pill>
            ) : null}
            {me.wrongChain ? <Pill tone="amber">Wrong network</Pill> : <Pill tone="sky">{cfg.chainName}</Pill>}
          </div>
          {me.wrongChain ? <SwitchChainButton className="w-full" /> : null}
          <div className="grid grid-cols-2 gap-2">
            <Link
              href="/profile"
              onClick={() => setOpen(false)}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-white/10 bg-white/[0.04] text-sm font-semibold text-mist-50 hover:bg-white/[0.08]"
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
