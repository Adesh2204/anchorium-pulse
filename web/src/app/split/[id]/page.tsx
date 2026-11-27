import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { zeroAddress } from "viem";
import { SplitView } from "@/components/split-view";
import { agentPayHubAbi } from "@/lib/abi";
import { getPublicClient } from "@/lib/chain.server";
import { getAppConfig } from "@/lib/config.server";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  return { title: `Split bill #${id}`, description: "Pay your share of this split bill on Anchorium Pulse." };
}

/** true / false from getSplit on-chain; null when the chain can't be read (the client view then reports it). */
async function splitExists(id: bigint): Promise<boolean | null> {
  const cfg = getAppConfig();
  if (!cfg.hub) return null;
  try {
    const s = await getPublicClient(cfg).readContract({ address: cfg.hub, abi: agentPayHubAbi, functionName: "getSplit", args: [id] });
    return s.creator !== zeroAddress;
  } catch {
    return null;
  }
}

export default async function SplitPage({ params }: Props) {
  const { id } = await params;
  if (!/^\d{1,30}$/.test(id) || (await splitExists(BigInt(id))) === false) notFound();
  return <SplitView id={BigInt(id)} />;
}
