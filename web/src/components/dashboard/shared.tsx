"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

export type ComposerTab = "pay" | "escrow" | "split";

export const TAB_LABEL: Record<ComposerTab, string> = { pay: "Instant Pay", escrow: "Smart Escrow", split: "Split Bill" };

type DashboardState = { tab: ComposerTab; select: (tab: ComposerTab, opts?: { scroll?: boolean; announce?: boolean }) => void };

export const DashboardContext = createContext<DashboardState | null>(null);

export function useDashboard(): DashboardState {
  const value = useContext(DashboardContext);
  if (!value) throw new Error("useDashboard must be used inside the dashboard");
  return value;
}

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return reduced;
}

const easeOutCubic = (k: number) => 1 - (1 - k) ** 3;

/** Rolls a number toward `target` (ease-out, ~0.9 s); jumps straight there under reduced motion. */
export function useCountUp(target: number | null, duration = 900): number | null {
  const [value, setValue] = useState<number | null>(target);
  const from = useRef<number | null>(null);
  useEffect(() => {
    if (target === null) {
      setValue(null);
      return;
    }
    const start = from.current ?? 0;
    from.current = target;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || start === target) {
      setValue(target);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / duration);
      setValue(start + (target - start) * easeOutCubic(k));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return value;
}

/** Section heading with an optional one-line caption and controls on the right. */
export function SectionHeader({ id, title, caption, aside }: { id: string; title: string; caption?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h2 id={id} className="text-xl font-semibold text-mist-50">
          {title}
        </h2>
        {caption ? <p className="mt-1 text-sm text-mist-400">{caption}</p> : null}
      </div>
      {aside ? <div className="scrollbar-none -mx-4 max-w-[calc(100%+2rem)] overflow-x-auto px-4 sm:mx-0 sm:max-w-full sm:px-0">{aside}</div> : null}
    </div>
  );
}
