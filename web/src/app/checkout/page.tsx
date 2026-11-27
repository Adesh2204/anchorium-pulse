import type { Metadata } from "next";
import { CheckoutView } from "@/components/checkout-view";

export const metadata: Metadata = {
  title: "Demo Shop · Guest Checkout",
  description: "Buy a digital item from a verified Agent ID with no crypto wallet: a verified peer sponsor pays on-chain through escrow.",
};

export default function CheckoutPage() {
  return <CheckoutView />;
}
