import { NextResponse } from "next/server";
import { getAppConfig } from "@/lib/config.server";
import { orderStorage } from "@/lib/orderStore";

// Build-time flag, declared in this module so the minifier drops local-only code (and its strings) from mainnet.
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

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
      // Settlement coins deployed on this chain (each still needs hub.allowedToken to settle).
      tokens: cfg.tokens,
      // Guest Checkout merchant handles (each one is opted in on-chain before it can sell).
      merchants: cfg.merchants,
      deployBlock: cfg.deployBlock,
      configSource: cfg.configSource,
      // Backend label only ("mongodb" | "local-file"); connection details never leave the server.
      orderStorage: orderStorage(),
      ...((!IS_MAINNET_BUILD && cfg.mode === "local") ? { rpcUrl: cfg.rpcUrl, testAccounts: cfg.testAccounts } : {}),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
