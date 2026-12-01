import { NextResponse } from "next/server";
import { generateSiweNonce } from "viem/siwe";
import { SIWE_NONCE_COOKIE } from "@/lib/auth-shared";

/** Hands this browser a one-time nonce for Sign-In with Ethereum. It lives in an httpOnly cookie for 10 minutes. */
export async function GET(request: Request) {
  const nonce = generateSiweNonce();
  const res = NextResponse.json({ nonce }, { headers: { "Cache-Control": "no-store" } });
  res.cookies.set(SIWE_NONCE_COOKIE, nonce, {
    httpOnly: true,
    sameSite: "lax",
    secure: new URL(request.url).protocol === "https:",
    path: "/",
    maxAge: 600,
  });
  return res;
}
