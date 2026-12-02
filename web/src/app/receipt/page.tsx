import type { Metadata } from "next";
import { ReceiptPage } from "@/components/pages/receipt-page";

export const metadata: Metadata = {
  title: "Receipt",
  description: "A payment settled on-chain between verified Agent IDs on Anchorium Pulse.",
};

export default function Page() {
  return <ReceiptPage />;
}
