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
        "rounded-[28px] border border-white/[0.07] bg-ink-900/85 p-4 shadow-[0_30px_80px_-40px_rgba(0,0,0,0.9)] backdrop-blur sm:p-6",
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
    "bg-gold text-ink-950 shadow-[0_12px_32px_-14px_rgba(226,176,68,0.75)] hover:brightness-110 hover:shadow-[0_16px_40px_-14px_rgba(226,176,68,0.9)] active:brightness-95",
  secondary: "border border-white/10 bg-white/[0.04] text-mist-50 hover:border-pulse-400/35 hover:bg-white/[0.08]",
  ghost: "text-mist-200 hover:bg-white/[0.06] hover:text-mist-50",
  danger: "border border-rose-400/30 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20",
} as const;

const SIZES = {
  sm: "h-9 rounded-full px-3.5 text-sm",
  md: "h-11 rounded-full px-5 text-sm",
  lg: "h-13 rounded-full px-6 text-base",
} as const;

export function Button({ variant = "primary", size = "md", loading, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      className={cx(
        "inline-flex select-none items-center justify-center gap-2 font-semibold transition duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pulse-300/70 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100",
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

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  label: string;
  tone?: "glass" | "gold" | "dark" | "light";
  size?: "sm" | "md" | "lg";
  children: ReactNode;
};

const ICON_TONES = {
  glass: "border border-white/10 bg-white/[0.05] text-mist-100 hover:border-pulse-400/40 hover:text-pulse-200",
  gold: "bg-gold text-ink-950 shadow-[0_10px_24px_-12px_rgba(226,176,68,0.8)] hover:brightness-110",
  dark: "border border-white/[0.08] bg-ink-950 text-mist-50 hover:border-pulse-400/40 hover:text-pulse-200",
  light: "bg-mist-50 text-ink-950 hover:bg-white",
} as const;

const ICON_SIZES = { sm: "size-9", md: "size-11", lg: "size-12" } as const;

/** Round icon-only button (the reference design's circles). `label` is its accessible name and tooltip. */
export function IconButton({ label, tone = "glass", size = "md", className, children, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      className={cx(
        "grid shrink-0 place-items-center rounded-full transition duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pulse-300/70 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40",
        ICON_TONES[tone],
        ICON_SIZES[size],
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Pill({ tone = "neutral", className, children }: { tone?: "neutral" | "pulse" | "amber" | "rose" | "sky"; className?: string; children: ReactNode }) {
  const tones = {
    neutral: "border-white/10 bg-white/[0.04] text-mist-200",
    pulse: "border-pulse-400/35 bg-pulse-400/10 text-pulse-200",
    amber: "border-ember-400/35 bg-ember-400/10 text-ember-200",
    rose: "border-rose-400/30 bg-rose-400/10 text-rose-200",
    sky: "border-bronze-300/30 bg-bronze-300/10 text-bronze-100",
  } as const;
  return (
    <span className={cx("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium", tones[tone], className)}>
      {children}
    </span>
  );
}

/** Row of filter pills (single choice). The active pill is solid gold. */
export function FilterPills<T extends string>({
  options,
  value,
  onChange,
  label,
  className,
}: {
  options: { value: T; label: ReactNode; count?: number }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cx("flex items-center gap-1.5", className)}>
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
              "inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-[13px] font-medium transition duration-300",
              active
                ? "bg-gold text-ink-950 shadow-[0_8px_22px_-12px_rgba(226,176,68,0.9)]"
                : "border border-white/[0.08] bg-white/[0.03] text-mist-300 hover:border-pulse-400/30 hover:text-mist-50",
            )}
          >
            {o.label}
            {o.count !== undefined ? (
              <span className={cx("tabular text-[11px]", active ? "text-ink-950/60" : "text-mist-500")}>{o.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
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
    <div role="radiogroup" aria-label={label} className={cx("flex rounded-full border border-white/[0.07] bg-ink-950/70 p-1", className)}>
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
              "flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-semibold transition duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pulse-300/60",
              size === "sm" ? "h-8 px-2.5 text-xs" : "h-10 px-3 text-sm",
              active ? "bg-pulse-400/[0.14] text-pulse-100 shadow-sm ring-1 ring-pulse-400/40" : "text-mist-400 hover:text-mist-100",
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
        <label htmlFor={htmlFor} className="text-[11px] font-semibold uppercase tracking-[0.14em] text-mist-400">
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
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} aria-hidden />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx(
          "gold-edge relative flex max-h-[92dvh] w-full animate-pop flex-col overflow-hidden border border-white/10 bg-ink-900 shadow-[0_40px_120px_-30px_rgba(0,0,0,1)] outline-none",
          side === "right"
            ? "rounded-t-[28px] sm:fixed sm:inset-y-0 sm:right-0 sm:max-h-none sm:max-w-md sm:rounded-tr-none sm:rounded-bl-[28px]"
            : "rounded-t-[28px] sm:max-w-lg sm:rounded-[28px]",
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.06] px-5 py-4">
          <div>
            <h2 id={titleId} className="text-lg font-semibold text-mist-50">
              {title}
            </h2>
            {description ? <p className="mt-0.5 text-sm text-mist-400">{description}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="-mr-1 grid size-9 shrink-0 place-items-center rounded-full border border-white/10 text-mist-300 transition hover:border-pulse-400/40 hover:text-pulse-200"
            aria-label="Close"
          >
            <X className="size-4" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cx(
        "animate-shimmer rounded-2xl bg-[linear-gradient(90deg,rgba(255,255,255,0.03)_0%,rgba(242,205,114,0.08)_50%,rgba(255,255,255,0.03)_100%)] bg-[length:200%_100%]",
        className,
      )}
    />
  );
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
