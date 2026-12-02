"use client";

import { useEffect, useState } from "react";
import { LoginPanel } from "@/components/login/login-panel";
import { safeCallback } from "@/lib/auth-shared";
import { useSession } from "@/lib/session-client";

const ERRORS: Record<string, string> = {
  AccessDenied: "Sign-in was cancelled.",
  OAuthCallback: "That sign-in didn't complete. Please try again.",
  Configuration: "This sign-in method isn't set up correctly yet. Try another one.",
};

/** /login: signed-in visitors go straight on to callbackUrl; everyone else picks wallet, Google or GitHub. */
export function LoginPage() {
  const { status, providers } = useSession();
  const [params, setParams] = useState<{ callbackUrl: string; error: string | null } | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const code = q.get("error");
    setParams({
      callbackUrl: safeCallback(q.get("callbackUrl")),
      error: code ? (ERRORS[code] ?? "Something went wrong while signing in. Please try again.") : null,
    });
  }, []);

  useEffect(() => {
    if (status === "authenticated" && params) window.location.replace(params.callbackUrl);
  }, [status, params]);

  return <LoginPanel callbackUrl={params?.callbackUrl ?? "/dashboard"} enabled={providers} error={params?.error ?? null} />;
}
