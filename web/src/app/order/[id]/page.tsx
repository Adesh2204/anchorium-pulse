import type { Metadata } from "next";
import { OrderPage } from "@/components/shop/order-page";

export const metadata: Metadata = { title: "Guest order", robots: { index: false, follow: false } };

export const dynamicParams = false;

/** One prebuilt shell for every order: the Worker serves it for /order/<id>, the browser reads the id. */
export function generateStaticParams() {
  return [{ id: "_" }];
}

export default function Page() {
  return <OrderPage />;
}
