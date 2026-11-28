import { BadgeCheck, ShieldCheck } from "lucide-react";

/** Soulbound trust score = number of unique payers who released an escrow to this profile. */
export function TrustBadge({ score, size = "md" }: { score: number; size?: "sm" | "md" }) {
  const tier = score >= 10 ? "Trusted" : score >= 3 ? "Rising" : score >= 1 ? "Building" : "New";
  return (
    <span
      className={
        size === "sm"
          ? "inline-flex items-center gap-1 rounded-full border border-pulse-400/30 bg-pulse-400/10 px-2 py-0.5 text-xs font-semibold text-pulse-200"
          : "inline-flex items-center gap-2 rounded-2xl border border-pulse-400/30 bg-pulse-400/10 px-3 py-2 text-sm font-semibold text-pulse-100"
      }
      title="Unique payers who released an escrow to this Agent ID. Soulbound: it can't be bought or transferred."
    >
      <ShieldCheck className={size === "sm" ? "size-3.5" : "size-4"} aria-hidden />
      <span className="tabular">Trust {score}</span>
      <span className="font-medium text-pulse-300/80">· {tier}</span>
    </span>
  );
}

export function VerifiedAgentId() {
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-bronze-200">
      <BadgeCheck className="size-4 text-bronze-300" aria-hidden /> Verified Agent ID
    </span>
  );
}
