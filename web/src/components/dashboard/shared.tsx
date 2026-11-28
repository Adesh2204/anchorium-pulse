"use client";

import { RotateCcw, Search, X } from "lucide-react";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "../ui";

export type ComposerTab = "pay" | "escrow" | "split";

export const TAB_LABEL: Record<ComposerTab, string> = { pay: "Instant Pay", escrow: "Smart Escrow", split: "Split Bill" };

type DashboardState = { tab: ComposerTab; select: (tab: ComposerTab, opts?: { scroll?: boolean; announce?: boolean }) => void };

export const DashboardContext = createContext<DashboardState | null>(null);

export function useDashboard(): DashboardState {
  const value = useContext(DashboardContext);
  if (!value) throw new Error("useDashboard must be used inside the dashboard");
  return value;
}

const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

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

/**
 * FLIP for a list: children marked `data-flip="key"` glide from their old spot to the new one whenever `dep`
 * changes (filters, sorting); newcomers fade up out of a blur. Positions are measured relative to the container,
 * so page scrolling between changes never causes a jump.
 */
export function useFlip<T extends HTMLElement>(dep: unknown) {
  const ref = useRef<T>(null);
  const last = useRef(new Map<string, { x: number; y: number }>());
  useIsoLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const base = root.getBoundingClientRect();
    const next = new Map<string, { x: number; y: number }>();
    root.querySelectorAll<HTMLElement>("[data-flip]").forEach((el) => {
      const key = el.dataset.flip ?? "";
      const r = el.getBoundingClientRect();
      const pos = { x: r.left - base.left + root.scrollLeft, y: r.top - base.top + root.scrollTop };
      next.set(key, pos);
      if (reduce || typeof el.animate !== "function") return;
      const prev = last.current.get(key);
      if (prev) {
        const dx = prev.x - pos.x;
        const dy = prev.y - pos.y;
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 560, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
        }
      } else if (last.current.size) {
        el.animate(
          [
            { opacity: 0, transform: "translateY(14px) scale(0.94)", filter: "blur(8px)" },
            { opacity: 1, transform: "none", filter: "blur(0px)" },
          ],
          { duration: 520, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
        );
      }
    });
    last.current = next;
  }, [dep]);
  return ref;
}

const easeOutCubic = (k: number) => 1 - (1 - k) ** 3;

/** Rolls a number toward `target` (ease-out, ~1.1 s); jumps straight there under reduced motion. */
export function useCountUp(target: number | null, duration = 1100): number | null {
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

/** Section title row from the reference: title, underlined count, search + reset, then the filter pills. */
export function SectionHeader({
  id,
  title,
  countLabel,
  search,
  onSearch,
  onReset,
  resetDisabled,
  children,
}: {
  id: string;
  title: string;
  countLabel: string;
  search?: string;
  onSearch?: (v: string) => void;
  onReset?: () => void;
  resetDisabled?: boolean;
  children?: ReactNode;
}) {
  const [searching, setSearching] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (searching) input.current?.focus();
  }, [searching]);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <div className="flex items-baseline gap-3">
        <h2 id={id} className="text-[22px] font-semibold tracking-tight text-mist-50 sm:text-2xl">
          {title}
        </h2>
        <span className="tabular whitespace-nowrap text-xs text-mist-400 underline decoration-mist-600 underline-offset-4">{countLabel}</span>
      </div>
      {onSearch ? (
        <div className="flex items-center gap-1.5">
          <div
            className={cx(
              "flex h-9 items-center overflow-hidden rounded-full border transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]",
              searching ? "w-48 border-pulse-400/40 bg-ink-950 pl-3" : "w-9 border-white/[0.08] bg-white/[0.03]",
            )}
          >
            {searching ? (
              <>
                <Search className="size-4 shrink-0 text-pulse-300" aria-hidden />
                <input
                  ref={input}
                  value={search ?? ""}
                  onChange={(e) => onSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      onSearch("");
                      setSearching(false);
                    }
                  }}
                  placeholder={`Search ${title.toLowerCase()}`}
                  aria-label={`Search ${title.toLowerCase()}`}
                  className="h-full w-full min-w-0 bg-transparent px-2 text-sm text-mist-50 outline-none placeholder:text-mist-500"
                />
                <button
                  type="button"
                  onClick={() => {
                    onSearch("");
                    setSearching(false);
                  }}
                  className="grid size-9 shrink-0 place-items-center text-mist-400 hover:text-mist-50"
                  aria-label="Close search"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setSearching(true)}
                className="grid size-9 shrink-0 place-items-center text-mist-200 hover:text-pulse-200"
                aria-label={`Search ${title.toLowerCase()}`}
                title="Search"
              >
                <Search className="size-4" aria-hidden />
              </button>
            )}
          </div>
          {onReset ? (
            <button
              type="button"
              onClick={() => {
                onReset();
                setSearching(false);
              }}
              disabled={resetDisabled}
              className="grid size-9 place-items-center rounded-full border border-white/[0.08] bg-white/[0.03] text-mist-200 transition hover:text-pulse-200 disabled:opacity-35"
              aria-label="Reset filters"
              title="Reset filters"
            >
              <RotateCcw className="size-4" aria-hidden />
            </button>
          ) : null}
        </div>
      ) : null}
      {children ? (
        <div className="scrollbar-none -mx-4 w-[calc(100%+2rem)] overflow-x-auto px-4 py-1 sm:mx-0 sm:w-auto sm:min-w-0 sm:max-w-full sm:px-0">{children}</div>
      ) : null}
    </div>
  );
}

/** Steps as dots (filled = this rail's step count out of `max`). */
export function StepDots({ steps, max = 6, inverted }: { steps: number; max?: number; inverted?: boolean }) {
  return (
    <span className="flex items-center gap-1" aria-label={`${steps} step${steps === 1 ? "" : "s"}`}>
      {Array.from({ length: max }, (_, i) => (
        <span
          key={i}
          className={cx(
            "size-2.5 rounded-full",
            i < steps ? (inverted ? "bg-ink-950" : "bg-pulse-400") : inverted ? "bg-ink-950/20" : "bg-white/[0.12]",
          )}
        />
      ))}
    </span>
  );
}
