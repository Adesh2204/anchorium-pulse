"use client";

import { Check, Info, X } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { cx } from "./ui";

type ToastKind = "success" | "error" | "info";
type Toast = { id: number; kind: ToastKind; title: string; body?: string };
type ToastFn = (t: Omit<Toast, "id">) => void;

const ToastContext = createContext<ToastFn | null>(null);

const ICONS = { success: Check, error: X, info: Info } as const;
const DISCS: Record<ToastKind, string> = {
  success: "bg-gold text-ink-950",
  error: "bg-rose-500 text-white",
  info: "bg-mist-50 text-ink-950",
};

/** Bottom-center pill toasts: a black capsule with a status disc (gold = done). */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), []);
  const push = useCallback<ToastFn>(
    (t) => {
      const id = nextId.current++;
      setToasts((all) => [...all.slice(-3), { ...t, id }]);
      window.setTimeout(() => dismiss(id), t.kind === "error" ? 7000 : 4500);
    },
    [dismiss],
  );
  const value = useMemo(() => push, [push]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-[calc(5.75rem_+_env(safe-area-inset-bottom))] z-[70] flex flex-col items-center gap-2 px-4 lg:bottom-6"
      >
        {toasts.map((t) => {
          const Icon = ICONS[t.kind];
          return (
            <div
              key={t.id}
              role={t.kind === "error" ? "alert" : "status"}
              className={cx(
                "pointer-events-auto flex w-fit max-w-[min(30rem,100%)] animate-toast-in items-center gap-3 border border-white/10 bg-ink-950/95 py-2 pl-2 pr-2.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.95)] backdrop-blur-xl",
                t.body ? "rounded-[26px]" : "rounded-full",
              )}
            >
              <span className={cx("grid size-8 shrink-0 place-items-center self-start rounded-full", DISCS[t.kind])}>
                <Icon className="size-4" strokeWidth={2.6} aria-hidden />
              </span>
              <div className="min-w-0 flex-1 py-1">
                <p className="text-sm font-medium text-mist-50">{t.title}</p>
                {t.body ? <p className="mt-0.5 break-words text-[13px] leading-snug text-mist-400">{t.body}</p> : null}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="grid size-7 shrink-0 place-items-center self-start rounded-full text-mist-500 transition hover:bg-white/5 hover:text-mist-50"
                aria-label="Dismiss notification"
              >
                <X className="size-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastFn {
  const value = useContext(ToastContext);
  if (!value) throw new Error("useToast must be used inside <ToastProvider>");
  return value;
}
