import type { Metadata } from "next";
import { SponsorDeskPage } from "@/components/shop/sponsor-desk-page";

export const metadata: Metadata = {
  title: "Sponsor Desk",
  description: "Verified Agent ID holders help guests without a wallet pay sellers, through on-chain escrow on Anchorium Pulse.",
};

export default function Page() {
  return <SponsorDeskPage />;
}
