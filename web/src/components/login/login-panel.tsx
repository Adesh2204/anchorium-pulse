"use client";

import { ArrowLeft, Loader2, ShieldCheck, Wallet } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { createSiweMessage } from "viem/siwe";
import { useConnect, useSignMessage, type Connector } from "wagmi";
import { LogoMark } from "@/components/logo";
import { ParticleField } from "@/components/landing/particle-field";
import { cx } from "@/components/ui";
import { OAUTH_PROVIDERS, type OAuthProviderId } from "@/lib/auth-shared";
import { describeTxError } from "@/lib/errors";
import { signInWithProvider, signInWithWallet } from "@/lib/session-client";
import { WalletPicker } from "@/components/wallet-picker";
import { ProviderIcon } from "./brand-icons";

const loginAnchor = (w: number, h: number) => ({ cx: w / 2, cy: h * 0.46, size: Math.min(w * 0.62, h * 0.5) });

type Busy = { kind: "wallet"; uid: string; step: string } | { kind: "oauth"; id: OAuthProviderId } | null;

export function LoginPanel({ callbackUrl, enabled, error }: { callbackUrl: string; enabled: OAuthProviderId[]; error: string | null }) {
  const { connectAsync } = useConnect();
  const { signMessageAsync } = useSignMessage();
  const [busy, setBusy] = useState<Busy>(null);
  const [message, setMessage] = useState<string | null>(error);

  async function walletSignIn(connector: Connector) {
    setMessage(null);
    setBusy({ kind: "wallet", uid: connector.uid, step: "Connecting…" });
    try {
      const { accounts, chainId } = await connectAsync({ connector });
      const address = accounts[0];
      setBusy({ kind: "wallet", uid: connector.uid, step: "Check your wallet to sign…" });
      const { nonce } = (await fetch("/api/auth/nonce", { cache: "no-store", credentials: "same-origin" }).then((r) => r.json())) as { nonce: string };
      const now = new Date();
      const siwe = createSiweMessage({
        domain: window.location.host,
        address,
        statement: "Sign in to Anchorium Pulse. This is not a transaction and costs no gas.",
        uri: window.location.origin,
        version: "1",
        chainId,
        nonce,
        issuedAt: now,
        expirationTime: new Date(now.getTime() + 10 * 60 * 1000),
      });
      const signature = await signMessageAsync({ message: siwe, account: address, connector });
      setBusy({ kind: "wallet", uid: connector.uid, step: "Verifying…" });
      await signInWithWallet(siwe, signature).catch((e: unknown) => {
        throw new Error(`We couldn't sign you in. ${e instanceof Error ? e.message : "Please try again."}`);
      });
      window.location.assign(callbackUrl);
    } catch (e) {
      setBusy(null);
      setMessage(e instanceof Error && e.message.startsWith("We couldn't") ? e.message : describeTxError(e));
    }
  }

  async function oauthSignIn(id: OAuthProviderId) {
    setMessage(null);
    setBusy({ kind: "oauth", id });
    try {
      signInWithProvider(id, callbackUrl);
    } catch {
      setBusy(null);
      setMessage("Couldn't reach the sign-in service. Please try again.");
    }
  }

  return (
    <div className="relative grid min-h-dvh bg-ink-950 lg:grid-cols-[1.05fr_1fr]">
      {/* Brand side: the same particle coin as the landing hero, so "Try now" feels like one continuous move. */}
      <section className="relative hidden overflow-hidden border-r border-white/[0.06] lg:block">
        <ParticleField anchor={loginAnchor} className="absolute inset-0 size-full" density={0.9} />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-ink-950 via-ink-950/70 to-transparent" />
        <div className="absolute bottom-12 left-12 right-12">
          <p className="font-serif text-[44px] italic leading-[1.02] tracking-[-0.01em] text-mist-50">One payment, any currency.</p>
          <p className="mt-3 max-w-[46ch] text-[15px] font-light leading-relaxed text-mist-300">
            Sign in once. Every payment is still signed by your own wallet. We never hold your keys or your money.
          </p>
        </div>
      </section>

      <section className="relative flex flex-col px-4 pb-10 pt-5 sm:px-8 lg:px-14">
        <div className="flex items-center justify-between">
          <Link href="/" className="inline-flex items-center gap-2 rounded-full py-1.5 pr-3 text-sm text-mist-300 transition-colors hover:text-mist-50">
            <ArrowLeft className="size-4" aria-hidden />
            Back
          </Link>
          <Link href="/" aria-label="Anchorium Pulse home" className="inline-flex items-center gap-2.5">
            <LogoMark className="size-8" />
            <span className="text-sm font-semibold tracking-[0.18em] text-mist-50">PULSE</span>
          </Link>
        </div>

        <div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col justify-center py-10 animate-rise">
          <h1 className="text-[34px] font-semibold leading-[1.05] tracking-[-0.02em] text-mist-50 sm:text-[40px]">
            Sign in to <span className="font-serif font-normal italic text-pulse-300">Pulse</span>
          </h1>
          <p className="mt-3 text-[15px] leading-relaxed text-mist-300">Use your wallet, or an account you already have.</p>

          {message ? (
            <p role="alert" className="mt-6 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3.5 py-3 text-sm text-rose-200">
              {message}
            </p>
          ) : null}

          <h2 className="mt-8 flex items-center gap-2 text-[13px] font-medium text-mist-400">
            <Wallet className="size-4" aria-hidden /> Wallet
          </h2>
          <div className="mt-3">
            <WalletPicker
              onPick={(c) => void walletSignIn(c)}
              busy={busy?.kind === "wallet" ? { uid: busy.uid, text: busy.step } : null}
              disabled={!!busy}
              hint="Sign a message: free, no transaction"
            />
          </div>

          {enabled.length ? (
            <>
              <div className="my-7 flex items-center gap-3 text-xs text-mist-500">
                <span className="h-px flex-1 bg-white/[0.08]" /> or continue with <span className="h-px flex-1 bg-white/[0.08]" />
              </div>
              <ul className={cx("grid gap-2", enabled.length > 1 && "sm:grid-cols-2")}>
                {OAUTH_PROVIDERS.filter((p) => enabled.includes(p.id)).map((p) => {
                  const mine = busy?.kind === "oauth" && busy.id === p.id;
                  return (
                    <li key={p.id}>
                      <button
                        type="button"
                        disabled={!!busy}
                        onClick={() => void oauthSignIn(p.id)}
                        className={cx(
                          "flex h-12 w-full items-center justify-center gap-2.5 rounded-xl border border-white/[0.12] bg-ink-900 px-4 text-[15px] font-medium text-mist-50 transition-colors hover:border-white/25 hover:bg-white/[0.04] disabled:cursor-not-allowed",
                          busy && !mine && "opacity-50",
                        )}
                      >
                        {mine ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <ProviderIcon id={p.id} className="size-5" />}
                        {p.label}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-3 text-[12.5px] leading-relaxed text-mist-500">
                Signed in with Google or GitHub? You&apos;ll connect a wallet on the dashboard before you send money.
              </p>
            </>
          ) : null}

          <p className="mt-8 flex gap-2.5 text-[13px] leading-relaxed text-mist-500">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-mist-400" aria-hidden />
            <span>
              Signing in never moves money and never asks for a seed phrase. Hackathon project, not audited: use small amounts. By continuing you
              agree to the{" "}
              <Link href="/terms" className="text-mist-300 underline underline-offset-2 hover:text-mist-50">
                Terms
              </Link>{" "}
              and{" "}
              <Link href="/privacy" className="text-mist-300 underline underline-offset-2 hover:text-mist-50">
                Privacy note
              </Link>
              .
            </span>
          </p>
        </div>
      </section>
    </div>
  );
}
