"use client";

import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { cx } from "./ui";

type ToastKind = "success" | "error" | "info";
type Toast = { id: number; kind: ToastKind; title: string; body?: string };
type ToastFn = (t: Omit<Toast, "id">) => void;

const ToastContext = createContext<ToastFn | null>(null);

const ICONS = { success: CircleCheck, error: CircleAlert, info: Info } as const;
const TONES: Record<ToastKind, string> = {
  success: "text-pulse-300",
  error: "text-rose-300",
  info: "text-mist-300",
};

/** Bottom-center toasts: a dark card with an icon in the status color. */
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
        className="pointer-events-none fixed inset-x-0 bottom-[calc(5rem_+_env(safe-area-inset-bottom))] z-[70] flex flex-col items-center gap-2 px-4 lg:bottom-6"
      >
        {toasts.map((t) => {
          const Icon = ICONS[t.kind];
          return (
            <div
              key={t.id}
              role={t.kind === "error" ? "alert" : "status"}
              className="pointer-events-auto flex w-fit max-w-[min(28rem,100%)] animate-toast-in items-start gap-3 rounded-xl border border-white/10 bg-ink-800 py-3 pl-3.5 pr-2 shadow-float"
            >
              <Icon className={cx("mt-px size-[18px] shrink-0", TONES[t.kind])} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-mist-50">{t.title}</p>
                {t.body ? <p className="mt-0.5 break-words text-[13px] leading-snug text-mist-400">{t.body}</p> : null}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="-my-1 grid size-7 shrink-0 place-items-center rounded-md text-mist-500 transition-colors hover:bg-white/[0.06] hover:text-mist-50"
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
