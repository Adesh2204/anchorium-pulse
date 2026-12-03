"use client";

import { useQuery } from "@tanstack/react-query";
import { Clock, Loader2 } from "lucide-react";
import Link from "next/link";
import { getAddress, isAddress, zeroAddress, type Address } from "viem";
import { useApp } from "@/components/app-context";
import { DirectPayForm } from "@/components/direct-pay-form";
import { EscrowView } from "@/components/escrow-view";
import { FiatAssetBar } from "@/components/form-parts";
import { PayTargetView } from "@/components/pay-target-view";
import { RiskNote } from "@/components/risk-note";
import { SplitView } from "@/components/split-view";
import { Card } from "@/components/ui";
import { agentPayHubAbi } from "@/lib/abi";
import { agentIdAbi } from "@/lib/agent-id-abi";
import { usePathSegment } from "@/lib/session-client";

/**
 * Pages with an id in the URL (/pay/<name>, /split/<id>, /escrow/<id>). Each is one prebuilt shell: the id is read from
 * the address bar, and everything else from the chain in the browser.
 */

const NOT_ACTIVATED_MESSAGE = "This Agent ID has not activated an Anchorium Pulse profile.";

function Loading({ label }: { label: string }) {
  return (
    <Card className="mx-auto flex max-w-xl items-center gap-3 text-sm text-mist-300">
      <Loader2 className="size-4 animate-spin text-pulse-300" aria-hidden /> {label}
    </Card>
  );
}

export function Message({ title, body }: { title: string; body: string }) {
  return (
    <Card className="mx-auto max-w-xl text-center">
      <h1 className="text-lg font-semibold text-mist-50">{title}</h1>
      <p className="mt-2 text-sm text-mist-400">{body}</p>
      <Link
        href="/dashboard"
        className="mt-5 inline-flex h-11 items-center justify-center rounded-xl border border-white/[0.12] px-4 text-sm font-medium text-mist-50 transition-colors hover:border-white/20 hover:bg-white/[0.04]"
      >
        Back to Anchorium Pulse
      </Link>
    </Card>
  );
}

export function PaymentsOpeningSoon({ what }: { what: string }) {
  return (
    <Card className="mx-auto max-w-xl text-center">
      <span className="mx-auto grid size-11 place-items-center rounded-2xl bg-pulse-400/[0.12] text-pulse-200">
        <Clock className="size-5" aria-hidden />
      </span>
      <h1 className="mt-3 text-lg font-semibold text-mist-50">Payments open very soon</h1>
      <p className="mt-2 text-sm text-mist-400">{what} will work here as soon as payments open on BNB Smart Chain. You can sign in and set up your profile now.</p>
      <Link
        href="/login?callbackUrl=/dashboard"
        className="mt-5 inline-flex h-11 items-center justify-center rounded-xl bg-pulse-400 px-5 text-sm font-semibold text-ink-950 transition-colors hover:bg-pulse-300"
      >
        Sign in
      </Link>
    </Card>
  );
}

function numericId(raw: string | null): bigint | null {
  return raw && /^\d{1,30}$/.test(raw) ? BigInt(raw) : null;
}

export function SplitShellPage() {
  const { cfg } = useApp();
  const raw = usePathSegment(1);
  if (raw === null) return <Loading label="Loading split…" />;
  const id = numericId(raw);
  if (id === null) return <Message title="Split not found" body="Check the link: split numbers are digits only." />;
  if (!cfg.hub) return <PaymentsOpeningSoon what="This split bill" />;
  return <SplitView id={id} />;
}

export function EscrowShellPage() {
  const { cfg } = useApp();
  const raw = usePathSegment(1);
  if (raw === null) return <Loading label="Loading escrow…" />;
  const id = numericId(raw);
  if (id === null) return <Message title="Escrow not found" body="Check the link: escrow numbers are digits only." />;
  if (!cfg.hub) return <PaymentsOpeningSoon what="This escrow" />;
  return <EscrowView id={id} />;
}

type Resolved =
  | { kind: "ok"; target: { address: Address; handle: string | null; trust: number; paymentsReceived: number; escrowsCompleted: number; activatedAt: number }; upi: { vpa: string; name: string } | null }
  | { kind: "inactive" };

/** /pay/<name.ai | address>: works only for wallets that opted in with activateProfile(). */
export function PayShellPage() {
  const { cfg, publicClient } = useApp();
  const raw = usePathSegment(1);
  const target = raw?.trim().replace(/^@/, "") ?? "";
  const q = useQuery({
    queryKey: ["pay-target", cfg.hub, target],
    enabled: !!cfg.hub && !!target,
    staleTime: 15_000,
    retry: 1,
    queryFn: async (): Promise<Resolved> => {
      const hub = cfg.hub as Address;
      let address: Address;
      if (isAddress(target)) address = getAddress(target);
      else {
        if (!/^[a-z0-9-]{1,63}(\.ai)?$/i.test(target)) return { kind: "inactive" };
        address = await publicClient.readContract({ address: hub, abi: agentPayHubAbi, functionName: "resolveActiveProfile", args: [target] });
        if (address === zeroAddress) return { kind: "inactive" };
      }
      const p = await publicClient.readContract({ address: hub, abi: agentPayHubAbi, functionName: "getProfile", args: [address] });
      if (!p.active) return { kind: "inactive" };
      let handle: string | null = null;
      if (cfg.agentId) {
        try {
          const h = await publicClient.readContract({ address: cfg.agentId, abi: agentIdAbi, functionName: "handleOf", args: [address] });
          handle = h ? h.replace(/\.ai$/, "") : null;
        } catch {
          handle = null;
        }
      }
      // The UPI tab appears only if the owner added a UPI ID. A lookup hiccup just hides it; crypto still works.
      const upi = await fetch(`/api/upi/payee/${encodeURIComponent(address)}`)
        .then((r) => (r.ok ? (r.json() as Promise<{ upi: { vpa: string; name: string } | null }>) : { upi: null }))
        .then((b) => b.upi)
        .catch(() => null);
      return {
        kind: "ok",
        target: { address, handle, trust: p.uniqueTrustedPayers, paymentsReceived: p.paymentsReceived, escrowsCompleted: p.escrowsCompleted, activatedAt: p.activatedAt },
        upi,
      };
    },
  });

  if (raw === null) return <Loading label="Loading…" />;
  if (!target) return <Message title="Pay link not found" body="This link is missing the name to pay." />;
  // A plain wallet address can always be paid directly, wallet to wallet (no profile or contract needed).
  if (isAddress(target) && (!cfg.hub || q.data?.kind === "inactive")) return <DirectPayPage address={getAddress(target)} />;
  if (!cfg.hub) return <PaymentsOpeningSoon what={`${target}'s pay link`} />;
  if (q.isPending) return <Loading label={`Looking up ${target}…`} />;
  if (q.isError) return <Message title="Profile unavailable" body="Can't reach the chain right now. Please try again in a moment." />;
  if (q.data.kind === "inactive") return <Message title={NOT_ACTIVATED_MESSAGE} body="Profiles are opt-in. Ask them to activate theirs on the Profile page, then reload this link." />;
  return <PayTargetView target={q.data.target} upi={q.data.upi} />;
}

function DirectPayPage({ address }: { address: Address }) {
  return (
    <div className="mx-auto max-w-xl space-y-5">
      <Card>
        <p className="text-[13px] font-medium text-mist-400">Pay a wallet</p>
        <h1 className="mt-1 break-all font-mono text-base font-semibold text-mist-50">{address}</h1>
        <p className="mt-2 text-sm text-mist-400">This address has no Anchorium Pulse profile. You can still pay it directly from your wallet.</p>
      </Card>
      <Card className="@container space-y-5">
        <FiatAssetBar />
        <DirectPayForm initialTo={address} />
        <RiskNote compact tax />
      </Card>
    </div>
  );
}
