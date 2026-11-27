"use client";

import { Check, Copy, LoaderCircle, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <section
      className={cx(
        "rounded-3xl border border-white/[0.07] bg-ink-900/85 p-4 shadow-[0_24px_60px_-30px_rgba(0,0,0,0.8)] backdrop-blur sm:p-6",
        className,
      )}
    >
      {children}
    </section>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
};

const VARIANTS = {
  primary:
    "bg-gradient-to-r from-pulse-400 to-sky-400 text-ink-950 shadow-[0_10px_30px_-12px_rgba(52,229,168,0.7)] hover:brightness-110 active:brightness-95",
  secondary: "border border-white/10 bg-white/[0.04] text-mist-50 hover:bg-white/[0.08]",
  ghost: "text-mist-200 hover:bg-white/[0.06] hover:text-mist-50",
  danger: "border border-rose-400/30 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20",
} as const;

const SIZES = {
  sm: "h-9 rounded-xl px-3 text-sm",
  md: "h-11 rounded-2xl px-4 text-sm",
  lg: "h-13 rounded-2xl px-5 text-base",
} as const;

export function Button({ variant = "primary", size = "md", loading, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      className={cx(
        "inline-flex select-none items-center justify-center gap-2 font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pulse-300/70 disabled:cursor-not-allowed disabled:opacity-50",
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
    >
      {loading ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : null}
      {children}
    </button>
  );
}

export function Pill({ tone = "neutral", className, children }: { tone?: "neutral" | "pulse" | "amber" | "rose" | "sky"; className?: string; children: ReactNode }) {
  const tones = {
    neutral: "border-white/10 bg-white/[0.04] text-mist-200",
    pulse: "border-pulse-400/30 bg-pulse-400/10 text-pulse-200",
    amber: "border-amber-300/30 bg-amber-300/10 text-amber-200",
    rose: "border-rose-400/30 bg-rose-400/10 text-rose-200",
    sky: "border-sky-400/30 bg-sky-400/10 text-sky-200",
  } as const;
  return (
    <span className={cx("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium", tones[tone], className)}>
      {children}
    </span>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  className,
  size = "md",
}: {
  options: { value: T; label: ReactNode }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cx("flex rounded-2xl border border-white/[0.07] bg-ink-950/60 p-1", className)}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={cx(
              "flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pulse-300/60",
              size === "sm" ? "h-8 px-2.5 text-xs" : "h-10 px-3 text-sm",
              active ? "bg-ink-700 text-mist-50 shadow-sm" : "text-mist-400 hover:text-mist-100",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Field({ label, hint, htmlFor, children, aside }: { label: string; hint?: ReactNode; htmlFor?: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={htmlFor} className="text-xs font-semibold uppercase tracking-wider text-mist-400">
          {label}
        </label>
        {aside}
      </div>
      {children}
      {hint ? <div className="text-xs leading-relaxed text-mist-400">{hint}</div> : null}
    </div>
  );
}

export const inputClass =
  "w-full rounded-2xl border border-white/10 bg-ink-950/70 px-4 py-3 text-base text-mist-50 placeholder:text-mist-500 outline-none transition focus:border-pulse-400/60 focus:ring-2 focus:ring-pulse-400/20";

export function useCopy(timeout = 1600) {
  const [copied, setCopied] = useState(false);
  const copy = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // Clipboard API blocked (e.g. insecure context): fall back to a hidden textarea.
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand("copy");
        } finally {
          ta.remove();
        }
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), timeout);
    },
    [timeout],
  );
  return { copied, copy };
}

export function CopyButton({
  text,
  label = "Copy",
  copiedLabel = "Copied",
  variant = "secondary",
  size = "sm",
  className,
  iconOnly,
}: {
  text: string;
  label?: string;
  copiedLabel?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
  iconOnly?: boolean;
}) {
  const { copied, copy } = useCopy();
  return (
    <Button
      variant={variant}
      size={size}
      className={cx(iconOnly && "w-9 px-0!", className)}
      onClick={() => void copy(text)}
      aria-label={iconOnly ? label : undefined}
      title={iconOnly ? label : undefined}
    >
      {copied ? <Check className="size-4 text-pulse-300" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      {iconOnly ? null : copied ? copiedLabel : label}
    </Button>
  );
}

export function CodeBlock({ code, label = "Copy command" }: { code: string; label?: string }) {
  return (
    <div className="group relative">
      <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-2xl border border-white/[0.07] bg-ink-950 p-3 pr-12 font-mono text-[12px] leading-relaxed text-mist-200">
        {code}
      </pre>
      <div className="absolute right-2 top-2">
        <CopyButton text={code} label={label} iconOnly />
      </div>
    </div>
  );
}

/** Accessible modal: bottom sheet on phones, centered dialog (or right drawer) on larger screens. */
export function Sheet({
  open,
  onClose,
  title,
  description,
  children,
  side = "center",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  side?: "center" | "right";
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    window.setTimeout(() => panelRef.current?.focus(), 0);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, [open, onClose]);

  if (!mounted || !open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center" role="presentation">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} aria-hidden />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx(
          "relative flex max-h-[92dvh] w-full flex-col overflow-hidden border border-white/10 bg-ink-900 shadow-2xl outline-none",
          side === "right"
            ? "rounded-t-3xl sm:fixed sm:inset-y-0 sm:right-0 sm:max-h-none sm:max-w-md sm:rounded-tr-none sm:rounded-bl-3xl"
            : "rounded-t-3xl sm:max-w-lg sm:rounded-3xl",
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.06] px-5 py-4">
          <div>
            <h2 id={titleId} className="text-base font-semibold text-mist-50">
              {title}
            </h2>
            {description ? <p className="mt-0.5 text-sm text-mist-400">{description}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="-mr-1 rounded-xl p-2 text-mist-400 hover:bg-white/5 hover:text-mist-50"
            aria-label="Close"
          >
            <X className="size-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-xl bg-white/[0.06]", className)} />;
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-2xl border border-white/[0.06] bg-ink-950/50 p-4">
      <p className="text-xs font-medium text-mist-400">{label}</p>
      <p className="tabular mt-1 text-2xl font-bold tracking-tight text-mist-50">{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-mist-500">{hint}</p> : null}
    </div>
  );
}
