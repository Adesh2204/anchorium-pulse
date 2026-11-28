"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { isCoin } from "@/lib/coins";
import { isFiat, type Fiat } from "@/lib/fiat";
import type { TokenKind } from "@/lib/hub-calls";

type Prefs = { fiat: Fiat; asset: TokenKind };
type PrefsValue = Prefs & { setFiat: (f: Fiat) => void; setAsset: (a: TokenKind) => void };

const KEY = "anchorium-pulse.prefs";
const DEFAULTS: Prefs = { fiat: "INR", asset: "NATIVE" };
const PrefsContext = createContext<PrefsValue | null>(null);

/** Display preferences (fiat label, settlement coin). Per-browser convenience only. */
export function PrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>(DEFAULTS);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<Prefs>;
      setPrefs({
        fiat: isFiat(parsed.fiat) ? parsed.fiat : DEFAULTS.fiat,
        asset: isCoin(parsed.asset) ? parsed.asset : DEFAULTS.asset,
      });
    } catch {
      /* storage unavailable */
    }
  }, []);

  const update = useCallback((next: Partial<Prefs>) => {
    setPrefs((prev) => {
      const merged = { ...prev, ...next };
      try {
        window.localStorage.setItem(KEY, JSON.stringify(merged));
      } catch {
        /* storage unavailable */
      }
      return merged;
    });
  }, []);

  const value = useMemo<PrefsValue>(
    () => ({ ...prefs, setFiat: (fiat) => update({ fiat }), setAsset: (asset) => update({ asset }) }),
    [prefs, update],
  );
  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs(): PrefsValue {
  const value = useContext(PrefsContext);
  if (!value) throw new Error("usePrefs must be used inside <PrefsProvider>");
  return value;
}
