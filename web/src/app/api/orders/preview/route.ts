import type { NextRequest } from "next/server";
import { readJsonBody, respond } from "@/lib/api.server";
import { getAppConfig } from "@/lib/config.server";
import { previewOrder } from "@/lib/orders.server";

export const dynamic = "force-dynamic";

/**
 * POST /api/orders/preview, same body as POST /api/orders → the Settlement Breakdown (exact coin amount, sponsor
 * convenience fee, ₹0 protocol fee, network fee covered by the sponsor, tax note, total). Stores nothing.
 */
export async function POST(request: NextRequest) {
  const body = await readJsonBody(request);
  return respond("api/orders/preview POST", () => previewOrder(getAppConfig(), body));
}
