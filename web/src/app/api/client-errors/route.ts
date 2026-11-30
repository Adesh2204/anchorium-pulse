import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { readJsonBody } from "@/lib/api.server";
import { getAppConfig } from "@/lib/config.server";
import { rateLimit } from "@/lib/guard.server";
import { insertDoc } from "@/lib/store.server";

export const dynamic = "force-dynamic";

const Body = z.object({ message: z.string().max(500), source: z.string().max(200).nullable().optional(), path: z.string().max(200), vid: z.string().max(64).optional() });

/** POST /api/client-errors → first-party error capture (message + page only), read in docs/RUNBOOK.md. */
export async function POST(request: NextRequest) {
  if (!(await rateLimit(request, "client-errors", 20, 60))) return new NextResponse(null, { status: 204 });
  const parsed = Body.safeParse(await readJsonBody(request));
  if (parsed.success) {
    const cfg = getAppConfig();
    console.error("[client-error]", parsed.data.path, parsed.data.message);
    await insertDoc("client_errors", { ...parsed.data, chainId: cfg.chainId, commit: (process.env.VERCEL_GIT_COMMIT_SHA ?? "local").slice(0, 12), at: new Date() }).catch(() => null);
  }
  return new NextResponse(null, { status: 204 });
}
