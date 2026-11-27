import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OrderTracker } from "@/components/order-tracker";
import { getAppConfig } from "@/lib/config.server";
import { orderExists } from "@/lib/orders.server";
import { ORDER_ID_RE } from "@/lib/orders-shared";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  return { title: `Order ${decodeURIComponent(id).toUpperCase()}`, robots: { index: false, follow: false } };
}

/** Unknown ids (and orders from an older local chain) are a real 404; the live status is rendered client-side. */
export default async function OrderPage({ params }: Props) {
  const id = decodeURIComponent((await params).id).toUpperCase();
  if (!ORDER_ID_RE.test(id)) notFound();
  if ((await orderExists(getAppConfig(), id)) === false) notFound();
  return <OrderTracker id={id} />;
}
