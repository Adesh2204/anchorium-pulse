import { AlertTriangle } from "lucide-react";
import { cx } from "./ui";

/** The plain-English risk note, shown on /start, the pay screen and in the footer. */
export const RISK_LINES = [
  "Anchorium Pulse is new and has not been audited. Use small amounts.",
  "Crypto payments can't be reversed. Check the .ai name and the address before you pay.",
  "We never hold your money and never ask for your seed phrase or private key.",
];

/** Informational only, not tax advice. */
export const TAX_NOTE =
  "Tax: in India, crypto transfers can attract 1% TDS under Section 194S and tax on gains. You are responsible for your own taxes. This is information, not tax advice.";

export function RiskNote({ compact = false, tax = false, className }: { compact?: boolean; tax?: boolean; className?: string }) {
  if (compact) {
    return (
      <p className={cx("text-xs leading-relaxed text-mist-500", className)}>
        New and unaudited: use small amounts. Crypto payments can&apos;t be reversed, so check the name before paying.
        {tax ? ` ${TAX_NOTE}` : null}
      </p>
    );
  }
  return (
    <div role="note" className={cx("rounded-xl border border-ember-400/25 bg-ember-400/[0.06] p-3.5 text-[13px] leading-relaxed text-mist-200", className)}>
      <p className="flex items-center gap-2 font-semibold text-mist-50">
        <AlertTriangle className="size-4 text-ember-400" aria-hidden /> Real money: read this first
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {RISK_LINES.map((l) => (
          <li key={l}>{l}</li>
        ))}
        {tax ? <li>{TAX_NOTE}</li> : null}
      </ul>
    </div>
  );
}
