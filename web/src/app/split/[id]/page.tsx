import type { Metadata } from "next";
import { SplitView } from "@/components/split-view";
import { Card } from "@/components/ui";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  return { title: `Split bill #${id}`, description: "Pay your share of this split bill on Anchorium Pulse." };
}

export default async function SplitPage({ params }: Props) {
  const { id } = await params;
  if (!/^\d{1,30}$/.test(id)) {
    return (
      <Card className="mx-auto max-w-xl text-center">
        <h1 className="text-xl font-bold text-mist-50">Invalid split link</h1>
        <p className="mt-1 text-sm text-mist-400">Split links look like /split/0.</p>
      </Card>
    );
  }
  return <SplitView id={BigInt(id)} />;
}
