"use client";

import { useEffect } from "react";
import { DashboardView } from "@/components/dashboard-view";
import { useSession } from "@/lib/session-client";

/** Renders the dashboard at once (static HTML), fills in the account line when the session arrives, sends guests to /login. */
export function DashboardPage() {
  const { status, user } = useSession();
  useEffect(() => {
    if (status === "unauthenticated") window.location.replace(`/login?callbackUrl=${encodeURIComponent("/dashboard")}`);
  }, [status]);
  return <DashboardView session={user ? { name: user.name, provider: user.provider, address: user.address } : null} />;
}
