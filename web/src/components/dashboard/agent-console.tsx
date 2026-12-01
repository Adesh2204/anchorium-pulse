"use client";

import { Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { shortAddress } from "@/lib/format";
import { useApp } from "../app-context";
import { useUi } from "../providers";
import { cx } from "../ui";
import { usePrefersReducedMotion } from "./shared";

const STEPS = ["Ask", "Quote", "Encode", "Preview", "Execute", "Receipt"] as const;

type Line = { kind: "you" | "agent" | "cmd" | "out"; text: string; step: number };

/** The documented SKILL.md flow as a terminal session, with placeholders only. No wallet, chain or real person is involved. */
function script(hub: string): Line[] {
  return [
    { kind: "you", text: "Pay <their-name>.ai ₹<amount> for <note>.", step: 0 },
    { kind: "agent", text: "Loading the Anchorium Pulse skill. Checking Developer Mode first.", step: 0 },
    { kind: "cmd", text: "baw wallet settings --json", step: 0 },
    { kind: "out", text: "devMode.enabled: true", step: 0 },
    { kind: "cmd", text: 'curl -s "$APP/api/quote?action=pay&fiat=INR&amount=<amount>&recipient=<their-name>.ai&token=NATIVE"', step: 1 },
    { kind: "out", text: "recipient <their-name>.ai · verified Agent ID · active", step: 1 },
    { kind: "out", text: "₹<amount> ≈ $<usd> at the live rate", step: 1 },
    { kind: "agent", text: "The quote came back with the exact payInstant calldata.", step: 2 },
    { kind: "cmd", text: `baw contract-call preview --to ${hub} --value … --inputData 0x… --json`, step: 3 },
    { kind: "out", text: "ok · requestId <id>", step: 3 },
    { kind: "agent", text: "Preview checks out: ₹<amount> to <their-name>.ai, final once sent. Reply yes to pay.", step: 3 },
    { kind: "you", text: "yes", step: 4 },
    { kind: "cmd", text: "baw contract-call execute --requestId <id> --json", step: 4 },
    { kind: "out", text: "PaymentSent · tx <tx-hash>", step: 4 },
    { kind: "agent", text: "Paid. Your receipt is at /receipt?tx=<tx-hash>", step: 5 },
  ];
}

const TYPE_MS: Record<Line["kind"], number> = { you: 30, agent: 11, cmd: 14, out: 0 };
const PAUSE_MS: Record<Line["kind"], number> = { you: 550, agent: 750, cmd: 400, out: 300 };

function LineView({ line, text, caret }: { line: Line; text: string; caret: boolean }) {
  const prefix = { you: "you", agent: "agent", cmd: "$", out: "" }[line.kind];
  return (
    <p className="grid grid-cols-[3.25rem_minmax(0,1fr)] gap-x-2">
      <span className={cx("select-none text-right", line.kind === "cmd" ? "text-pulse-400" : "text-mist-500")}>{prefix}</span>
      <span
        className={cx(
          "break-words",
          line.kind === "you" && "text-mist-50",
          line.kind === "agent" && "text-pulse-200",
          line.kind === "cmd" && "text-mist-100",
          line.kind === "out" && "text-mist-400",
        )}
      >
        {text}
        {caret ? <span className="ml-px inline-block h-[1.05em] w-[0.5em] translate-y-[0.15em] animate-blink bg-mist-300" aria-hidden /> : null}
      </span>
    </p>
  );
}

/**
 * "Agent session": the agent payment flow from SKILL.md, typed out as a terminal transcript, with the six steps
 * underneath. Pauses off-screen and in hidden tabs; under reduced motion the whole transcript shows at once.
 */
export function AgentConsole({ className }: { className?: string }) {
  const { cfg } = useApp();
  const { openGuide } = useUi();
  const reduced = usePrefersReducedMotion();
  const lines = useMemo(() => script(cfg.hub ? shortAddress(cfg.hub) : "$HUB"), [cfg.hub]);
  const ref = useRef<HTMLElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const [onScreen, setOnScreen] = useState(true);
  const [tabVisible, setTabVisible] = useState(true);
  const [paused, setPaused] = useState(false);
  const [line, setLine] = useState(0);
  const [chars, setChars] = useState(0);
  const running = onScreen && tabVisible && !paused && !reduced;
  const done = reduced || line >= lines.length;
  const current = lines[Math.min(line, lines.length - 1)];
  const step = done ? STEPS.length - 1 : current.step;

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
    if (line >= lines.length) {
      const t = window.setTimeout(() => {
        setLine(0);
        setChars(0);
      }, 6000);
      return () => window.clearTimeout(t);
    }
    const l = lines[line];
    if (TYPE_MS[l.kind] && chars < l.text.length) {
      const t = window.setTimeout(() => setChars((c) => c + 1), TYPE_MS[l.kind]);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(() => {
      setLine((n) => n + 1);
      setChars(0);
    }, PAUSE_MS[l.kind]);
    return () => window.clearTimeout(t);
  }, [running, line, chars, lines]);

  // Keep the newest line in view, like a terminal (scrolls the transcript box only, never the page).
  useEffect(() => {
    const el = screen.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [line, chars]);

  const visible = done ? lines : lines.slice(0, line + 1);
  const replay = () => {
    setLine(0);
    setChars(0);
    setPaused(false);
  };

  return (
    <section ref={ref} aria-labelledby="agent-console-title" className={cx("rounded-2xl border border-white/[0.08] bg-ink-900", className)}>
      <div className="flex items-start justify-between gap-3 px-4 pt-4 sm:px-5">
        <div className="min-w-0">
          <h2 id="agent-console-title" className="text-lg font-semibold text-mist-50">
            Agent session
          </h2>
          <p className="mt-0.5 text-[13px] text-mist-400">Example of an AI agent paying with the baw CLI (placeholders, not a real payment)</p>
        </div>
        {reduced ? null : (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => (done ? replay() : setPaused((p) => !p))}
              aria-label={done ? "Replay the session" : paused ? "Resume the session" : "Pause the session"}
              title={done ? "Replay" : paused ? "Resume" : "Pause"}
              className="grid size-8 place-items-center rounded-lg text-mist-400 transition-colors hover:bg-white/[0.06] hover:text-mist-50"
            >
              {done ? <RotateCcw className="size-4" aria-hidden /> : paused ? <Play className="size-4" aria-hidden /> : <Pause className="size-4" aria-hidden />}
            </button>
            {done ? null : (
              <button
                type="button"
                onClick={replay}
                aria-label="Replay from the start"
                title="Replay"
                className="grid size-8 place-items-center rounded-lg text-mist-400 transition-colors hover:bg-white/[0.06] hover:text-mist-50"
              >
                <RotateCcw className="size-4" aria-hidden />
              </button>
            )}
          </div>
        )}
      </div>

      <div
        ref={screen}
        className="scrollbar-none mx-4 mt-4 h-56 overflow-y-auto rounded-xl border border-white/[0.06] bg-ink-950 px-3 py-3 font-mono text-[12px] leading-[1.65] sm:mx-5 sm:h-64"
        role="log"
        aria-label="Agent transcript"
        aria-live="off"
      >
        <div className="space-y-1">
          {visible.map((l, i) => {
            const typing = !done && i === line;
            const text = typing && TYPE_MS[l.kind] ? l.text.slice(0, chars) : l.text;
            return <LineView key={i} line={l} text={text} caret={typing && running && TYPE_MS[l.kind] > 0} />;
          })}
        </div>
      </div>

      <ol className="grid grid-cols-6 gap-1.5 px-4 pb-4 pt-4 sm:px-5" aria-label="Agent steps">
        {STEPS.map((s, i) => (
          <li key={s} className="min-w-0" aria-current={i === step ? "step" : undefined}>
            <span className={cx("block h-0.5 rounded-full transition-colors duration-300", i <= step ? "bg-pulse-400" : "bg-white/[0.08]")} aria-hidden />
            <span className={cx("mt-1.5 block truncate text-[11px]", i === step ? "font-medium text-mist-50" : "text-mist-500")}>{s}</span>
          </li>
        ))}
      </ol>

      <div className="flex items-center justify-between gap-3 border-t border-white/[0.06] px-4 py-3 text-[13px] sm:px-5">
        <span className="text-mist-500">Preview first. Nothing executes without a yes.</span>
        <button type="button" onClick={openGuide} className="shrink-0 font-medium text-pulse-300 hover:text-pulse-200">
          Agent guide
        </button>
      </div>
    </section>
  );
}
