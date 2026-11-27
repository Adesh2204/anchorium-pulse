import { NextResponse } from "next/server";
import { agentPayHubAbi } from "@/lib/abi";
import { getPublicClient } from "@/lib/chain.server";
import { getAppConfig } from "@/lib/config.server";
import { formatUsd, usdE8ToNumber } from "@/lib/fiat";

export const dynamic = "force-dynamic";

/** GET /api/stats → { uniqueUsers, totalActions, totalUsdVolume } read live from AgentPayHub.stats(). */
export async function GET() {
  const cfg = getAppConfig();
  const headers = { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=0, s-maxage=5, stale-while-revalidate=30" };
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
    return NextResponse.json(
      {
        ok: true,
        uniqueUsers: Number(uniqueUsers),
        totalActions: Number(totalActions),
        totalUsdVolume: Number(usd.toFixed(2)),
        totalUsdVolumeE8: totalUsdVolumeE8.toString(),
        totalUsdVolumeFormatted: formatUsd(usd),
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
