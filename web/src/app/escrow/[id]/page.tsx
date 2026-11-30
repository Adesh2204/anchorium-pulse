import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EscrowView } from "@/components/escrow-view";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  return { title: `Escrow #${id}`, description: "Status and timeline of this escrow on Anchorium Pulse." };
}

export default async function EscrowPage({ params }: Props) {
  const { id } = await params;
  if (!/^\d{1,30}$/.test(id)) notFound();
  return <EscrowView id={BigInt(id)} />;
}
