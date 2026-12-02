import type { Metadata } from "next";
import { DashboardPage } from "@/components/pages/dashboard-page";

export const metadata: Metadata = { title: "Dashboard" };

/** The payments dashboard. Signing in (wallet, Google or GitHub) is required; sending money also needs a connected wallet. */
export default function Page() {
  return <DashboardPage />;
}
