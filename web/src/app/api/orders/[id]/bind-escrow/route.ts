import type { NextRequest } from "next/server";
import { readJsonBody, respond } from "@/lib/api.server";
import { getAppConfig } from "@/lib/config.server";
import { bindEscrow } from "@/lib/orders.server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/orders/[id]/bind-escrow {escrowId, txHash, sponsorAddress, signature, payoutNote?} → ESCROW_LOCKED after on-chain checks. */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const body = await readJsonBody(request);
  return respond("api/orders/[id]/bind-escrow", () => bindEscrow(getAppConfig(), id, body));
}
