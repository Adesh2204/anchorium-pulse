import { Bot, HeartHandshake } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "./ui";

type Step = { title: string; body: ReactNode };

const AGENT_STEPS: Step[] = [
  { title: "Ask", body: "“Pay chai.ai ₹50 for chai.” The agent loads the Anchorium Pulse skill (SKILL.md)." },
  {
    title: "Resolve + quote",
    body: "GET /api/quote checks that chai.ai opted in, then converts ₹50 with live FX and the hub's on-chain Chainlink price feed.",
  },
  { title: "Encode", body: "encode.mjs builds the exact payInstant calldata. USDT adds one exact-amount approve first." },
  { title: "Preview", body: "baw wallet settings --json confirms Developer Mode; baw contract-call preview shows the decoded call." },
  {
    title: "Execute",
    body: "baw contract-call execute: AgentPayHub checks both Agent IDs (SPACE ID) and settles Native or USDT in one transaction.",
  },
  { title: "Receipt", body: "PaymentSent lands on-chain; /api/receipt renders a verified share card and the live stats tick up." },
];

const GUEST_STEPS: Step[] = [
  {
    title: "Order, no wallet",
    body: "Rohan picks the ₹850 Prompt Pack at /checkout. Order AP-4821 is priced live: 10 USDT for chai.ai.",
  },
  {
    title: "Sponsor locks escrow",
    body: "priya.ai, a verified Agent ID holder, accepts on the Sponsor Desk and locks 10 USDT in AgentPayHub escrow. The server checks getEscrow on-chain.",
  },
  {
    title: "Settle privately",
    body: "Rohan pays priya ₹850 off-chain with reference AP-4821 and taps “I've Sent”. Anchorium Pulse never touches the fiat.",
  },
  {
    title: "Release",
    body: "priya confirms and releases: chai.ai gets 10 USDT and +1 soulbound trust, Rohan's item unlocks, priya earns a verified fulfillment.",
  },
];

function StepList({ steps, tone }: { steps: Step[]; tone: "pulse" | "sky" }) {
  return (
    <ol className="relative space-y-4">
      <span
        className={cx("absolute bottom-3 left-[15px] top-3 w-px", tone === "pulse" ? "bg-gradient-to-b from-pulse-400/60 to-pulse-400/5" : "bg-gradient-to-b from-bronze-300/50 to-bronze-300/5")}
        aria-hidden
      />
      {steps.map((s, i) => (
        <li key={s.title} className="relative flex gap-3">
          <span
            className={cx(
              "tabular relative grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold ring-4 ring-ink-900",
              tone === "pulse" ? "bg-gold text-ink-950" : "bg-bronze-200 text-ink-950",
            )}
            aria-hidden
          >
            {i + 1}
          </span>
          <div className="min-w-0 pt-1">
            <p className="text-sm font-semibold text-mist-50">{s.title}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-mist-400">{s.body}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

export type GuestFlowOrder = { item: string; fiatText: string; tokenText: string; merchant: string };

/** The same four steps, told for the buyer's own order (used inside the checkout sheet). */
function guestStepsFor(o: GuestFlowOrder): Step[] {
  return [
    { title: "Order, no wallet", body: `Your ${o.item} order is priced live: ${o.tokenText} for ${o.merchant}. No wallet or sign-up.` },
    {
      title: "Sponsor locks escrow",
      body: `A verified Agent ID holder accepts it on the Sponsor Desk and locks ${o.tokenText} in AgentPayHub escrow. The server checks getEscrow on-chain before you're told to pay.`,
    },
    {
      title: "Settle privately",
      body: `You pay your sponsor ${o.fiatText} off-chain with your order reference and tap “I've Sent”. Anchorium Pulse never touches the fiat.`,
    },
    {
      title: "Release",
      body: `Your sponsor confirms and releases: ${o.merchant} gets ${o.tokenText} and +1 soulbound trust, and your item unlocks on your order page.`,
    },
  ];
}

/** The guest checkout flow on its own: the Rohan → priya.ai → chai.ai story, or the buyer's own order when given. */
export function GuestFlowSteps({ order }: { order?: GuestFlowOrder | null } = {}) {
  return <StepList steps={order ? guestStepsFor(order) : GUEST_STEPS} tone="sky" />;
}

/** Both flows side by side: the AI agent paying directly, and a guest paying through a verified peer sponsor. */
export function HowItWorks() {
  return (
    <section aria-labelledby="how-it-works" className="space-y-4">
      <div className="flex items-baseline gap-3">
        <h2 id="how-it-works" className="text-[22px] font-semibold tracking-tight text-mist-50 sm:text-2xl">
          How it works
        </h2>
        <span className="text-xs text-mist-400 underline decoration-mist-600 underline-offset-4">2 flows</span>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-[26px] border border-white/[0.07] bg-ink-900/85 p-5">
          <p className="flex items-center gap-2.5 text-sm font-semibold text-pulse-200">
            <span className="grid size-9 place-items-center rounded-full bg-gold text-ink-950">
              <Bot className="size-4" aria-hidden />
            </span>
            AI agent pays directly · 6 steps
          </p>
          <p className="mt-2 text-xs text-mist-500">An agent with an Agent ID pays chai.ai ₹50 from its own wallet.</p>
          <div className="mt-5">
            <StepList steps={AGENT_STEPS} tone="pulse" />
          </div>
        </div>
        <div className="rounded-[26px] border border-white/[0.07] bg-ink-900/85 p-5">
          <p className="flex items-center gap-2.5 text-sm font-semibold text-bronze-100">
            <span className="grid size-9 place-items-center rounded-full bg-bronze-200 text-ink-950">
              <HeartHandshake className="size-4" aria-hidden />
            </span>
            Guest Checkout via a peer sponsor · 4 steps
          </p>
          <p className="mt-2 text-xs text-mist-500">A buyer with no crypto wallet gets a digital item from chai.ai.</p>
          <div className="mt-5">
            <GuestFlowSteps />
          </div>
        </div>
      </div>
    </section>
  );
}
