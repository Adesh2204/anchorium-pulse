"use client";

import { ExternalLink, FlaskConical, Power, PowerOff, Share2, UserRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useConnect, useConnectors } from "wagmi";
import { describeTxError } from "@/lib/errors";
import { shortAddress } from "@/lib/format";
import { txPhaseLabel, useMe, useSelfAccount, useTxRunner } from "@/lib/hooks";
import { hubCalldata } from "@/lib/hub-calls";
import { xIntentUrl } from "@/lib/receipt-shared";
import { isAnvilConnector } from "@/lib/wagmi";
import { useApp } from "./app-context";
import { ActionGate } from "./form-parts";
import { useUi } from "./providers";
import { useToast } from "./toast";
import { TrustBadge, VerifiedAgentId } from "./trust-badge";
import { Button, Card, CodeBlock, CopyButton, Pill, Skeleton, Stat } from "./ui";

function LocalTestHelper() {
  const { cfg } = useApp();
  const me = useMe();
  const connectors = useConnectors();
  const { mutateAsync, isPending } = useConnect();
  const toast = useToast();
  if (cfg.mode !== "local") return null;
  const deployer = cfg.testAccounts[0]?.address ?? "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
  const mintCmd = [
    `# Give your own browser wallet a mock Agent ID, 10,000 mock USDT and 10 test coins (Anvil only):`,
    `cast send ${cfg.agentId ?? "<MOCK_AGENT_ID>"} "mint(address,string)" <YOUR_ADDRESS> "yourname" --from ${deployer} --unlocked --rpc-url ${cfg.rpcUrl}`,
    `cast send ${cfg.usdt ?? "<MOCK_USDT>"} "mint(address,uint256)" <YOUR_ADDRESS> 10000000000000000000000 --from ${deployer} --unlocked --rpc-url ${cfg.rpcUrl}`,
    `cast send <YOUR_ADDRESS> --value 10ether --from ${deployer} --unlocked --rpc-url ${cfg.rpcUrl}`,
  ].join("\n");
  return (
    <Card className="border-ember-300/25!">
      <div className="mb-4 flex items-center gap-2">
        <FlaskConical className="size-5 text-ember-200" aria-hidden />
        <h2 className="text-base font-semibold text-mist-50">Local Anvil Test Helper</h2>
        <Pill tone="amber" className="ml-auto">
          ₹0 · chain 31337
        </Pill>
      </div>
      {cfg.testAccounts.length === 0 ? (
        <p className="text-sm text-mist-300">
          No test accounts found. Run <code className="text-mist-100">./contracts/script/local-dev.sh</code> with Anvil running.
        </p>
      ) : (
        <ul className="space-y-2">
          {cfg.testAccounts.map((a) => {
            const connector = connectors.find((c) => isAnvilConnector(c.id) && c.id === `anvil-${a.index}`);
            const active = me.address?.toLowerCase() === a.address.toLowerCase();
            return (
              <li key={a.address} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-white/[0.08] bg-ink-950 p-3">
                <div className="flex min-w-48 flex-1 items-center gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-ink-800 text-sm font-semibold text-ember-200">#{a.index}</span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-mist-50">{a.handle ? `${a.handle}.ai` : `Account #${a.index}`}</p>
                    <p className="truncate font-mono text-xs text-mist-400">{a.address}</p>
                  </div>
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-2">
                  <CopyButton text={a.address} label={`Copy address of account ${a.index}`} iconOnly />
                  {a.handle ? <CopyButton text={`${a.handle}.ai`} label="Copy handle" size="sm" /> : null}
                  {connector ? (
                    <Button
                      size="sm"
                      variant={active ? "ghost" : "secondary"}
                      disabled={active || isPending}
                      onClick={async () => {
                        try {
                          await mutateAsync({ connector, chainId: cfg.chainId });
                        } catch (error) {
                          toast({ kind: "error", title: "Couldn't switch account", body: describeTxError(error) });
                        }
                      }}
                    >
                      {active ? "In use" : "Use"}
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <details className="mt-4 text-sm text-mist-300">
        <summary className="cursor-pointer font-medium text-mist-100">Use your own browser wallet locally</summary>
        <div className="mt-3 space-y-2">
          <p className="text-xs text-mist-400">Anvil signs these with its unlocked dev account, so no key is needed. Replace &lt;YOUR_ADDRESS&gt;.</p>
          <CodeBlock code={mintCmd} />
        </div>
      </details>
    </Card>
  );
}

export function ProfileView() {
  const { cfg } = useApp();
  const me = useMe();
  const self = useSelfAccount();
  const tx = useTxRunner();
  const { openConnect } = useUi();
  const [origin, setOrigin] = useState(cfg.siteUrl ?? "");
  useEffect(() => {
    if (!cfg.siteUrl) setOrigin(window.location.origin);
  }, [cfg.siteUrl]);

  if (!me.isConnected || !me.address) {
    return (
      <div className="space-y-6">
        <Card className="text-center">
          <UserRound className="mx-auto size-10 text-mist-400" aria-hidden />
          <h1 className="mt-3 text-xl font-semibold text-mist-50">Your Anchorium Pulse profile</h1>
          <p className="mx-auto mt-1 max-w-sm text-sm text-mist-400">
            Connect the wallet that holds your Agent ID to see your trust score and activate payments.
          </p>
          <Button className="mt-5" onClick={openConnect}>
            Connect wallet
          </Button>
        </Card>
        <LocalTestHelper />
      </div>
    );
  }

  const data = self.data;
  const handle = data?.handle ? `${data.handle}.ai` : null;
  const target = data?.handle ? `${data.handle}.ai` : me.address;
  const payLink = `${origin}/pay/${target}`;
  const active = !!data?.profile.active;

  return (
    <div className="space-y-6">
      <Card>
        {self.isPending || !data ? (
          <div className="space-y-3">
            <Skeleton className="h-14" />
            <Skeleton className="h-24" />
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-start gap-4">
              <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-pulse-400/[0.14] text-2xl font-semibold text-pulse-200">
                {(data.handle ?? me.address.slice(2, 3)).slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-2xl font-semibold tracking-tight text-mist-50">{handle ?? shortAddress(me.address)}</h1>
                <p className="truncate font-mono text-xs text-mist-400">{me.address}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {data.holder ? <VerifiedAgentId /> : <Pill tone="rose">No Agent ID on this wallet</Pill>}
                  {active ? <Pill tone="pulse">Profile active</Pill> : <Pill>Profile not activated</Pill>}
                </div>
              </div>
              <TrustBadge score={data.profile.uniqueTrustedPayers} />
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Trust score" value={data.profile.uniqueTrustedPayers} hint="Soulbound · unique payers" />
              <Stat label="Payments sent" value={data.profile.paymentsSent} />
              <Stat label="Payments received" value={data.profile.paymentsReceived} />
              <Stat label="Escrows completed" value={data.profile.escrowsCompleted} />
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-ink-950 p-4">
              <p className="text-sm font-semibold text-mist-50">{active ? "You're receiving payments" : "Activate to receive payments"}</p>
              <p className="mt-1 text-sm text-mist-400">
                {active
                  ? "People can pay you by handle and include you in split bills. Deactivate any time; your history and trust score stay."
                  : "Opt in so people can find you by handle and pay you. Nobody can look you up until you do. Activation moves no funds."}
              </p>
              <div className="mt-3">
                <ActionGate>
                  {active ? (
                    <Button
                      variant="danger"
                      loading={tx.busy}
                      onClick={() => void tx.run([{ label: "Deactivate profile", to: cfg.hub!, data: hubCalldata.deactivateProfile(), value: 0n }])}
                    >
                      <PowerOff className="size-4" aria-hidden /> {tx.busy ? txPhaseLabel(tx.state) : "Deactivate profile"}
                    </Button>
                  ) : (
                    <Button
                      loading={tx.busy}
                      disabled={!data.holder}
                      onClick={() => void tx.run([{ label: "Activate profile", to: cfg.hub!, data: hubCalldata.activateProfile(), value: 0n }])}
                    >
                      <Power className="size-4" aria-hidden /> {tx.busy ? txPhaseLabel(tx.state) : "Activate profile"}
                    </Button>
                  )}
                </ActionGate>
              </div>
            </div>
          </div>
        )}
      </Card>

      {active ? (
        <Card>
          <div className="flex items-center gap-2">
            <Share2 className="size-5 text-pulse-300" aria-hidden />
            <h2 className="text-base font-semibold text-mist-50">Your payment link</h2>
          </div>
          <p className="mt-1 text-sm text-mist-400">Anyone with an Agent ID can pay you in ₹, $ or € from this page.</p>
          <div className="mt-3 rounded-xl border border-white/[0.08] bg-ink-950 p-3 font-mono text-sm break-all text-mist-100">{payLink}</div>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            <CopyButton text={payLink} label="Copy link" size="md" variant="primary" />
            <Link
              href={`/pay/${target}`}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-white/[0.12] text-sm font-medium text-mist-50 transition-colors hover:border-white/20 hover:bg-white/[0.04]"
            >
              Open page <ExternalLink className="size-4" aria-hidden />
            </Link>
            <a
              href={xIntentUrl(`Pay me on Anchorium Pulse: ${handle ?? "my Agent ID"} • Verified Agent ID`, payLink)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-white/[0.12] text-sm font-medium text-mist-50 transition-colors hover:border-white/20 hover:bg-white/[0.04]"
            >
              Share on X
            </a>
          </div>
        </Card>
      ) : null}

      <LocalTestHelper />
    </div>
  );
}
