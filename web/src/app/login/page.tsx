import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth, enabledOAuthProviders } from "@/auth";
import { LoginPanel } from "@/components/login/login-panel";
import { safeCallback } from "@/lib/auth-shared";

export const metadata: Metadata = { title: "Sign in" };

const ERRORS: Record<string, string> = {
  CredentialsSignin: "That wallet signature couldn't be verified. Please try again.",
  AccessDenied: "Sign-in was cancelled.",
  OAuthAccountNotLinked: "That account is already linked to another sign-in method.",
  Configuration: "This sign-in method isn't set up correctly yet. Try another one.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const callbackUrl = safeCallback(typeof params.callbackUrl === "string" ? params.callbackUrl : null);
  const session = await auth();
  if (session?.user) redirect(callbackUrl);
  const errorCode = typeof params.error === "string" ? params.error : null;
  return (
    <LoginPanel
      callbackUrl={callbackUrl}
      enabled={enabledOAuthProviders()}
      error={errorCode ? (ERRORS[errorCode] ?? "Something went wrong while signing in. Please try again.") : null}
    />
  );
}
