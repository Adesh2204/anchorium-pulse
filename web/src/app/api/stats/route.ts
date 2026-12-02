import { NextResponse } from "next/server";
import { agentPayHubAbi } from "@/lib/abi";
import { getPublicClient } from "@/lib/chain.server";
import { getAppConfig } from "@/lib/config.server";
import { formatUsd, usdE8ToNumber } from "@/lib/fiat";
import { teamWallets } from "@/lib/guard.server";
import { catchUp, publicActivity, uniqueUsers as indexedUsers } from "@/lib/indexer.server";
import { getDb, isMongoConfigured } from "@/lib/mongodb";

const FUNNEL = ["visit", "wallet_connected", "right_chain", "has_agent_id", "claim_started", "claim_completed", "profile_activated", "first_tx_sent", "shared_link", "feedback_sent"];

/** Funnel step → distinct wallets/browsers, team wallets excluded. Empty without MongoDB. */
async function funnelCounts(chainId: number, team: Set<string>): Promise<Record<string, number> | null> {
  if (!isMongoConfigured()) return null;
  try {
    const rows = await (await getDb())
      .collection("funnel")
      .aggregate<{ _id: string; n: number }>([
        { $match: { chainId, $or: [{ address: null }, { address: { $nin: [...team] } }] } },
        { $group: { _id: "$event", n: { $sum: 1 } } },
      ])
      .toArray();
    return Object.fromEntries(FUNNEL.map((e) => [e, rows.find((r) => r._id === e)?.n ?? 0]));
  } catch {
    return null;
  }
}

export const dynamic = "force-dynamic";

/**
 * GET /api/stats → { uniqueUsers, totalActions, totalUsdVolume } read live from AgentPayHub.stats(), plus
 * `realUsers` (wallets with an on-chain action, TEAM_WALLETS excluded) from the indexer and the funnel counts.
 * `uniqueUsers` is the contract's own counter and includes team wallets; report `realUsers`.
 */
export async function GET() {
  const cfg = getAppConfig();
  const headers = { "Cache-Control": "public, max-age=0, s-maxage=5, stale-while-revalidate=30" };
  if (!cfg.hub) {
    return NextResponse.json({ ok: false, error: "Hub address not configured" }, { status: 503, headers });
  }
  try {
    const [uniqueUsers, totalActions, totalUsdVolumeE8] = await getPublicClient(cfg).readContract({
      address: cfg.hub,
      abi: agentPayHubAbi,
      functionName: "stats",
    });
    const usd = usdE8ToNumber(totalUsdVolumeE8);
    const team = teamWallets();
    await catchUp(cfg, 3_000).catch(() => null);
    const [users, funnel, activity] = await Promise.all([
      indexedUsers(cfg, team).catch(() => null),
      funnelCounts(cfg.chainId, team),
      publicActivity(cfg, team).catch(() => null),
    ]);
    const publicUsd = activity ? usdE8ToNumber(activity.usdVolumeE8) : null;
    return NextResponse.json(
      {
        ok: true,
        uniqueUsers: Number(uniqueUsers),
        totalActions: Number(totalActions),
        totalUsdVolume: Number(usd.toFixed(2)),
        totalUsdVolumeE8: totalUsdVolumeE8.toString(),
        totalUsdVolumeFormatted: formatUsd(usd),
        realUsers: users?.real ?? null,
        realUsers24h: users?.real24h ?? null,
        // Team wallets excluded: what the UI shows. null = the indexer is unavailable, so the UI hides the number.
        publicActions: activity?.actions ?? null,
        publicUsdVolume: publicUsd === null ? null : Number(publicUsd.toFixed(2)),
        teamWalletsExcluded: team.size,
        funnel,
        chainId: cfg.chainId,
        mode: cfg.mode,
        hub: cfg.hub,
      },
      { headers },
    );
  } catch {
    return NextResponse.json({ ok: false, error: "Could not reach the chain" }, { status: 503, headers });
  }
}
