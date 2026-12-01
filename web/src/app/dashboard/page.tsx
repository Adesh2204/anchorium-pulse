import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { DashboardView } from "@/components/dashboard-view";

export const metadata: Metadata = { title: "Dashboard" };

/** The payments dashboard. Signing in (wallet, Google or GitHub) is required; sending money also needs a connected wallet. */
export default async function DashboardPage() {
  const session = await auth();
  if (!session?.user) redirect("/login?callbackUrl=/dashboard");
  return (
    <DashboardView
      session={{ name: session.user.name ?? null, provider: session.user.provider ?? null, address: session.user.address ?? null }}
    />
  );
}
