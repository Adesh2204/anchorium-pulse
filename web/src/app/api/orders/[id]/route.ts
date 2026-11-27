import type { NextRequest } from "next/server";
import { respond } from "@/lib/api.server";
import { getAppConfig } from "@/lib/config.server";
import { getOrder } from "@/lib/orders.server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/orders/[id] → order (synced with the chain). x-buyer-key or x-sponsor-* headers unlock private fields. */
export async function GET(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  return respond("api/orders/[id]", () => getOrder(getAppConfig(), id, request.headers));
}
