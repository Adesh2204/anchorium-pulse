"use client";

import { ArrowRight, Bot, Coins, HeartHandshake, Lock, Split as SplitIcon, Zap, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useUi } from "../providers";
import { FilterPills, cx } from "../ui";
import { SectionHeader, StepDots, useDashboard, useFlip, type ComposerTab } from "./shared";

type Category = "all" | "instant" | "escrow" | "group" | "guest" | "agents";

type Rail = {
  id: string;
  name: string;
  line: string;
  icon: LucideIcon;
  tags: string[];
  settles: ("Native" | "USDT")[];
  steps: number;
  cats: Exclude<Category, "all">[];
  go: { tab: ComposerTab } | { href: string } | { guide: true };
};

const RAILS: Rail[] = [
  {
    id: "pay",
    name: "Instant Pay",
    line: "Wallet to wallet in one transaction",
    icon: Zap,
    tags: ["₹ $ €", "Memo"],
    settles: ["Native", "USDT"],
    steps: 1,
    cats: ["instant", "agents"],
    go: { tab: "pay" },
  },
  {
    id: "escrow",
    name: "Smart Escrow",
    line: "Lock now, release when it's done",
    icon: Lock,
    tags: ["Deadline", "+1 trust"],
    settles: ["Native", "USDT"],
    steps: 2,
    cats: ["escrow"],
    go: { tab: "escrow" },
  },
  {
    id: "split",
    name: "Split Bill",
    line: "One link, 2 to 50 people pay a share",
    icon: SplitIcon,
    tags: ["Share link", "Auto-close"],
    settles: ["Native", "USDT"],
    steps: 2,
    cats: ["group"],
    go: { tab: "split" },
  },
  {
    id: "guest",
    name: "Guest Checkout",
    line: "No wallet: a verified peer sponsor pays",
    icon: HeartHandshake,
    tags: ["No wallet", "Escrow"],
    settles: ["USDT", "Native"],
    steps: 4,
    cats: ["escrow", "guest"],
    go: { href: "/checkout" },
  },
  {
    id: "agent",
    name: "AI Agent CLI",
    line: "baw preview, you say yes, then execute",
    icon: Bot,
    tags: ["SKILL.md", "Dev Mode"],
    settles: ["Native", "USDT"],
    steps: 6,
    cats: ["agents"],
    go: { guide: true },
  },
];

const FILTERS: { value: Category; label: string }[] = [
  { value: "all", label: "All" },
  { value: "instant", label: "Instant" },
  { value: "escrow", label: "Escrow" },
  { value: "group", label: "Group" },
  { value: "guest", label: "No wallet" },
  { value: "agents", label: "AI agents" },
];

function Equalizer() {
  return (
    <span className="flex h-6 items-end gap-[3px]" aria-hidden>
      {[0, 0.25, 0.5, 0.15, 0.35].map((d, i) => (
        <span key={i} className="h-full w-[3px] origin-bottom animate-eq rounded-full bg-pulse-300" style={{ animationDelay: `${d}s` }} />
      ))}
    </span>
  );
}

function RailCard({ rail, active, onOpen }: { rail: Rail; active: boolean; onOpen: () => void }) {
  const Icon = rail.icon;
  const muted = active ? "text-ink-950/60" : "text-mist-500";
  return (
    <li data-flip={rail.id} className="relative w-[214px] shrink-0 snap-start">
      <div
        className={cx(
          "bite-card flex h-full flex-col rounded-[26px] p-4 transition-colors duration-500",
          active ? "bg-gold text-ink-950" : "border border-white/[0.07] bg-ink-900/90 text-mist-50",
        )}
      >
        <button
          type="button"
          onClick={onOpen}
          className={cx(
            "group relative grid size-14 place-items-center overflow-hidden rounded-2xl transition duration-300 hover:scale-[1.04]",
            active ? "bg-ink-950" : "bg-gold text-ink-950 shadow-[0_10px_26px_-14px_rgba(226,176,68,0.9)]",
          )}
          aria-label={`Use ${rail.name}`}
          title={`Use ${rail.name}`}
        >
          {active ? <Equalizer /> : <Icon className="size-6 transition group-hover:scale-110" aria-hidden />}
        </button>
        <p className="mt-4 text-lg font-semibold leading-tight tracking-tight">{rail.name}</p>
        <p className={cx("mt-0.5 min-h-8 text-xs leading-snug", active ? "text-ink-950/70" : "text-mist-400")}>{rail.line}</p>
        <p className={cx("mt-3 text-[11px] font-medium", muted)}>Good for</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {rail.tags.map((t) => (
            <span
              key={t}
              className={cx("rounded-full px-2.5 py-1 text-[11px] font-medium", active ? "bg-ink-950/10 text-ink-950" : "bg-white/[0.06] text-mist-200")}
            >
              {t}
            </span>
          ))}
        </div>
        <div className="mt-auto flex items-end justify-between gap-2 pt-4">
          <div>
            <p className={cx("text-[11px] font-medium", muted)}>Settles in</p>
            <div className="mt-1.5 flex gap-1">
              {rail.settles.map((s) => {
                const S = s === "Native" ? Zap : Coins;
                return (
                  <span
                    key={s}
                    title={s}
                    className={cx("grid size-6 place-items-center rounded-md", active ? "bg-ink-950 text-pulse-300" : "bg-pulse-400/15 text-pulse-300")}
                  >
                    <S className="size-3.5" aria-hidden />
                    <span className="sr-only">{s}</span>
                  </span>
                );
              })}
            </div>
          </div>
          <div className="text-right">
            <p className={cx("text-[11px] font-medium", muted)}>Steps</p>
            <div className="mt-2">
              <StepDots steps={rail.steps} inverted={active} />
            </div>
          </div>
        </div>
      </div>
      <button
        type="button"
        onClick={onOpen}
        className={cx(
          "absolute right-[6px] top-[6px] grid size-10 place-items-center rounded-full border transition duration-300 hover:-rotate-45",
          active ? "border-pulse-400/50 bg-ink-950 text-pulse-200" : "border-white/[0.08] bg-ink-900 text-mist-100 hover:border-pulse-400/50 hover:text-pulse-200",
        )}
        aria-label={`Open ${rail.name}`}
        title={`Open ${rail.name}`}
      >
        <ArrowRight className="size-4" aria-hidden />
      </button>
    </li>
  );
}

/** Ways to pay, as cards: filter, search, and open any of them in one tap. */
export function PaymentRails() {
  const { tab, select } = useDashboard();
  const { openGuide } = useUi();
  const router = useRouter();
  const [cat, setCat] = useState<Category>("all");
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return RAILS.filter((r) => (cat === "all" || r.cats.includes(cat)) && (!q || `${r.name} ${r.line} ${r.tags.join(" ")}`.toLowerCase().includes(q)));
  }, [cat, query]);
  const listRef = useFlip<HTMLUListElement>(shown.map((r) => r.id).join());

  function open(rail: Rail) {
    if ("tab" in rail.go) select(rail.go.tab, { scroll: true, announce: true });
    else if ("href" in rail.go) router.push(rail.go.href);
    else openGuide();
  }

  return (
    <section aria-labelledby="rails-title" className="min-w-0 space-y-4">
      <SectionHeader
        id="rails-title"
        title="Payment rails"
        countLabel={`${shown.length} rail${shown.length === 1 ? "" : "s"}`}
        search={query}
        onSearch={setQuery}
        onReset={() => {
          setCat("all");
          setQuery("");
        }}
        resetDisabled={cat === "all" && !query}
      >
        <FilterPills label="Filter payment rails" value={cat} onChange={setCat} options={FILTERS} />
      </SectionHeader>
      {shown.length ? (
        <ul ref={listRef} className="edge-fade scrollbar-none -mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-2 pt-1">
          {shown.map((r) => (
            <RailCard key={r.id} rail={r} active={"tab" in r.go && r.go.tab === tab} onOpen={() => open(r)} />
          ))}
        </ul>
      ) : (
        <p className="rounded-[26px] border border-dashed border-white/10 p-8 text-center text-sm text-mist-400">
          No rail matches “{query}”. <button type="button" className="font-semibold text-pulse-300 hover:text-pulse-200" onClick={() => setQuery("")}>Clear search</button>
        </p>
      )}
    </section>
  );
}
