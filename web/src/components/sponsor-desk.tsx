"use client";

import { useQuery } from "@tanstack/react-query";
import {
  CircleCheckBig,
  Globe,
  HeartHandshake,
  Hourglass,
  KeyRound,
  Lock,
  Store,
  TriangleExclamationPoint,
  Undo2,
  Wallet,
  X,
} from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { erc20Abi, parseEventLogs, type Address, type Hex } from "viem";
import { useSignMessage } from "wagmi";
import { agentPayHubAbi } from "@/lib/abi";
import { describeTxError, isUserRejection } from "@/lib/errors";
import { merchantKey } from "@/lib/catalog";
import { COIN_META, coinAmountText } from "@/lib/coins";
import { sameAddress, shortAddress, timeLeft } from "@/lib/format";
import { chainDeadline, readTokenAllowance, txPhaseLabel, useChainHealth, useMe, useMyEscrows, useSelfAccount, useTxRunner } from "@/lib/hooks";
import { hubCalldata, valueFor, withApproval } from "@/lib/hub-calls";
import { apiJson, sponsorHeaders, useChainNow, useDesk, useSponsorAccess, type SponsorAccess } from "@/lib/orders-client";
import {
  ORDER_MEMO_PREFIX,
  PAYOUT_NOTE_MAX,
  SPONSOR_ESCROW_SECONDS,
  STATUS_META,
  bindMessage,
  cleanText,
  isLocked,
  type OrderView,
} from "@/lib/orders-shared";
import { useApp } from "./app-context";
import { useUi } from "./providers";
import { useToast } from "./toast";
import { TrustBadge, VerifiedAgentId } from "./trust-badge";
import { Button, Card, Field, Pill, Sheet, Skeleton, cx, inputClass } from "./ui";
import { SwitchChainButton } from "./wallet-button";

// Build-time flag, declared in this module so the minifier drops local-only code (and its strings) from mainnet.
const IS_MAINNET_BUILD = process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet";

function ago(ms: number): string {
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.floor(m / 60)} h ago`;
}

const counterparty = (o: OrderView) => o.sponsor?.handle ?? (o.sponsor ? shortAddress(o.sponsor.address) : "sponsor");

/** What the buyer sends the sponsor off-chain: item price + the sponsor's convenience tip (older orders: price only). */
const buyerSends = (o: OrderView) => o.fees?.totalBuyerPayableFormatted ?? o.fiatAmountFormatted;

/** "Your Convenience Tip: +₹10" — paid by the buyer straight to the sponsor, never to Anchorium Pulse. */
function TipChip({ o }: { o: OrderView }) {
  if (!o.fees) return null;
  return (
    <Pill tone="pulse" className="tabular">
      Your Convenience Tip: +{o.fees.sponsorFeeFormatted}
    </Pill>
  );
}

function SiteLine({ o }: { o: OrderView }) {
  if (!o.site) return null;
  return (
    <p className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-mist-400">
      <Globe className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
      <span className="truncate">
        Connected website: <span className="text-mist-200">{o.site.name}</span> · {o.site.host.replace(/^www\./, "")}
      </span>
    </p>
  );
}

function GateCard({ title, children, tone = "neutral" }: { title: string; children?: ReactNode; tone?: "neutral" | "rose" }) {
  return (
    <Card className={cx("space-y-3", tone === "rose" && "border-rose-400/30!")}>
      <h2 className={cx("text-base font-semibold", tone === "rose" ? "text-rose-100" : "text-mist-50")}>{title}</h2>
      {children}
    </Card>
  );
}

/** The desk is open to verified Agent ID holders only (checked on-chain with isAgentHolder). */
function DeskGate({ children }: { children: ReactNode }) {
  const { cfg } = useApp();
  const me = useMe();
  const self = useSelfAccount();
  const health = useChainHealth();
  const { openConnect } = useUi();
  const hint =
    (!IS_MAINNET_BUILD && cfg.mode === "local") && cfg.demoSponsor ? (
      <p className="rounded-xl border border-ember-300/30 bg-ember-300/[0.08] p-3 text-xs leading-relaxed text-ember-100">
        Local demo: use <b>Switch Local Anvil Role</b> → Sponsor {cfg.demoSponsor}.ai in the top bar. Anvil signs for its test accounts, so no key is
        involved.
      </p>
    ) : null;

  if (!cfg.hub || (health.data && (!health.data.reachable || !health.data.hubDeployed))) {
    return (
      <GateCard title={(!IS_MAINNET_BUILD && cfg.mode === "local") ? "Local chain not ready" : "Hub not configured"}>
        <p className="text-sm text-mist-400">
          {(!IS_MAINNET_BUILD && cfg.mode === "local") ? "Start anvil, then run ./contracts/script/local-dev.sh." : "This deployment has no AgentPayHub address yet."}
        </p>
      </GateCard>
    );
  }
  if (!me.isConnected) {
    return (
      <GateCard title="Connect the wallet that holds your Agent ID">
        <p className="text-sm leading-relaxed text-mist-400">
          Sponsors lock crypto in escrow for guest buyers. Only verified Agent ID holders can sponsor, so every buyer knows who they are dealing
          with.
        </p>
        <Button size="lg" className="w-full" onClick={openConnect}>
          <Wallet className="size-5" aria-hidden /> Connect wallet
        </Button>
        {hint}
      </GateCard>
    );
  }
  if (me.wrongChain) {
    return (
      <GateCard title="Wrong network">
        <SwitchChainButton className="w-full" />
      </GateCard>
    );
  }
  if (self.isPending) return <Skeleton className="h-40 w-full rounded-2xl" />;
  if (self.isError || !self.data) {
    return (
      <GateCard title="Couldn't read your Agent ID">
        <p className="text-sm text-mist-400">The chain didn&apos;t answer. Try again in a moment.</p>
      </GateCard>
    );
  }
  if (!self.data.holder) {
    return (
      <GateCard title="Only verified Agent ID holders can sponsor orders" tone="rose">
        <p className="text-sm leading-relaxed text-rose-100/90">
          This wallet doesn&apos;t hold an Agent ID. The Sponsor Desk and every escrow it creates are gated on-chain by isAgentHolder.
        </p>
        {hint}
      </GateCard>
    );
  }
  return <>{children}</>;
}

type AcceptTarget = { order: OrderView; escrowId?: bigint };

function AcceptSheet({
  target,
  busy,
  progress,
  onClose,
  onSubmit,
}: {
  target: AcceptTarget | null;
  busy: boolean;
  progress: string | null;
  onClose: () => void;
  onSubmit: (note: string) => void;
}) {
  const { cfg, publicClient } = useApp();
  const me = useMe();
  const [note, setNote] = useState("");
  const order = target?.order ?? null;
  const balance = useQuery({
    queryKey: ["hub", "balance", order?.tokenAddress, me.address],
    enabled: !!order && !!me.address,
    queryFn: async () =>
      order && order.token !== "NATIVE"
        ? publicClient.readContract({ address: order.tokenAddress, abi: erc20Abi, functionName: "balanceOf", args: [me.address as Address] })
        : publicClient.getBalance({ address: me.address as Address }),
  });
  if (!order) return null;
  const bindOnly = target?.escrowId !== undefined;
  const need = BigInt(order.tokenAmountWei);
  const enough = bindOnly || balance.data === undefined || balance.data >= need;
  const steps = bindOnly
    ? ["Sign to bind the order (free)"]
    : [...(order.token !== "NATIVE" ? [`Approve the exact ${COIN_META[order.token]?.label ?? "token"} amount`] : []), "Lock escrow for 2 hours", "Sign to bind the order (free)"];
  const rows: [string, string][] = [
    ["Item", order.item.name],
    ...(order.site ? ([["Connected website", `${order.site.name} · ${order.site.host.replace(/^www\./, "")}`]] as [string, string][]) : []),
    ["Item price (merchant's on-chain label)", order.fiatAmountFormatted],
    ...(order.fees
      ? ([
          ["Your Convenience Tip", `+${order.fees.sponsorFeeFormatted}`],
          ["Buyer sends you (off-chain)", order.fees.totalBuyerPayableFormatted],
          ["Chain Network Fee", `${order.fees.networkFeeFormatted ?? "small"} · you cover it`],
          ["Anchorium Pulse Protocol Fee", order.fees.protocolFeeFormatted],
        ] as [string, string][])
      : ([["Buyer pays you (off-chain)", order.fiatAmountFormatted]] as [string, string][])),
    ["You lock on-chain", order.tokenAmountFormatted],
    ["For merchant", order.merchant.handle],
    ["Escrow window", "2 hours · release any time, refund after expiry"],
  ];
  const chars = Array.from(note).length;

  return (
    <Sheet
      open
      onClose={busy ? () => undefined : onClose}
      title={bindOnly ? `Finish binding ${order.id}` : `Sponsor ${order.id}`}
      description="You lock crypto for the merchant; the buyer pays you privately off-chain."
    >
      <div className="space-y-5">
        <dl className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-ink-950 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="flex items-center justify-between gap-4 px-4 py-2.5">
              <dt className="text-mist-400">{k}</dt>
              <dd className={cx("min-w-0 break-words text-right font-semibold text-mist-50", /^[+~<₹$€\d]/.test(v) && "tabular")}>{v}</dd>
            </div>
          ))}
        </dl>
        {!bindOnly ? (
          <p className={cx("text-xs", enough ? "text-mist-400" : "text-rose-300")}>
            Your balance:{" "}
            {balance.data === undefined ? "checking…" : coinAmountText(balance.data, order.token)}
            {enough ? "" : " · not enough to lock this order"}
          </p>
        ) : null}
        <Field
          label="Private payout note (optional)"
          htmlFor="payout-note"
          aside={<span className={cx("tabular text-xs", chars > PAYOUT_NOTE_MAX ? "text-rose-300" : "text-mist-500")}>{chars}/{PAYOUT_NOTE_MAX}</span>}
          hint="Shown only to this order's buyer. Share private bank or off-chain transfer details; never passwords or one-time codes."
        >
          <textarea
            id="payout-note"
            rows={3}
            className={cx(inputClass, "resize-none")}
            placeholder="How the buyer should pay you"
            value={note}
            maxLength={PAYOUT_NOTE_MAX}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        <ol className="space-y-1.5 text-xs text-mist-400">
          {steps.map((s, i) => (
            <li key={s} className="flex items-center gap-2">
              <span className="tabular grid size-5 place-items-center rounded-full bg-white/[0.06] text-[10px] font-semibold text-mist-200">{i + 1}</span>
              {s}
            </li>
          ))}
        </ol>
        <Button size="lg" className="w-full" loading={busy} disabled={!enough || chars > PAYOUT_NOTE_MAX} onClick={() => onSubmit(note)}>
          <Lock className="size-4" aria-hidden /> {bindOnly ? "Sign & bind" : "Accept & Lock Escrow"}
        </Button>
        {busy && progress ? <p className="text-center text-xs text-mist-400">{progress}</p> : null}
      </div>
    </Sheet>
  );
}

function OrderLine({ o }: { o: OrderView }) {
  return (
    <>
      <p className="mt-1 text-xs leading-relaxed text-mist-400">
        Buyer sends you <b className="tabular text-mist-100">{buyerSends(o)}</b> off-chain
        {o.fees ? (
          <>
            {" "}
            (<span className="tabular">{o.fiatAmountFormatted} + {o.fees.sponsorFeeFormatted}</span> tip)
          </>
        ) : null}{" "}
        · you lock <b className="tabular text-mist-100">{o.tokenAmountFormatted}</b> on-chain for {o.merchant.handle}
      </p>
      <SiteLine o={o} />
    </>
  );
}

function DeskBody() {
  const { cfg, publicClient } = useApp();
  const me = useMe();
  const address = me.address as Address;
  const self = useSelfAccount();
  const { access, signIn } = useSponsorAccess(address);
  const desk = useDesk(address, access);
  const escrows = useMyEscrows();
  const tx = useTxRunner();
  const toast = useToast();
  const now = useChainNow();
  const { mutateAsync: signMessage } = useSignMessage();
  const [target, setTarget] = useState<AcceptTarget | null>(null);
  const [busyOrder, setBusyOrder] = useState<string | null>(null);
  const [phase, setPhase] = useState<string | null>(null);

  const data = desk.data;
  const open = data?.open ?? [];
  const mine = data?.mine ?? [];
  const merchantOrders = data?.merchant ?? [];
  const authorized = !!data?.sponsor?.authorized;
  const reported = mine.filter((o) => o.status === "PAYMENT_REPORTED");
  const handle = self.data?.handle ? `${self.data.handle}.ai` : shortAddress(address);
  const isShopMerchant = cfg.merchants.some(
    (m) => sameAddress(m, address) || (!!self.data?.handle && merchantKey(m) === self.data.handle.toLowerCase()),
  );
  const unbound = (escrows.data ?? [])
    .filter((e) => e.role === "payer" && e.memo.startsWith(ORDER_MEMO_PREFIX))
    .map((e) => ({ escrow: e, order: open.find((o) => o.memo === e.memo) }))
    .filter((x): x is { escrow: (typeof x)["escrow"]; order: OrderView } => !!x.order);

  async function ensureAccess(): Promise<SponsorAccess | null> {
    if (access) return access;
    try {
      return await signIn();
    } catch (error) {
      toast(
        isUserRejection(error)
          ? { kind: "info", title: "Signature needed", body: "Sign once (free) so you can see the buyer's payment reference later." }
          : { kind: "error", title: "Couldn't sign in to the desk", body: describeTxError(error) },
      );
      return null;
    }
  }

  async function bind(order: OrderView, escrowId: string, txHash: Hex, note: string): Promise<boolean> {
    const payoutNote = cleanText(note, PAYOUT_NOTE_MAX);
    setPhase("Sign to bind the order (free)…");
    let signature: Hex;
    try {
      signature = await signMessage({ account: address, message: bindMessage({ orderId: order.id, escrowId, sponsor: address, payoutNote }) });
    } catch (error) {
      toast({
        kind: isUserRejection(error) ? "info" : "error",
        title: `Escrow #${escrowId} is locked but not bound yet`,
        body: "Finish binding it from “Locked, not bound yet” below.",
      });
      return false;
    }
    setPhase("Verifying the escrow on-chain…");
    try {
      await apiJson(`/api/orders/${order.id}/bind-escrow`, {
        method: "POST",
        body: JSON.stringify({ escrowId, txHash, sponsorAddress: address, signature, payoutNote }),
      });
    } catch (error) {
      toast({ kind: "error", title: "The server didn't accept the escrow", body: error instanceof Error ? error.message : String(error) });
      return false;
    }
    toast({ kind: "success", title: `Escrow #${escrowId} locked for ${order.id}`, body: "The buyer now sees how to pay you. Release once their payment arrives." });
    return true;
  }

  async function accept(order: OrderView, note: string) {
    if (!cfg.hub) return;
    setBusyOrder(order.id);
    try {
      if (!(await ensureAccess())) return;
      const fresh = (await apiJson<{ order: OrderView }>(`/api/orders/${order.id}`)).order;
      if (fresh.status !== "OPEN" || fresh.expired) {
        toast({ kind: "info", title: `${order.id} is no longer open`, body: "Another sponsor took it first, or it expired." });
        setTarget(null);
        return;
      }
      setPhase(null);
      const amount = BigInt(order.tokenAmountWei);
      const deadline = await chainDeadline(publicClient, SPONSOR_ESCROW_SECONDS);
      const call = {
        label: "Lock escrow",
        to: cfg.hub,
        data: hubCalldata.createEscrow({
          payee: order.merchant.address,
          token: order.tokenAddress,
          amount,
          deadline,
          fiatCurrency: order.fiatCurrencyHex,
          fiatAmountMinor: BigInt(order.fiatAmountMinor),
          memo: order.memo,
        }),
        value: valueFor(order.token, amount),
      };
      const allowance = order.token !== "NATIVE" ? await readTokenAllowance(publicClient, cfg, order.tokenAddress, address) : null;
      const result = await tx.run(withApproval({ token: order.token, tokenAddress: order.tokenAddress, hub: cfg.hub, amount, allowance, call }), {
        action: `Sponsor lock · ${order.id}`,
        recipient: `${order.merchant.handle} · Smart Escrow (2 h)`,
        coin: order.tokenAmountFormatted,
        fiatDetail: order.fees
          ? `Item ${order.fiatAmountFormatted} · the buyer then sends you ${order.fees.totalBuyerPayableFormatted} off-chain (incl. your ${order.fees.sponsorFeeFormatted} tip)`
          : `Item ${order.fiatAmountFormatted} · the buyer then pays you off-chain`,
        site: order.site ? `${order.site.name} · ${order.site.host.replace(/^www\./, "")}` : null,
      });
      if (!result) return;
      const created = parseEventLogs({ abi: agentPayHubAbi, eventName: "EscrowCreated", logs: result.receipt.logs }).find((l) =>
        sameAddress(l.address, cfg.hub),
      );
      if (!created) {
        toast({ kind: "error", title: "Couldn't find the new escrow in the transaction" });
        return;
      }
      if (await bind(order, created.args.id.toString(), result.hash, note)) setTarget(null);
    } catch (error) {
      toast({ kind: "error", title: "Couldn't sponsor this order", body: describeTxError(error) });
    } finally {
      setBusyOrder(null);
      setPhase(null);
      void desk.refetch();
    }
  }

  async function finishBinding(order: OrderView, escrowId: bigint, note: string) {
    if (!cfg.hub) return;
    setBusyOrder(order.id);
    try {
      if (!(await ensureAccess())) return;
      const [log] = await publicClient.getContractEvents({
        address: cfg.hub,
        abi: agentPayHubAbi,
        eventName: "EscrowCreated",
        args: { id: escrowId },
        fromBlock: /^\d+$/.test(cfg.deployBlock) ? BigInt(cfg.deployBlock) : 0n,
        toBlock: "latest",
      });
      if (!log) {
        toast({ kind: "error", title: `Couldn't find escrow #${escrowId} on-chain` });
        return;
      }
      if (await bind(order, escrowId.toString(), log.transactionHash, note)) setTarget(null);
    } catch (error) {
      toast({ kind: "error", title: "Couldn't bind the escrow", body: describeTxError(error) });
    } finally {
      setBusyOrder(null);
      setPhase(null);
      void desk.refetch();
    }
  }

  async function release(order: OrderView) {
    if (!cfg.hub || !order.escrow) return;
    setBusyOrder(order.id);
    try {
      const result = await tx.run([{ label: "Release escrow", to: cfg.hub, data: hubCalldata.releaseEscrow(BigInt(order.escrow.id)), value: 0n }], {
        action: `Release escrow #${order.escrow.id} · ${order.id}`,
        recipient: order.merchant.handle,
        coin: order.tokenAmountFormatted,
        fiatDetail: `Release only once the buyer's ${buyerSends(order)} is in your account.`,
        site: order.site ? `${order.site.name} · ${order.site.host.replace(/^www\./, "")}` : null,
      });
      if (!result) return;
      try {
        await apiJson(`/api/orders/${order.id}/confirm-release`, {
          method: "POST",
          headers: access ? sponsorHeaders(address, access) : {},
          body: JSON.stringify({ releaseTxHash: result.hash }),
        });
      } catch {
        /* the order page re-reads the escrow on-chain anyway */
      }
      toast({ kind: "success", title: `Released escrow #${order.escrow.id}`, body: `${order.merchant.handle} received ${order.tokenAmountFormatted}. The buyer's item is unlocked.` });
    } finally {
      setBusyOrder(null);
      void desk.refetch();
    }
  }

  async function closeEscrow(order: OrderView, kind: "refund" | "cancel") {
    if (!cfg.hub || !order.escrow) return;
    const id = BigInt(order.escrow.id);
    setBusyOrder(order.id);
    try {
      // Refund and cancel only return the crypto to the sponsor, so they need no payment confirmation.
      const result = await tx.run(
        [
          kind === "refund"
            ? { label: "Refund expired escrow", to: cfg.hub, data: hubCalldata.refundExpiredEscrow(id), value: 0n }
            : { label: "Cancel escrow", to: cfg.hub, data: hubCalldata.cancelEscrowByPayee(id), value: 0n },
        ],
        null,
      );
      if (!result) return;
      await apiJson(`/api/orders/${order.id}/sync`, { method: "POST" }).catch(() => undefined);
      toast({
        kind: "success",
        title: kind === "refund" ? `Escrow #${order.escrow.id} refunded` : `Escrow #${order.escrow.id} cancelled`,
        body: `${order.tokenAmountFormatted} went back to the sponsor on-chain.`,
      });
    } finally {
      setBusyOrder(null);
      void desk.refetch();
    }
  }

  const progress = phase ?? (tx.busy ? txPhaseLabel(tx.state) : null);

  return (
    <div className="space-y-5">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-pulse-400/[0.14] text-xl font-semibold text-pulse-200">
            {handle.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="truncate text-base font-semibold text-mist-50">{handle}</p>
            <VerifiedAgentId />
          </div>
          <div className="ml-auto text-right">
            <p className="tabular text-2xl font-semibold text-mist-50">{data?.sponsor?.fulfillments ?? "–"}</p>
            <p className="text-xs text-mist-400">Verified Sponsored Fulfillments</p>
          </div>
        </div>
        {!authorized ? (
          <div className="flex flex-col gap-3 rounded-xl border border-white/[0.08] bg-ink-950 p-4 sm:flex-row sm:items-center">
            <KeyRound className="hidden size-5 shrink-0 text-pulse-300 sm:block" aria-hidden />
            <p className="flex-1 text-xs leading-relaxed text-mist-400">
              Buyer names, payment references and your payout notes stay private. Sign once (free, no gas) to see them in this browser.
            </p>
            <Button size="sm" variant="secondary" onClick={() => void ensureAccess()}>
              Unlock private details
            </Button>
          </div>
        ) : null}
      </Card>

      {reported.map((o) => (
        <div key={o.id} role="alert" className="rounded-2xl border border-ember-300/30 bg-ember-300/[0.08] p-4 sm:p-5">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ember-100">
            <TriangleExclamationPoint className="size-5" aria-hidden /> Payment Reported
            {o.buyerRef ? <span className="font-mono">(Ref: {o.buyerRef})</span> : authorized ? <span>(no reference given)</span> : <span>(unlock to see the reference)</span>}
          </p>
          <p className="mt-1 text-sm leading-relaxed text-ember-50/90">
            {o.id} · {buyerSends(o)}
            {o.buyerName ? ` from ${o.buyerName}` : ""} for {o.item.name}. Check it arrived in your account, then release {o.tokenAmountFormatted}{" "}
            to {o.merchant.handle}.
          </p>
          <Button className="mt-3 w-full sm:w-auto" loading={busyOrder === o.id} disabled={!!busyOrder && busyOrder !== o.id} onClick={() => void release(o)}>
            <CircleCheckBig className="size-4" aria-hidden /> Confirm Receipt &amp; Release Escrow
          </Button>
        </div>
      ))}

      {mine.length ? (
        <Card className="space-y-3">
          <h2 className="text-sm font-semibold text-mist-50">Your sponsorships</h2>
          <ul className="space-y-2">
            {mine.map((o) => {
              const expired = !!o.escrow && now > o.escrow.deadline;
              const locked = isLocked(o.status);
              return (
                <li key={o.id} className="rounded-xl border border-white/[0.08] bg-ink-950 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-mist-50">{o.id}</span>
                    <Pill tone={STATUS_META[o.status].tone}>{STATUS_META[o.status].label}</Pill>
                    {o.escrow ? <span className="text-xs text-mist-500">Escrow #{o.escrow.id}</span> : null}
                    {locked && o.escrow ? (
                      <span className={cx("tabular ml-auto inline-flex items-center gap-1 text-xs", expired ? "text-rose-300" : "text-mist-400")}>
                        <Hourglass className="size-3.5" aria-hidden /> {timeLeft(o.escrow.deadline, now)}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-2 text-sm font-medium text-mist-100">
                    {o.item.name}
                    {o.buyerName ? <span className="text-mist-400"> · for {o.buyerName}</span> : null}
                  </p>
                  <OrderLine o={o} />
                  {o.fees ? (
                    <div className="mt-2">
                      <TipChip o={o} />
                    </div>
                  ) : null}
                  {o.payoutNote ? <p className="mt-1 break-words text-xs text-mist-500">Your payout note: {o.payoutNote}</p> : null}
                  {locked ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {o.status === "ESCROW_LOCKED" ? (
                        <Button size="sm" variant="secondary" loading={busyOrder === o.id} disabled={!!busyOrder} onClick={() => void release(o)}>
                          <CircleCheckBig className="size-4" aria-hidden /> Release (payment arrived)
                        </Button>
                      ) : null}
                      <Button size="sm" variant="ghost" disabled={!expired || !!busyOrder} onClick={() => void closeEscrow(o, "refund")}>
                        <Undo2 className="size-4" aria-hidden /> {expired ? "Refund expired escrow" : "Refund after expiry"}
                      </Button>
                      <Link href={`/order/${o.id}`} className="inline-flex h-9 items-center rounded-xl px-3 text-sm font-medium text-mist-400 hover:text-mist-100">
                        Order page
                      </Link>
                    </div>
                  ) : (
                    <Link href={`/order/${o.id}`} className="mt-2 inline-block text-xs font-medium text-mist-400 hover:text-mist-100">
                      Order page →
                    </Link>
                  )}
                  {o.status === "ESCROW_LOCKED" ? (
                    <p className="mt-2 text-xs text-ember-200/80">The buyer hasn&apos;t reported a payment yet. Release only once the money is in your account.</p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}

      {unbound.length ? (
        <Card className="space-y-3 border-ember-300/30!">
          <h2 className="text-sm font-semibold text-ember-100">Locked, not bound yet</h2>
          <p className="text-xs text-mist-400">These escrows are tagged for an order but the order doesn&apos;t know yet. Sign to bind them.</p>
          <ul className="space-y-2">
            {unbound.map(({ escrow, order }) => (
              <li key={escrow.id.toString()} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.08] bg-ink-950 p-3">
                <span className="font-mono text-sm text-mist-50">{order.id}</span>
                <span className="text-xs text-mist-400">Escrow #{escrow.id.toString()}</span>
                <Button size="sm" className="ml-auto" disabled={!!busyOrder} onClick={() => setTarget({ order, escrowId: escrow.id })}>
                  Finish binding
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-mist-50">
            <HeartHandshake className="size-4 text-bronze-300" aria-hidden /> Open orders
          </h2>
          <span className="text-xs text-mist-500">{desk.isFetching ? "Refreshing…" : `${open.length} waiting`}</span>
        </div>
        {desk.isError ? <p className="text-sm text-rose-300">{desk.error instanceof Error ? desk.error.message : "Couldn't load orders."}</p> : null}
        {!data && desk.isPending ? <Skeleton className="h-24 w-full" /> : null}
        {data && !open.length ? (
          <p className="rounded-xl border border-dashed border-white/[0.12] p-5 text-center text-sm text-mist-400">
            No open orders right now. New guest orders from the{" "}
            <Link href="/checkout" className="underline underline-offset-2">
              Demo Shop
            </Link>{" "}
            appear here within seconds.
          </p>
        ) : null}
        <ul className="space-y-2">
          {open.map((o) => (
            <li key={o.id} className="flex flex-col gap-3 rounded-xl border border-white/[0.08] bg-ink-950 p-4 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-mist-50">{o.id}</span>
                  <span className="text-xs text-mist-500">{ago(o.createdAt)}</span>
                  <TipChip o={o} />
                </div>
                <p className="mt-1 text-sm font-medium text-mist-100">{o.item.name}</p>
                <OrderLine o={o} />
              </div>
              {sameAddress(o.merchant.address, address) ? (
                <span className="shrink-0 self-start rounded-full border border-white/10 px-3 py-1.5 text-xs font-medium text-mist-400 sm:self-center">
                  Pays you · waiting for a sponsor
                </span>
              ) : (
                <Button disabled={!!busyOrder} onClick={() => setTarget({ order: o })} className="shrink-0">
                  <Lock className="size-4" aria-hidden /> Accept &amp; Lock Escrow
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Card>

      {merchantOrders.length || isShopMerchant ? (
        <Card className="space-y-3" >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-mist-50">
              <Store className="size-4 text-pulse-300" aria-hidden /> Merchant view · sponsored orders paying you
            </h2>
            {self.data ? <TrustBadge score={self.data.profile.uniqueTrustedPayers} size="sm" /> : null}
          </div>
          <p className="text-xs leading-relaxed text-mist-400">
            You can cancel any locked escrow at any time: the contract returns the crypto to the sponsor (cancelEscrowByPayee).
          </p>
          {!merchantOrders.length ? <p className="text-sm text-mist-500">No sponsored orders for you yet.</p> : null}
          <ul className="space-y-2">
            {merchantOrders.map((o) => (
              <li key={o.id} className="rounded-xl border border-white/[0.08] bg-ink-950 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-mist-50">{o.id}</span>
                  <Pill tone={STATUS_META[o.status].tone}>{STATUS_META[o.status].label}</Pill>
                  {o.escrow ? <span className="text-xs text-mist-500">Escrow #{o.escrow.id} from {counterparty(o)}</span> : null}
                </div>
                <p className="mt-2 text-sm font-medium text-mist-100">{o.item.name}</p>
                <OrderLine o={o} />
                {isLocked(o.status) ? (
                  <Button size="sm" variant="danger" className="mt-3" loading={busyOrder === o.id} disabled={!!busyOrder} onClick={() => void closeEscrow(o, "cancel")}>
                    <X className="size-4" aria-hidden /> Cancel &amp; return to sponsor
                  </Button>
                ) : o.status === "COMPLETED" ? (
                  <p className="mt-2 text-xs text-pulse-200">
                    Received {o.tokenAmountFormatted}
                    {o.release?.trustIncremented ? " · +1 Soulbound Trust Score" : ""}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
          <Link href="/profile" className="inline-block text-xs font-medium text-mist-400 hover:text-mist-100">
            Your profile and trust score →
          </Link>
        </Card>
      ) : null}

      <AcceptSheet
        key={target ? `${target.order.id}:${target.escrowId?.toString() ?? ""}` : "none"}
        target={target}
        busy={!!busyOrder}
        progress={progress}
        onClose={() => setTarget(null)}
        onSubmit={(note) => {
          if (!target) return;
          if (target.escrowId !== undefined) void finishBinding(target.order, target.escrowId, note);
          else void accept(target.order, note);
        }}
      />
    </div>
  );
}

/** /sponsor: verified Agent ID holders sponsor guest orders; merchants can cancel escrows paying them. */
export function SponsorDesk() {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <section className="pt-2">
        <p className="flex items-center gap-2 text-[13px] text-mist-400">
          <HeartHandshake className="size-4" aria-hidden /> Sponsor Desk
        </p>
        <h1 className="mt-2 text-balance text-3xl font-semibold tracking-tight text-mist-50">Sponsor a guest checkout</h1>
        <p className="mt-3 max-w-2xl text-pretty text-[15px] leading-relaxed text-mist-300">
          Lock crypto in AgentPayHub escrow for the merchant, let the buyer pay you privately off-chain, then release. Every escrow is verified
          on-chain before the buyer is told to pay. Anchorium Pulse charges zero protocol fees; the buyer adds a small convenience tip (₹5 under
          ₹500, ₹10 from ₹500) that goes straight to you.
        </p>
      </section>
      <DeskGate>
        <DeskBody />
      </DeskGate>
    </div>
  );
}
