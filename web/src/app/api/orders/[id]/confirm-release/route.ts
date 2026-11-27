import type { NextRequest } from "next/server";
import { readJsonBody, respond } from "@/lib/api.server";
import { getAppConfig } from "@/lib/config.server";
import { confirmRelease } from "@/lib/orders.server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/orders/[id]/confirm-release {releaseTxHash} → COMPLETED once getEscrow reports Released. */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = await readJsonBody(request);
  return respond("api/orders/[id]/confirm-release", () => confirmRelease(getAppConfig(), id, body, request.headers));
}
