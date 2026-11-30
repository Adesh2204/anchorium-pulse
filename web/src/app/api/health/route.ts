import { NextResponse } from "next/server";
import { getPublicClient } from "@/lib/chain.server";
import { getAppConfig } from "@/lib/config.server";
import { catchUp, indexState } from "@/lib/indexer.server";
import { getDb, isMongoConfigured } from "@/lib/mongodb";
import pkg from "../../../../package.json";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Env vars a deployed (testnet/mainnet) build can't work without. Values are never returned, only names. */
function missingConfig(mode: string): string[] {
  if (mode === "local") return [];
  const need = ["NEXT_PUBLIC_HUB_ADDRESS", "NEXT_PUBLIC_DEPLOY_BLOCK", "NEXT_PUBLIC_SITE_URL", "MONGODB_URI"];
  if (mode === "testnet") need.push("NEXT_PUBLIC_AGENT_ID_ADDRESS", "NEXT_PUBLIC_USDT_ADDRESS");
  return need.filter((k) => !(process.env[k] ?? "").trim());
}

/**
 * GET /api/health → version, commit, chain, RPC status, hub code check, database and indexer progress.
 * Each call also advances the event indexer (time-boxed), so an uptime monitor pinging this every 5 minutes keeps
 * activity feeds fresh and the serverless function warm. 200 when everything is green, 503 otherwise.
 */
export async function GET() {
  const cfg = getAppConfig();
  const started = Date.now();
  const rpc: { ok: boolean; latestBlock: number | null; latencyMs: number | null; error: string | null } = { ok: false, latestBlock: null, latencyMs: null, error: null };
  let hubDeployed = false;
  try {
    const client = getPublicClient(cfg);
    const [block, code] = await Promise.all([client.getBlockNumber(), cfg.hub ? client.getCode({ address: cfg.hub }) : Promise.resolve(undefined)]);
    rpc.ok = true;
    rpc.latestBlock = Number(block);
    rpc.latencyMs = Date.now() - started;
    hubDeployed = !!code && code !== "0x";
  } catch (error) {
    rpc.error = (error as Error).message?.split("\n")[0]?.slice(0, 160) ?? "unreachable";
  }

  let db: { ok: boolean; backend: string; error: string | null } = { ok: true, backend: isMongoConfigured() ? "mongodb" : "memory", error: null };
  if (isMongoConfigured()) {
    try {
      await (await getDb()).command({ ping: 1 });
    } catch (error) {
      db = { ok: false, backend: "mongodb", error: (error as Error).message?.slice(0, 120) ?? "unreachable" };
    }
  }

  let indexer: Record<string, unknown> = { ok: false };
  if (cfg.hub && db.ok) {
    try {
      const run = rpc.ok ? await catchUp(cfg, 8_000) : { ...(await indexState(cfg)), head: null, lagBlocks: null, ran: false, error: "rpc down" };
      indexer = { ok: !run.error && (run.lagBlocks ?? 0) < 2_000, ...run };
    } catch (error) {
      indexer = { ok: false, error: (error as Error).message?.slice(0, 160) };
    }
  }

  const missing = missingConfig(cfg.mode);
  const ok = rpc.ok && hubDeployed && db.ok && indexer.ok === true && missing.length === 0;
  return NextResponse.json(
    {
      ok,
      version: pkg.version,
      commit: (process.env.VERCEL_GIT_COMMIT_SHA ?? "local").slice(0, 12),
      env: process.env.VERCEL_ENV ?? "local",
      mode: cfg.mode,
      chainId: cfg.chainId,
      hub: cfg.hub,
      hubDeployed,
      rpc,
      db,
      indexer,
      missingConfig: missing,
      tookMs: Date.now() - started,
      time: new Date().toISOString(),
    },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
