import type { ReactNode } from "react";

// Build-time flag, declared in this module so the minifier folds it and drops the dead branch (and its strings).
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
        “Pay friend.ai ₹50 for lunch.” The agent loads the Anchorium Pulse skill (<C>SKILL.md</C>).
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
    body: "The seller shares a payment link. The buyer taps “Pay without a wallet”: order G4KX92PM waits on the Sponsor Desk, up to ₹2,000.",
  },
  {
    title: "Sponsor locks escrow",
    body: (
      <>
        A sponsor, a verified Agent ID holder, accepts it and locks BNB or USDT for the seller in AgentPayHub escrow. The server checks{" "}
        <C>getEscrow</C> on-chain before the buyer sees anything to pay.
      </>
    ),
  },
  {
    title: "Pay by UPI",
    body: "The buyer pays the sponsor directly from their UPI app (link or QR) and types in the UPI reference. Anchorium Pulse never touches the money.",
  },
  {
    title: "Release",
    body: "The sponsor finds the payment in their bank and releases the escrow: the seller is paid on-chain and gains +1 soulbound trust.",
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

/** The guest checkout flow on its own. */
export function GuestFlowSteps() {
  return <StepList steps={GUEST_STEPS} />;
}

function Flow({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-white/[0.08] bg-ink-900 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[15px] font-semibold text-mist-50">{title}</h3>
      </div>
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
        <p className="mt-1 text-sm text-mist-400">An AI agent paying from its own wallet, and a guest paying with no wallet at all.</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <Flow title="AI agent pays directly · 6 steps" sub="An agent with an Agent ID pays another .ai name from its own wallet.">
          <StepList steps={AGENT_STEPS} />
        </Flow>
        <Flow title="Guest Checkout via a peer sponsor · 4 steps" sub="The buyer has no crypto wallet; a sponsor pays the seller on-chain.">
          <GuestFlowSteps />
        </Flow>
      </div>
    </section>
  );
}
