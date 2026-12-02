import type { Metadata } from "next";
import Link from "next/link";
import { PayTargetView } from "@/components/pay-target-view";
import { Card } from "@/components/ui";
import { resolveOptedIn, type PublicProfile } from "@/lib/chain.server";
import { getAppConfig } from "@/lib/config.server";
import { shortAddress } from "@/lib/format";
import { NOT_ACTIVATED_MESSAGE } from "@/lib/quote.server";
import { getUpiPayee } from "@/lib/upi.server";

// Build-time flag, declared in this module so the minifier drops local-only code (and its strings) from mainnet.
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

type Props = { params: Promise<{ target: string }> };

type Resolution = { kind: "ok"; profile: PublicProfile } | { kind: "inactive" } | { kind: "error"; message: string };

async function resolve(rawTarget: string): Promise<Resolution> {
  const cfg = getAppConfig();
  if (!cfg.hub) return { kind: "error", message: "The hub isn't configured on this server yet." };
  try {
    const profile = await resolveOptedIn(cfg, rawTarget);
    return profile ? { kind: "ok", profile } : { kind: "inactive" };
  } catch {
    return { kind: "error", message: !IS_MAINNET_BUILD && cfg.mode === "local" ? "Can't reach the local chain. Is Anvil running?" : "Can't reach the chain right now." };
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { target } = await params;
  const r = await resolve(target);
  if (r.kind !== "ok") return { title: "Pay", robots: { index: false } };
  const name = r.profile.handle ? `${r.profile.handle}.ai` : shortAddress(r.profile.address);
  return {
    title: `Pay ${name}`,
    description: `Pay ${name} in ₹, $ or € on Anchorium Pulse. Verified Agent ID · trust score ${r.profile.uniqueTrustedPayers}.`,
  };
}

/** Works only for wallets that opted in with activateProfile(); everyone else gets the same neutral message. */
export default async function PayTargetPage({ params }: Props) {
  const { target } = await params;
  const r = await resolve(target);
  if (r.kind === "ok") {
    const p = r.profile;
    // The UPI tab appears only if the owner added a UPI ID. A database hiccup just hides it; crypto still works.
    const upi = await getUpiPayee(getAppConfig().chainId, p.address).catch(() => null);
    return (
      <PayTargetView
        upi={upi ? { vpa: upi.vpa, name: upi.name } : null}
        target={{
          address: p.address,
          handle: p.handle,
          trust: p.uniqueTrustedPayers,
          paymentsReceived: p.paymentsReceived,
          escrowsCompleted: p.escrowsCompleted,
          activatedAt: p.activatedAt,
        }}
      />
    );
  }
  return (
    <Card className="mx-auto max-w-xl text-center">
      <h1 className="text-lg font-semibold text-mist-50">{r.kind === "inactive" ? NOT_ACTIVATED_MESSAGE : "Profile unavailable"}</h1>
      <p className="mt-2 text-sm text-mist-400">
        {r.kind === "inactive"
          ? "Profiles are opt-in. Ask them to activate theirs on the Profile page, then reload this link."
          : r.message}
      </p>
      <Link
        href="/dashboard"
        className="mt-5 inline-flex h-11 items-center justify-center rounded-xl border border-white/[0.12] px-4 text-sm font-medium text-mist-50 transition-colors hover:border-white/20 hover:bg-white/[0.04]"
      >
        Back to Anchorium Pulse
      </Link>
    </Card>
  );
}
