import type { Metadata } from "next";
import { SponsorDesk } from "@/components/sponsor-desk";

export const metadata: Metadata = {
  title: "Sponsor Desk",
  description: "Verified Agent ID holders sponsor guest checkouts through on-chain escrow on Anchorium Pulse.",
};

export default function SponsorPage() {
  return <SponsorDesk />;
}
