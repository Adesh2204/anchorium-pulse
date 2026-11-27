import type { NextRequest } from "next/server";
import { respond } from "@/lib/api.server";
import { getAppConfig } from "@/lib/config.server";
import { syncOrderNow } from "@/lib/orders.server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/orders/[id]/sync → re-reads the escrow on-chain (refund, merchant cancel or release). */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  return respond("api/orders/[id]/sync", () => syncOrderNow(getAppConfig(), id, request.headers));
}
