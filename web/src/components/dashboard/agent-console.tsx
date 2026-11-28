"use client";

import { BadgeCheck, Bot, Captions, CaptionsOff, RotateCcw, SkipForward, Terminal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useUi } from "../providers";
import { cx } from "../ui";
import { usePrefersReducedMotion } from "./shared";

const STEPS = ["Ask", "Quote", "Encode", "Preview", "Execute", "Receipt"] as const;

/** A scripted demo of the agent flow from SKILL.md (no wallet or chain involved). */
const SCRIPT: { who: "You" | "Agent"; text: string; step: number }[] = [
  { who: "You", text: "Pay chai.ai ₹50 for chai.", step: 0 },
  { who: "Agent", text: "Loading the Anchorium Pulse skill. Developer Mode is on.", step: 0 },
  { who: "Agent", text: "chai.ai is opted in and verified. Quoting ₹50 at the live rate.", step: 1 },
  { who: "Agent", text: "Encoded the exact payInstant call for the hub.", step: 2 },
  { who: "Agent", text: "baw contract-call preview checks out: ₹50 to chai.ai. Pay now?", step: 3 },
  { who: "You", text: "Yes, pay it.", step: 4 },
  { who: "Agent", text: "Executed. PaymentSent is on-chain and your receipt card is ready.", step: 5 },
];

const BARS = [0.42, 0.7, 0.55, 0.9, 0.62, 1, 0.74, 0.88, 0.58, 0.8, 0.5, 0.68, 0.46];

function mmss(total: number): string {
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/**
 * "Agent session": the AI agent payment flow told as a live call, with captions that type out, a talking orb and
 * the six steps underneath. Pauses off-screen and in hidden tabs; under reduced motion it waits for "Next line".
 */
export function AgentConsole({ className }: { className?: string }) {
  const { openGuide } = useUi();
  const reduced = usePrefersReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const [onScreen, setOnScreen] = useState(true);
  const [tabVisible, setTabVisible] = useState(true);
  const [line, setLine] = useState(0);
  const [chars, setChars] = useState(0);
  const [captions, setCaptions] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const running = onScreen && tabVisible;
  const current = SCRIPT[line];
  const typing = chars < current.text.length;

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting), { threshold: 0.15 });
    io.observe(el);
    const onVis = () => setTabVisible(document.visibilityState === "visible");
    onVis();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => window.clearInterval(t);
  }, [running]);

  useEffect(() => {
    if (reduced) {
      setChars(SCRIPT[line].text.length);
      return;
    }
    if (!running) return;
    if (chars < SCRIPT[line].text.length) {
      const t = window.setTimeout(() => setChars((c) => c + 1), SCRIPT[line].who === "You" ? 42 : 24);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(
      () => {
        setLine((l) => (l + 1) % SCRIPT.length);
        setChars(0);
      },
      line === SCRIPT.length - 1 ? 3600 : 1700,
    );
    return () => window.clearTimeout(t);
  }, [line, chars, running, reduced]);

  const next = () => {
    setLine((l) => (l + 1) % SCRIPT.length);
    setChars(0);
  };
  const replay = () => {
    setLine(0);
    setChars(0);
  };
  const speaking = current.who === "Agent" && typing && running && !reduced;

  return (
    <section
      ref={ref}
      aria-labelledby="agent-console-title"
      className={cx("overflow-hidden rounded-[30px] border border-white/[0.07] bg-ink-900/90", className)}
    >
      <div className="relative aspect-[4/3] overflow-hidden sm:aspect-[16/11]">
        <div
          className="absolute inset-0 bg-[radial-gradient(60%_55%_at_50%_45%,rgba(226,176,68,0.22),transparent_70%),linear-gradient(rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[size:100%_100%,28px_28px,28px_28px]"
          aria-hidden
        />

        <div className="absolute inset-0 grid place-items-center" aria-hidden>
          <div className="relative grid aspect-square w-[30%] max-w-36 place-items-center">
            <span className={cx("absolute inset-[-28%] rounded-full border border-pulse-400/15", speaking && "animate-ping-slow")} />
            <span className="absolute inset-[-14%] rounded-full border border-pulse-400/25" />
            <span className="absolute inset-0 rounded-full bg-gold shadow-[0_0_60px_-6px_rgba(226,176,68,0.7)]" />
            <span className="relative flex h-[38%] items-center gap-[3px]">
              {BARS.map((h, i) => (
                <span
                  key={i}
                  className="w-[3px] origin-center animate-eq rounded-full bg-ink-950"
                  style={{
                    height: `${Math.round(h * 100)}%`,
                    animationDelay: `${(i % 5) * 0.12}s`,
                    animationPlayState: speaking ? "running" : "paused",
                  }}
                />
              ))}
            </span>
          </div>
        </div>

        <div className="absolute inset-x-3 top-3 flex items-center gap-2">
          <span className="flex h-9 items-center gap-2 rounded-full bg-ink-950/75 px-3 text-xs font-semibold text-mist-100 backdrop-blur">
            <span className="relative flex size-2" aria-hidden>
              <span className={cx("absolute inline-flex size-full rounded-full bg-pulse-400", running && "animate-ping-slow")} />
              <span className="relative inline-flex size-2 rounded-full bg-pulse-400" />
            </span>
            <span className="tabular">{mmss(elapsed)}</span>
          </span>
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCaptions((v) => !v)}
              aria-pressed={!captions}
              aria-label={captions ? "Hide captions" : "Show captions"}
              title={captions ? "Hide captions" : "Show captions"}
              className={cx(
                "grid size-9 place-items-center rounded-full backdrop-blur transition",
                captions ? "bg-ink-950/75 text-mist-100 hover:text-pulse-200" : "bg-mist-50 text-ink-950 ring-4 ring-pulse-400/30",
              )}
            >
              {captions ? <Captions className="size-4" aria-hidden /> : <CaptionsOff className="size-4" aria-hidden />}
            </button>
            <button
              type="button"
              onClick={next}
              aria-label="Next line"
              title="Next line"
              className="grid size-9 place-items-center rounded-full bg-ink-950/75 text-mist-100 backdrop-blur transition hover:text-pulse-200"
            >
              <SkipForward className="size-4" aria-hidden />
            </button>
            <button
              type="button"
              onClick={replay}
              aria-label="Replay from the start"
              title="Replay"
              className="grid size-9 place-items-center rounded-full bg-ink-950/75 text-mist-100 backdrop-blur transition hover:text-pulse-200"
            >
              <RotateCcw className="size-4" aria-hidden />
            </button>
            <button
              type="button"
              onClick={openGuide}
              aria-label="Open the AI Agent CLI guide"
              title="Open the AI Agent CLI guide"
              className="grid size-9 place-items-center rounded-full bg-gold text-ink-950 transition hover:brightness-110"
            >
              <Terminal className="size-4" aria-hidden />
            </button>
          </div>
        </div>

        {!captions ? (
          <span className="absolute left-1/2 top-[64%] -translate-x-1/2 animate-pop whitespace-nowrap rounded-full bg-ink-950/80 px-3 py-1.5 text-xs font-medium text-mist-200 backdrop-blur">
            Captions off
          </span>
        ) : null}

        {captions ? (
          <p className="absolute bottom-3 left-3 right-[104px] rounded-2xl bg-ink-950/75 px-3 py-2 text-[13px] leading-snug text-mist-100 backdrop-blur sm:right-[118px]">
            <b className={cx("font-semibold", current.who === "Agent" ? "text-pulse-300" : "text-bronze-200")}>{current.who}:</b>{" "}
            {current.text.slice(0, chars)}
            {typing && !reduced ? <span className="ml-0.5 inline-block h-3.5 w-[2px] translate-y-0.5 animate-blink bg-pulse-300" aria-hidden /> : null}
          </p>
        ) : null}

        <div className="absolute bottom-3 right-3 flex w-[92px] flex-col items-center gap-1 rounded-2xl border border-white/10 bg-ink-950/80 p-2 text-center backdrop-blur sm:w-[106px]">
          <span className="grid size-9 place-items-center rounded-full bg-gold text-sm font-bold text-ink-950" aria-hidden>
            c
          </span>
          <span className="flex items-center gap-1 text-[11px] font-semibold text-mist-50">
            chai.ai <BadgeCheck className="size-3 text-pulse-300" aria-hidden />
          </span>
          <span className="text-[10px] text-mist-500">Payee</span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 px-4 pt-3">
        <h2 id="agent-console-title" className="flex items-center gap-2 text-sm font-semibold text-mist-50">
          <Bot className="size-4 text-pulse-300" aria-hidden /> Agent session
        </h2>
        <span className="text-[11px] text-mist-500">Demo · an AI agent pays chai.ai ₹50</span>
      </div>
      <ol className="grid grid-cols-6 gap-1.5 px-4 pb-4 pt-3" aria-label="Agent steps">
        {STEPS.map((s, i) => (
          <li key={s} className="min-w-0">
            <span
              className={cx(
                "block h-1 rounded-full transition-colors duration-500",
                i < current.step ? "bg-pulse-400/70" : i === current.step ? "bg-gold" : "bg-white/[0.08]",
              )}
              aria-hidden
            />
            <span className={cx("mt-1.5 block truncate text-[10.5px] font-medium", i === current.step ? "text-pulse-200" : "text-mist-500")}>
              {s}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
