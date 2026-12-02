"use client";

import { Delete, Fingerprint, LoaderCircle, LockKeyhole, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  authorizeWithBiometrics,
  DEMO_PIN,
  ensureDefaultPin,
  isPinShape,
  PIN_LENGTH,
  platformAuthAvailable,
  readAuthStatus,
  setPin,
  verifyPin,
} from "@/lib/payment-auth";
import { useApp } from "./app-context";
import { Button, Pill, cx } from "./ui";

// Build-time flag, declared in this module so the minifier drops local-only code (and its strings) from mainnet.
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

/** What the person is about to authorize, shown above the Touch ID and PIN controls. */
export type PaymentSummary = {
  /** "Instant Pay", "Guest Checkout order", "Release escrow #12"… */
  action: string;
  /** "cloudnode.ai", "priya.ai (peer sponsor) → cloudnode.ai"… */
  recipient: string;
  /** Headline amount in fiat, e.g. "₹860". */
  fiatTotal?: string | null;
  /** e.g. "₹850 item + ₹10 sponsor convenience fee". */
  fiatDetail?: string | null;
  /** Exact coin amount, e.g. "0.0167 SOL". */
  coin?: string | null;
  /** Connected website, e.g. "BitLaunch · bitlaunch.io". */
  site?: string | null;
};

type AuthGate = { authorize: (summary: PaymentSummary) => Promise<boolean> };
type Pending = { id: number; summary: PaymentSummary; resolve: (ok: boolean) => void };

const AuthGateContext = createContext<AuthGate | null>(null);

/**
 * Hosts the payment confirmation gate. `authorize(summary)` opens the modal and resolves true only after a local
 * Touch ID / device biometric check or the right 4-digit PIN; cancelling resolves false. It sits in front of the
 * wallet: nothing is signed or sent until it resolves, and it never touches a key.
 */
export function AuthGateProvider({ children }: { children: ReactNode }) {
  const { cfg } = useApp();
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const seq = useRef(0);

  const authorize = useCallback(
    (summary: PaymentSummary) => {
      // Outside local demo mode the device check is opt-in: the wallet's own confirmation is the real gate, so a first-time
      // payer goes straight to their wallet. Anyone who turned on a PIN or Touch ID on /profile is still asked.
      if ((IS_MAINNET_BUILD || cfg.mode !== "local")) {
        const status = readAuthStatus();
        if (!status.pinSet && !status.passkeyEnrolled) return Promise.resolve(true);
      }
      return new Promise<boolean>((resolve) => {
        pendingRef.current?.resolve(false); // a newer request replaces an unanswered one
        const next = { id: ++seq.current, summary, resolve };
        pendingRef.current = next;
        setPending(next);
      });
    },
    [cfg.mode],
  );

  const finish = useCallback((id: number, ok: boolean) => {
    const p = pendingRef.current;
    if (!p || p.id !== id) return;
    pendingRef.current = null;
    setPending(null);
    p.resolve(ok);
  }, []);

  const value = useMemo<AuthGate>(() => ({ authorize }), [authorize]);
  const done = useMemo(() => (pending ? (ok: boolean) => finish(pending.id, ok) : null), [pending, finish]);
  return (
    <AuthGateContext.Provider value={value}>
      {children}
      {pending && done ? <AuthGateModal key={pending.id} summary={pending.summary} onDone={done} /> : null}
    </AuthGateContext.Provider>
  );
}

export function useAuthGate(): AuthGate {
  const value = useContext(AuthGateContext);
  if (!value) throw new Error("useAuthGate must be used inside <AuthGateProvider>");
  return value;
}

type Mode = "verify" | "setup" | "confirm";
type Message = { tone: "error" | "info"; text: string } | null;

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"] as const;

function AuthGateModal({ summary, onDone }: { summary: PaymentSummary; onDone: (ok: boolean) => void }) {
  const { cfg } = useApp();
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [mounted, setMounted] = useState(false);
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<Mode>("verify");
  const [bio, setBio] = useState<boolean | null>(null);
  const [pin, setPinState] = useState("");
  // The digits typed so far, also kept in a ref so quick taps never read a stale value between renders.
  const pinRef = useRef("");
  const setPinValue = useCallback((value: string) => {
    pinRef.current = value;
    setPinState(value);
  }, []);
  const [firstPin, setFirstPin] = useState("");
  const [busy, setBusy] = useState<"bio" | "pin" | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [lockedUntil, setLockedUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [showDemoHint, setShowDemoHint] = useState(false);
  const local = (!IS_MAINNET_BUILD && cfg.mode === "local");

  useEffect(() => setMounted(true), []);

  // Prepare the PIN (local demo mode starts with 1234), then check for Touch ID / platform biometrics.
  useEffect(() => {
    let live = true;
    void (async () => {
      await ensureDefaultPin(local);
      const status = readAuthStatus();
      if (!live) return;
      setMode(status.pinSet ? "verify" : "setup");
      setShowDemoHint(local && status.pinIsDefault);
      if (status.lockedForMs > 0) setLockedUntil(Date.now() + status.lockedForMs);
      setReady(true);
      const available = await platformAuthAvailable();
      if (live) setBio(available);
    })();
    return () => {
      live = false;
    };
  }, [local]);

  useEffect(() => {
    if (!lockedUntil) return;
    const t = window.setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= lockedUntil) {
        setLockedUntil(0);
        setMessage(null);
      }
    }, 500);
    return () => window.clearInterval(t);
  }, [lockedUntil]);

  // Escape cancels the gate only (captured before any sheet underneath sees it); the page can't scroll meanwhile.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      onDone(false);
    };
    window.addEventListener("keydown", onKey, true);
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    const fine = window.matchMedia?.("(pointer: fine)").matches;
    const t = window.setTimeout(() => (fine ? inputRef.current?.focus() : undefined), 30);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = overflow;
      window.clearTimeout(t);
    };
  }, [onDone]);

  const locked = lockedUntil > now;

  const submitPin = useCallback(
    async (value: string) => {
      if (!isPinShape(value)) return;
      setBusy("pin");
      try {
        if (mode === "setup") {
          setFirstPin(value);
          setMode("confirm");
          setMessage({ tone: "info", text: "Enter the same PIN again to confirm it." });
          return;
        }
        if (mode === "confirm") {
          if (value !== firstPin) {
            setMode("setup");
            setFirstPin("");
            setMessage({ tone: "error", text: "Those PINs didn't match. Choose a PIN again." });
            return;
          }
          await setPin(value);
          onDone(true);
          return;
        }
        const result = await verifyPin(value);
        if (result.ok) {
          onDone(true);
          return;
        }
        if (result.reason === "locked") {
          setLockedUntil(Date.now() + (result.lockedForMs ?? 30_000));
          setNow(Date.now());
          setMessage({ tone: "error", text: "Too many wrong tries. PIN entry is paused for 30 seconds." });
        } else if (result.reason === "unset") {
          setMode("setup");
          setMessage({ tone: "info", text: `Choose a ${PIN_LENGTH}-digit PIN for this device.` });
        } else {
          setMessage({ tone: "error", text: `Wrong PIN · ${result.triesLeft} ${result.triesLeft === 1 ? "try" : "tries"} left` });
        }
      } finally {
        setPinValue("");
        setBusy(null);
      }
    },
    [firstPin, mode, onDone, setPinValue],
  );

  const press = (key: (typeof KEYS)[number]) => {
    if (busy || locked || !ready) return;
    if (key === "del") {
      setPinValue(pinRef.current.slice(0, -1));
      return;
    }
    if (!key || pinRef.current.length >= PIN_LENGTH) return;
    const next = pinRef.current + key;
    setPinValue(next);
    if (next.length === PIN_LENGTH) void submitPin(next);
  };

  const typed = (raw: string) => {
    if (busy || locked || !ready) return;
    const next = raw.replace(/\D/g, "").slice(0, PIN_LENGTH);
    setPinValue(next);
    if (next.length === PIN_LENGTH) void submitPin(next);
  };

  async function runBiometrics() {
    setBusy("bio");
    setMessage(null);
    try {
      const result = await authorizeWithBiometrics();
      if (result.ok) {
        onDone(true);
        return;
      }
      setMessage({ tone: result.reason === "cancelled" ? "info" : "error", text: result.message });
      if (result.reason === "unavailable") setBio(false);
    } finally {
      setBusy(null);
    }
  }

  if (!mounted) return null;
  const pinPrompt =
    mode === "setup" ? `Choose a ${PIN_LENGTH}-digit security PIN for this device` : mode === "confirm" ? "Confirm your new PIN" : `Or enter your ${PIN_LENGTH}-digit security PIN`;

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center" role="presentation">
      <div className="absolute inset-0 bg-black/75" onClick={() => onDone(false)} aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="auth-gate"
        className="relative flex max-h-[94dvh] w-full animate-pop flex-col overflow-hidden rounded-t-[20px] border border-white/10 bg-ink-900 shadow-float sm:max-w-[400px] sm:rounded-[20px]"
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] px-5 py-4">
          <div className="flex items-start gap-3">
            <LockKeyhole className="mt-0.5 size-5 shrink-0 text-pulse-300" strokeWidth={1.75} aria-hidden />
            <div>
              <h2 id={titleId} className="text-lg font-semibold text-mist-50">
                Confirm this payment
              </h2>
              <p className="mt-0.5 text-[13px] text-mist-400">A local check on this device. No keys, nothing leaves your browser.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onDone(false)}
            className="-mr-1.5 grid size-9 shrink-0 place-items-center rounded-lg text-mist-400 transition-colors hover:bg-white/[0.06] hover:text-mist-50"
            aria-label="Cancel payment"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          <div className="rounded-xl border border-white/[0.08] bg-ink-950 p-4" data-testid="auth-summary">
            <p className="text-[13px] text-mist-400">{summary.action}</p>
            <p className="tabular mt-0.5 break-words text-[28px] font-semibold leading-tight tracking-tight text-mist-50">
              {summary.fiatTotal ?? summary.coin ?? "Payment"}
            </p>
            {summary.fiatDetail ? <p className="mt-0.5 text-xs text-mist-400">{summary.fiatDetail}</p> : null}
            <dl className="mt-3 space-y-1.5 border-t border-white/[0.08] pt-3 text-[13px]">
              <div className="flex justify-between gap-3">
                <dt className="shrink-0 text-mist-400">To</dt>
                <dd className="min-w-0 break-words text-right text-mist-100">{summary.recipient}</dd>
              </div>
              {summary.site ? (
                <div className="flex justify-between gap-3">
                  <dt className="shrink-0 text-mist-400">Website</dt>
                  <dd className="min-w-0 break-words text-right text-mist-100">{summary.site}</dd>
                </div>
              ) : null}
              {summary.coin && summary.fiatTotal ? (
                <div className="flex justify-between gap-3">
                  <dt className="shrink-0 text-mist-400">Settles on-chain</dt>
                  <dd className="tabular min-w-0 break-words text-right text-mist-100">{summary.coin}</dd>
                </div>
              ) : null}
            </dl>
          </div>

          {mode === "verify" && bio ? (
            <Button size="lg" className="w-full" onClick={() => void runBiometrics()} loading={busy === "bio"} disabled={!!busy} data-testid="auth-touchid">
              {busy === "bio" ? null : <Fingerprint className="size-5" aria-hidden />} Authorize with Touch ID / Device Biometrics
            </Button>
          ) : null}

          <div>
            <p className="text-center text-[13px] text-mist-400">{mode === "verify" && !bio ? `Enter your ${PIN_LENGTH}-digit security PIN` : pinPrompt}</p>
            <div className="relative mx-auto mt-2.5 flex w-fit gap-2.5">
              {Array.from({ length: PIN_LENGTH }, (_, i) => (
                <span
                  key={i}
                  aria-hidden
                  className={cx(
                    "grid size-12 place-items-center rounded-xl border bg-ink-950 text-2xl text-mist-50 transition-colors duration-150",
                    i < pin.length ? "border-pulse-400/60" : i === pin.length && !locked ? "border-white/20" : "border-white/[0.08]",
                  )}
                >
                  {i < pin.length ? "•" : ""}
                </span>
              ))}
              <input
                ref={inputRef}
                aria-label={pinPrompt}
                data-testid="auth-pin-input"
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="off"
                maxLength={PIN_LENGTH}
                value={pin}
                onChange={(e) => typed(e.target.value)}
                disabled={locked || !ready || busy === "pin"}
                className="absolute inset-0 cursor-text opacity-0"
              />
            </div>
            {showDemoHint && mode === "verify" ? (
              <div className="mt-2.5 flex justify-center">
                <Pill tone="neutral" className="tabular">
                  Local demo PIN: {DEMO_PIN}
                </Pill>
              </div>
            ) : null}
          </div>

          <div className="mx-auto grid max-w-[264px] grid-cols-3 gap-2" role="group" aria-label="PIN keypad">
            {KEYS.map((key, i) =>
              key === "" ? (
                <span key={i} aria-hidden />
              ) : (
                <button
                  key={i}
                  type="button"
                  data-pin-key={key}
                  onClick={() => press(key)}
                  disabled={locked || !ready || !!busy}
                  aria-label={key === "del" ? "Delete last digit" : key}
                  className="tabular grid h-11 place-items-center rounded-xl border border-white/[0.08] bg-ink-950 text-lg font-medium text-mist-50 transition-colors duration-150 hover:border-white/20 hover:bg-white/[0.04] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {key === "del" ? <Delete className="size-5 text-mist-300" strokeWidth={1.75} aria-hidden /> : key}
                </button>
              ),
            )}
          </div>

          <div aria-live="polite" className="min-h-5 text-center text-[13px]" data-testid="auth-message">
            {busy === "pin" ? (
              <span className="inline-flex items-center gap-1.5 text-mist-400">
                <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> Checking…
              </span>
            ) : locked ? (
              <span className="text-rose-200">PIN entry unlocks in {Math.ceil((lockedUntil - now) / 1000)} s.</span>
            ) : message ? (
              <span className={message.tone === "error" ? "text-rose-200" : "text-mist-300"}>{message.text}</span>
            ) : null}
          </div>

          <Button variant="ghost" className="w-full" onClick={() => onDone(false)}>
            Cancel
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
