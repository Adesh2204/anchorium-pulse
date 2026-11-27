import type { NextRequest } from "next/server";
import { readJsonBody, respond } from "@/lib/api.server";
import { getAppConfig } from "@/lib/config.server";
import { markPaid } from "@/lib/orders.server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/orders/[id]/mark-paid {buyerRef?} + x-buyer-key → PAYMENT_REPORTED (only from ESCROW_LOCKED). */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = await readJsonBody(request);
  return respond("api/orders/[id]/mark-paid", () => markPaid(getAppConfig(), id, body, request.headers));
}
