import type { Metadata } from "next";
import { LinkPage } from "@/components/shop/link-page";

export const metadata: Metadata = { title: "Payment request", description: "Pay this request with a wallet, by UPI, or with no wallet at all." };

export const dynamicParams = false;

/** One prebuilt shell for every link: the Worker serves it for /l/<id>, the browser reads the id. */
export function generateStaticParams() {
  return [{ id: "_" }];
}

export default function Page() {
  return <LinkPage />;
}
