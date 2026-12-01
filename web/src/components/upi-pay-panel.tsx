"use client";

import { CheckCircle2, ExternalLink, Info } from "lucide-react";
import { useEffect, useState } from "react";
import { UPI_REF_RE, buildUpiLink, upiAmount } from "@/lib/upi";
import { PayCode } from "./pay-code";
import { Button, CopyButton, Field, Pill, inputClass } from "./ui";

export type UpiPayee = { vpa: string; name: string };

/**
 * Pay by UPI, person to person: the money goes from the payer's bank to the recipient's bank in their own UPI apps.
 * We only build the standard upi://pay link. We can't see bank payments, so "I've paid" stays "confirmed by payer".
 */
export function UpiPayPanel({ target, payee, label }: { target: string; payee: UpiPayee; label: string }) {
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [phone, setPhone] = useState(false);
  const [stage, setStage] = useState<"pay" | "confirm" | "done">("pay");
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setPhone(/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)), []);

  const am = upiAmount(amount);
  const link = am ? buildUpiLink({ vpa: payee.vpa, name: payee.name, amount, note }) : null;
  const refOk = ref === "" || UPI_REF_RE.test(ref);

  async function confirmPaid() {
    if (!am || !refOk) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/upi/claims", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ target, amount, note, ref }),
      });
      const body = (await res.json()) as { ok: boolean; error?: string };
      if (!body.ok) throw new Error(body.error ?? "Couldn't save that.");
      setStage("done");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (stage === "done") {
    return (
      <div className="space-y-3 text-sm text-mist-300" data-testid="upi-done">
        <p className="flex items-center gap-2 text-[15px] font-semibold text-mist-50">
          <CheckCircle2 className="size-5 text-pulse-300" aria-hidden /> Thanks, we told {label}
        </p>
        <p>
          Your note says you paid ₹{am} by UPI. It shows as <Pill tone="amber">UPI · confirmed by payer</Pill>: Anchorium Pulse can&apos;t see
          bank payments, so only {label} can check it in their UPI app.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="upi-panel">
      <Field label="Amount in ₹" htmlFor="upi-amount" hint={amount && !am ? "Up to ₹1,00,000, with at most 2 decimals." : undefined}>
        <input
          id="upi-amount"
          className={inputClass}
          inputMode="decimal"
          autoComplete="off"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, "").slice(0, 9))}
        />
      </Field>
      <Field label="Note (optional)" htmlFor="upi-note" hint="Shown in their UPI app. Up to 50 characters.">
        <input id="upi-note" className={inputClass} maxLength={50} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>

      {link ? (
        <div className="space-y-4">
          {phone ? (
            <a
              href={link}
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-pulse-400 px-5 text-[15px] font-medium text-ink-950 hover:bg-pulse-300"
              data-testid="upi-intent"
            >
              Pay ₹{am} with a UPI app <ExternalLink className="size-4" aria-hidden />
            </a>
          ) : null}
          <div className="flex flex-col items-center gap-3 rounded-xl border border-white/[0.08] bg-ink-950 p-4 sm:flex-row sm:items-start">
            <PayCode value={link} label={`UPI QR code to pay ₹${am} to ${payee.name}`} size={164} />
            <div className="min-w-0 space-y-2 text-sm text-mist-300">
              <p className="text-[13px] text-mist-400">Scan with any UPI app, or pay this UPI ID by hand:</p>
              <p className="break-all font-mono text-mist-50">{payee.vpa}</p>
              <CopyButton text={payee.vpa} label="Copy UPI ID" />
              <p className="text-[13px] text-mist-400">
                Name shown in your UPI app should be <b className="font-semibold text-mist-100">{payee.name}</b>. If it isn&apos;t, stop.
              </p>
            </div>
          </div>
          <p className="flex gap-2 text-xs leading-relaxed text-mist-500">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            Some UPI apps limit payments opened from a link. If the button doesn&apos;t work, scan the QR code or copy the UPI ID. The money
            goes straight from your bank to theirs; Anchorium Pulse never touches it.
          </p>

          {stage === "pay" ? (
            <Button variant="secondary" className="w-full" onClick={() => setStage("confirm")}>
              I&apos;ve paid
            </Button>
          ) : (
            <div className="space-y-3 rounded-xl border border-white/[0.08] p-4">
              <Field
                label="UPI reference number (optional)"
                htmlFor="upi-ref"
                hint={refOk ? "The UTR or reference from your UPI app helps them find it." : "6 to 35 letters or digits."}
              >
                <input id="upi-ref" className={inputClass} autoComplete="off" value={ref} onChange={(e) => setRef(e.target.value.replace(/\s/g, "").slice(0, 35))} />
              </Field>
              {error ? <p className="text-sm text-rose-300">{error}</p> : null}
              <Button className="w-full" onClick={() => void confirmPaid()} loading={busy} disabled={!refOk}>
                Tell {label} I paid ₹{am}
              </Button>
              <p className="text-xs text-mist-500">This is your own confirmation. We can&apos;t verify bank payments.</p>
            </div>
          )}
        </div>
      ) : (
        <p className="text-sm text-mist-500">Enter an amount to get a UPI QR code and payment link.</p>
      )}
    </div>
  );
}
