import type { ReactNode } from "react";
import { GUEST_CHECKOUT_ENABLED } from "@/lib/build-flags";

type Step = { title: string; body: ReactNode };

/** Inline code: commands, endpoints and file names. */
function C({ children }: { children: ReactNode }) {
  return <code className="font-mono text-[12px] text-mist-200">{children}</code>;
}

const AGENT_STEPS: Step[] = [
  {
    title: "Ask",
    body: (
      <>
        “Pay &lt;their-name&gt;.ai ₹&lt;amount&gt;.” The agent loads the Anchorium Pulse skill (<C>SKILL.md</C>).
      </>
    ),
  },
  {
    title: "Resolve + quote",
    body: (
      <>
        <C>GET /api/quote</C> checks that the recipient turned on payments, then converts the rupee amount with live FX and the hub&apos;s on-chain Chainlink price feed.
      </>
    ),
  },
  {
    title: "Encode",
    body: (
      <>
        <C>encode.mjs</C> builds the exact <C>payInstant</C> calldata. USDT adds one exact-amount approve first.
      </>
    ),
  },
  {
    title: "Preview",
    body: (
      <>
        <C>baw wallet settings --json</C> confirms Developer Mode; <C>baw contract-call preview</C> shows the decoded call.
      </>
    ),
  },
  {
    title: "Execute",
    body: (
      <>
        <C>baw contract-call execute</C>: AgentPayHub checks both Agent IDs (SPACE ID) and settles any allowlisted coin in one transaction.
      </>
    ),
  },
  {
    title: "Receipt",
    body: (
      <>
        <C>PaymentSent</C> lands on-chain; <C>/api/receipt</C> renders a verified share card and the live stats tick up.
      </>
    ),
  },
];

const GUEST_STEPS: Step[] = [
  {
    title: "Order, no wallet",
    body: (
      <>
        A buyer picks an item at <C>/checkout</C>. The order is priced live in USDT for the merchant.
      </>
    ),
  },
  {
    title: "Sponsor locks escrow",
    body: (
      <>
        A verified Agent ID holder accepts on the Sponsor Desk and locks the USDT in AgentPayHub escrow. The server checks{" "}
        <C>getEscrow</C> on-chain.
      </>
    ),
  },
  {
    title: "Settle privately",
    body: "The buyer pays the sponsor off-chain with the order reference and taps “I've Sent”. Anchorium Pulse takes no fee and never touches the fiat.",
  },
  {
    title: "Release",
    body: "The sponsor confirms and releases: the merchant gets the USDT and +1 soulbound trust, and the buyer's item unlocks.",
  },
];

function StepList({ steps }: { steps: Step[] }) {
  return (
    <ol className="space-y-4">
      {steps.map((s, i) => (
        <li key={s.title} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2">
          <span className="tabular pt-px text-[13px] text-mist-500" aria-hidden>
            {i + 1}
          </span>
          <div>
            <p className="text-sm font-medium text-mist-50">{s.title}</p>
            <p className="mt-0.5 text-[13px] leading-relaxed text-mist-400">{s.body}</p>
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

/** The guest checkout flow on its own: the generic story, or the buyer's own order when given. */
export function GuestFlowSteps({ order }: { order?: GuestFlowOrder | null } = {}) {
  return <StepList steps={order ? guestStepsFor(order) : GUEST_STEPS} />;
}

function Flow({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-white/[0.08] bg-ink-900 p-5">
      <h3 className="text-[15px] font-semibold text-mist-50">{title}</h3>
      <p className="mt-1 text-[13px] text-mist-400">{sub}</p>
      <div className="mt-5 border-t border-white/[0.06] pt-5">{children}</div>
    </div>
  );
}

/** Both flows side by side: the AI agent paying directly, and a guest paying through a verified peer sponsor. */
export function HowItWorks() {
  return (
    <section aria-labelledby="how-it-works" className="space-y-4">
      <div>
        <h2 id="how-it-works" className="text-xl font-semibold text-mist-50">
          How it works
        </h2>
        <p className="mt-1 text-sm text-mist-400">An AI agent paying from its own wallet, with a preview and your “yes” before anything is sent.</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <Flow title="AI agent pays directly · 6 steps" sub="An agent with an Agent ID pays another .ai name from its own wallet.">
          <StepList steps={AGENT_STEPS} />
        </Flow>
        {GUEST_CHECKOUT_ENABLED ? (
          <Flow title="Guest Checkout via a peer sponsor · 4 steps" sub="A buyer with no crypto wallet gets a digital item from a verified merchant.">
            <GuestFlowSteps />
          </Flow>
        ) : null}
      </div>
    </section>
  );
}
