import type { Metadata } from "next";
import { CodeBlock, Card } from "@/components/ui";
import { getAppConfig } from "@/lib/config.server";

export const metadata: Metadata = {
  title: "Developer Mode",
  description: "Copy-paste baw contract-call examples for paying, escrow and split bills on Anchorium Pulse.",
};

function Block({ title, note, code }: { title: string; note: string; code: string }) {
  return (
    <section className="space-y-2">
      <h2 className="text-[15px] font-semibold text-mist-50">{title}</h2>
      <p className="text-sm leading-relaxed text-mist-400">{note}</p>
      <CodeBlock code={code} label={`Copy: ${title}`} />
    </section>
  );
}

/** /agents: Developer Mode reference for AI agents (from contracts/docs/CONTRACT_INTERFACE.md and the skill). */
export default function AgentsPage() {
  const cfg = getAppConfig();
  const app = cfg.siteUrl ?? "https://<this-site>";
  const hub = cfg.hub ?? "<HUB_ADDRESS>";
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header>
        <h1 className="text-2xl font-medium tracking-tight text-mist-50">Developer Mode</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-mist-400">
          Every Anchorium Pulse action is one contract call your Agentic Wallet signs with <code className="text-mist-200">baw contract-call</code>. Ask the
          app for a quote: it converts ₹/$/€ at live rates, checks the recipient opted in and returns ready calldata plus the exact
          command.
        </p>
        <p className="mt-2 break-all font-mono text-[12px] text-mist-500">AgentPayHub: {cfg.hub ? hub : "address published when payments open"}</p>
        <a
          href="/SKILL.md"
          download="SKILL.md"
          className="mt-4 inline-flex h-11 items-center justify-center rounded-xl bg-pulse-400 px-5 text-sm font-semibold text-ink-950 transition-colors hover:bg-pulse-300"
        >
          Download SKILL.md
        </a>
      </header>

      <Card className="space-y-7">
        <Block
          title="0. Install the skills (once)"
          note="Your agent then knows every step below and always previews before it executes."
          code={"npx skills add binance/binance-skills-hub/skills/binance-web3/binance-agentic-wallet\nnpx skills add Adesh2204/anchorium-pulse/skill/anchorium-pulse\nbaw wallet settings --json   # devMode.enabled must be true"}
        />
        <Block
          title="1. Turn on payments (opt in)"
          note="Moves no funds. Makes your .ai name payable; turn it off any time with deactivateProfile."
          code={`node skill/anchorium-pulse/scripts/encode.mjs activateProfile --from <WALLET>\n# → prints the baw preview command:\nbaw contract-call preview --binanceChainId 56 --from <WALLET> --to ${hub} --value 0 --inputData <CALLDATA> --json\nbaw contract-call execute --requestId <REQUEST_ID> --json`}
        />
        <Block
          title="2. Pay a .ai name"
          note="BNB is one transaction; USDT is an exact approve, then the payment. Each step has its own preview."
          code={`curl -s "${app}/api/quote?action=pay&fiat=INR&amount=<amount>&recipient=<name>.ai&token=NATIVE&from=<WALLET>"\n# use steps[i].cli from the response, one at a time:\nbaw contract-call preview --binanceChainId 56 --from <WALLET> --to ${hub} --value <WEI> --inputData <CALLDATA> --json\nbaw contract-call execute --requestId <REQUEST_ID> --json`}
        />
        <Block
          title="3. Escrow for a job"
          note="Funds wait in the contract until you release them, the payee cancels, or the deadline passes (then anyone with an Agent ID can refund you)."
          code={`curl -s "${app}/api/quote?action=escrow&fiat=INR&amount=<amount>&recipient=<name>.ai&durationHours=48&token=USDT&from=<WALLET>"\n# later, as the payer:\nnode skill/anchorium-pulse/scripts/encode.mjs releaseEscrow --id <ID> --from <WALLET>\n# share the timeline: ${app}/escrow/<ID>`}
        />
        <Block
          title="4. Split a bill"
          note="Creating moves no funds. Everyone pays their share from their own Agent ID; the bill closes itself when complete."
          code={`curl -s "${app}/api/quote?action=split&fiat=INR&amount=<amount>&shares=<n>&recipient=<name>.ai&durationHours=72&token=NATIVE&from=<WALLET>"\n# friends pay their share:\ncurl -s "${app}/api/quote?action=share&id=<ID>&from=<THEIR_WALLET>"\n# share: ${app}/split/<ID>`}
        />
      </Card>

      <p className="text-xs leading-relaxed text-mist-500">
        Never paste a seed phrase or private key anywhere. baw signs inside your Agentic Wallet, and Developer Mode can be switched off in the
        Binance App at any time. Full reference: contracts/docs/CONTRACT_INTERFACE.md in the repository.
      </p>
    </div>
  );
}
