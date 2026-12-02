"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { Address, Hex } from "viem";
import { useConnection } from "wagmi";
import { useApp } from "@/components/app-context";
import { agentPayHubAbi } from "./abi";
import { sameAddress } from "./format";

// Build-time flag, declared in this module so the minifier drops local-only code (and its strings) from mainnet.
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

/** One on-chain beat of the hub, shown on the Live Pulse bar. Other people's beats carry no identity. */
export type PulseKind = "payment" | "escrow" | "release" | "refund" | "cancel" | "split" | "share" | "profile";

export type PulseEvent = {
  key: string;
  kind: PulseKind;
  /** Block time, unix seconds. */
  at: number;
  txHash: Hex;
  /** Wallets that took part; used only to mark the connected wallet's own beats. */
  parties: Address[];
};

const KIND: Record<string, PulseKind | undefined> = {
  PaymentSent: "payment",
  EscrowCreated: "escrow",
  EscrowReleased: "release",
  EscrowRefunded: "refund",
  EscrowCancelled: "cancel",
  SplitCreated: "split",
  SplitSharePaid: "share",
  ProfileActivated: "profile",
};

export const PULSE_LABEL: Record<PulseKind, string> = {
  payment: "Instant payment",
  escrow: "Escrow locked",
  release: "Escrow released",
  refund: "Escrow refunded",
  cancel: "Escrow cancelled",
  split: "Split bill opened",
  share: "Split share paid",
  profile: "Profile activated",
};

/** Receipts exist for these (the /receipt page verifies the transaction on-chain). */
export const RECEIPT_KINDS: ReadonlySet<PulseKind> = new Set(["payment", "escrow", "release", "share"]);

const MAX_EVENTS = 24;

type RawLog = {
  eventName?: string;
  args?: Record<string, unknown>;
  blockNumber: bigint | null;
  logIndex: number | null;
  transactionHash: Hex | null;
};

const addr = (v: unknown): Address | null => (typeof v === "string" && v.startsWith("0x") ? (v as Address) : null);

/**
 * The hub's most recent beats with their block times, read straight from the chain in the browser. Local Anvil scans
 * from the deploy block; mainnet tries a recent window and narrows it for range-limited public RPCs.
 */
export function usePulseActivity() {
  const { cfg, publicClient } = useApp();
  const { address } = useConnection();
  const query = useQuery({
    queryKey: ["hub", "activity", cfg.chainId, cfg.hub],
    enabled: !!cfg.hub,
    refetchInterval: 20_000,
    staleTime: 10_000,
    retry: 0,
    queryFn: async (): Promise<PulseEvent[]> => {
      const hub = cfg.hub as Address;
      const latest = await publicClient.getBlockNumber();
      const deploy = /^\d+$/.test(cfg.deployBlock) ? BigInt(cfg.deployBlock) : 0n;
      const back = (n: bigint) => (latest > n ? latest - n : 0n);
      const windows = (!IS_MAINNET_BUILD && cfg.mode === "local") ? [deploy] : [back(28_000n), back(4_000n), back(800n)];
      let logs: RawLog[] | null = null;
      for (const from of windows) {
        try {
          logs = (await publicClient.getContractEvents({
            address: hub,
            abi: agentPayHubAbi,
            fromBlock: from < deploy ? deploy : from,
            toBlock: latest,
          })) as unknown as RawLog[];
          break;
        } catch {
          /* range too wide for this RPC: try a narrower window */
        }
      }
      if (!logs) return [];

      // Escrow ids → parties, so a release / refund / cancel can be matched to the wallet that locked it.
      const escrowParties = new Map<string, Address[]>();
      for (const l of logs) {
        if (l.eventName === "EscrowCreated") {
          const id = String(l.args?.id ?? "");
          escrowParties.set(id, [addr(l.args?.payer), addr(l.args?.payee)].filter((a): a is Address => !!a));
        }
      }

      const relevant = logs
        .filter((l) => KIND[l.eventName ?? ""] && l.blockNumber !== null && l.transactionHash)
        .sort((a, b) => Number((b.blockNumber ?? 0n) - (a.blockNumber ?? 0n)) || (b.logIndex ?? 0) - (a.logIndex ?? 0))
        .slice(0, MAX_EVENTS);
      const blocks = [...new Set(relevant.map((l) => l.blockNumber as bigint))];
      const times = new Map<bigint, number>();
      await Promise.all(
        blocks.map(async (n) => {
          try {
            times.set(n, Number((await publicClient.getBlock({ blockNumber: n })).timestamp));
          } catch {
            /* skip beats whose block can't be read */
          }
        }),
      );

      return relevant
        .filter((l) => times.has(l.blockNumber as bigint))
        .map((l) => {
          const kind = KIND[l.eventName ?? ""] as PulseKind;
          const a = l.args ?? {};
          const id = String(a.id ?? "");
          const parties =
            kind === "payment"
              ? [addr(a.payer), addr(a.recipient)]
              : kind === "escrow"
                ? [addr(a.payer), addr(a.payee)]
                : kind === "release" || kind === "refund" || kind === "cancel"
                  ? [...(escrowParties.get(id) ?? []), addr(a.payee)]
                  : kind === "split"
                    ? [addr(a.creator), addr(a.recipient)]
                    : kind === "share"
                      ? [addr(a.payer)]
                      : [addr(a.user)];
          return {
            key: `${l.transactionHash}:${l.logIndex ?? 0}`,
            kind,
            at: times.get(l.blockNumber as bigint) as number,
            txHash: l.transactionHash as Hex,
            parties: parties.filter((p): p is Address => !!p),
          };
        });
    },
  });

  const events = useMemo(
    () => (query.data ?? []).map((e) => ({ ...e, mine: !!address && e.parties.some((p) => sameAddress(p, address)) })),
    [query.data, address],
  );
  return { ...query, events };
}

/** "just now", "4 min ago", "3 h ago", "2 d ago". */
export function agoText(atSec: number, nowSec: number): string {
  const s = Math.max(0, nowSec - atSec);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}
