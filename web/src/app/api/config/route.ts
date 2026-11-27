import { NextResponse } from "next/server";
import { getAppConfig } from "@/lib/config.server";

export const dynamic = "force-dynamic";

/** GET /api/config → public network + contract addresses (used by the agent skill). No secrets live here. */
export async function GET() {
  const cfg = getAppConfig();
  return NextResponse.json(
    {
      ok: !!cfg.hub,
      mode: cfg.mode,
      chainId: cfg.chainId,
      chainName: cfg.chainName,
      hub: cfg.hub,
      agentId: cfg.agentId,
      usdt: cfg.usdt,
      native: "0x0000000000000000000000000000000000000000",
      deployBlock: cfg.deployBlock,
      configSource: cfg.configSource,
      ...(cfg.mode === "local" ? { rpcUrl: cfg.rpcUrl, testAccounts: cfg.testAccounts } : {}),
    },
    { headers: { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } },
  );
}
