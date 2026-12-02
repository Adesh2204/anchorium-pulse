import type { Metadata } from "next";
import { OrdersPage } from "@/components/shop/orders-page";

export const metadata: Metadata = { title: "Orders", description: "Request money with a payment link and follow the orders paid through it." };

export default function Page() {
  return <OrdersPage />;
}
