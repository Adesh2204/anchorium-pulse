import { erc20Abi, getAddress, isAddress, type Address } from "viem";
import { agentPayHubAbi } from "./abi";
import { getPublicClient, resolveOptedIn } from "./chain.server";
import type { AppConfig } from "./config-types";
import {
  FIAT_META,
  fiatMinorToUsdE8,
  fiatToHex,
  formatFiatMinor,
  formatUsd,
  hexToFiat,
  isFiat,
  parseFiatMinor,
  usdE8ToNumber,
  usdE8ToTokenWei,
  type Fiat,
} from "./fiat";
import { formatTokenAmount, sameAddress, tokenLabel, utf8Bytes } from "./format";
import {
  bawPreviewCommand,
  bawScript,
  castSendCommand,
  hubCalldata,
  NATIVE_TOKEN,
  valueFor,
  withApproval,
  type TokenKind,
  type TxStep,
} from "./hub-calls";
import { getFxRates, getNativeUsdE8, RATE_CACHE_SECONDS } from "./pricing.server";

export const NOT_ACTIVATED_MESSAGE = "This Agent ID has not activated an Anchorium Pulse profile.";
const ACTIONS = ["pay", "escrow", "split", "share"] as const;
type Action = (typeof ACTIONS)[number];

type QuoteResult = { status: number; body: Record<string, unknown> };

const fail = (status: number, error: string): QuoteResult => ({ status, body: { ok: false, error } });

function intParam(raw: string | null, fallback: number, min: number, max: number): number | null {
  if (raw === null || raw === "") return fallback;
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return n >= min && n <= max ? n : null;
}

/** Chain "now": max(wall clock, latest block time), so deadlines stay valid on a time-warped Anvil. */
async function chainNow(cfg: AppConfig): Promise<number> {
  const wall = Math.floor(Date.now() / 1000);
  try {
    const block = await getPublicClient(cfg).getBlock({ blockTag: "latest" });
    return Math.max(wall, Number(block.timestamp));
  } catch {
    return wall;
  }
}

function stepJson(step: TxStep, from: string | null, cfg: AppConfig) {
  return {
    label: step.label,
    to: step.to,
    value: step.value.toString(),
    data: step.data,
    cli: bawPreviewCommand(step, from),
    ...(cfg.mode === "local" ? { localCli: castSendCommand(step, from ?? "<ANVIL_ACCOUNT>", cfg.rpcUrl) } : {}),
  };
}

/**
 * GET /api/quote. Converts a fiat amount into the exact token amount (wei) and, when a recipient (or split id) is
 * given, returns ready-to-sign calldata plus the copy-ready `baw contract-call preview` command.
 */
export async function buildQuote(cfg: AppConfig, q: URLSearchParams): Promise<QuoteResult> {
  if (!cfg.hub) {
    return fail(503, cfg.mode === "local"
      ? "Hub not deployed. Start `anvil` and run ./contracts/script/local-dev.sh"
      : "NEXT_PUBLIC_HUB_ADDRESS is not set for mainnet mode");
  }
  const hub = cfg.hub;
  const action = (q.get("action") ?? "pay") as Action;
  if (!ACTIONS.includes(action)) return fail(400, "action must be pay, escrow, split or share");

  const tokenParam = (q.get("token") ?? "NATIVE").toUpperCase();
  if (tokenParam !== "NATIVE" && tokenParam !== "USDT") return fail(400, "token must be NATIVE or USDT");
  let token: TokenKind = tokenParam;

  const memo = q.get("memo") ?? "";
  if (utf8Bytes(memo) > 64) return fail(400, "memo must be at most 64 bytes");

  const fromRaw = q.get("from");
  if (fromRaw && !isAddress(fromRaw)) return fail(400, "from must be an address");
  const from: Address | null = fromRaw ? getAddress(fromRaw) : null;

  const client = getPublicClient(cfg);
  const warnings: string[] = [];

  let fiat: Fiat;
  let fiatMinor: bigint; // per payment (per share for splits)
  let totalFiatMinor: bigint | null = null;
  let shares: number | null = null;
  let amountWei: bigint;
  let usdE8: bigint;
  let call: TxStep | null = null;
  let recipientInfo: Record<string, unknown> | null = null;
  let deadline: bigint | null = null;
  const fx = await getFxRates();
  let price: Awaited<ReturnType<typeof getNativeUsdE8>> | null = null;

  if (action === "share") {
    const idRaw = q.get("id");
    if (!idRaw || !/^\d+$/.test(idRaw)) return fail(400, "share needs id=<split id>");
    const id = BigInt(idRaw);
    let split;
    try {
      split = await client.readContract({ address: hub, abi: agentPayHubAbi, functionName: "getSplit", args: [id] });
    } catch {
      return fail(503, "Could not reach the chain");
    }
    if (split.creator === NATIVE_TOKEN) return fail(404, `Split #${idRaw} not found`);
    if (split.closed) warnings.push("This split is closed; paying a share will revert.");
    const splitFiat = hexToFiat(split.fiatCurrency);
    if (!splitFiat) return fail(422, "Split uses an unknown fiat label");
    fiat = splitFiat;
    token = sameAddress(split.token, NATIVE_TOKEN) ? "NATIVE" : "USDT";
    fiatMinor = split.fiatShareMinor;
    amountWei = split.shareAmount;
    if (token === "USDT") {
      usdE8 = amountWei / 10_000_000_000n;
    } else {
      price = await getNativeUsdE8(cfg);
      usdE8 = (amountWei * price.usdE8) / 10n ** 18n;
    }
    call = { label: `Pay share of split #${idRaw}`, to: hub, data: hubCalldata.paySplitShare(id), value: valueFor(token, amountWei) };
    recipientInfo = { address: split.recipient };
  } else {
    const fiatParam = (q.get("fiat") ?? "").toUpperCase();
    if (!isFiat(fiatParam)) return fail(400, "fiat must be INR, USD or EUR");
    fiat = fiatParam;
    const minor = parseFiatMinor(q.get("amount") ?? "");
    if (minor === null) return fail(400, "amount must be a positive number with at most 2 decimals");

    if (action === "split") {
      const n = intParam(q.get("shares"), 2, 2, 50);
      if (n === null) return fail(400, "shares must be between 2 and 50");
      shares = n;
      totalFiatMinor = minor;
      fiatMinor = (minor + BigInt(n) - 1n) / BigInt(n); // round up so the bill is fully covered
    } else {
      fiatMinor = minor;
    }

    usdE8 = fiatMinorToUsdE8(fiatMinor, fx.perUsd[fiat]);
    if (token === "NATIVE") price = await getNativeUsdE8(cfg);
    amountWei = usdE8ToTokenWei(usdE8, token, price?.usdE8 ?? 0n);
    if (amountWei === 0n) return fail(400, "amount is too small to convert");

    const recipientRaw = q.get("recipient");
    if (recipientRaw) {
      let recipient: Address;
      try {
        if (action === "escrow" && isAddress(recipientRaw)) {
          // Escrow payees need an Agent ID but not an active profile; the contract enforces holder status.
          recipient = getAddress(recipientRaw);
          recipientInfo = { input: recipientRaw, address: recipient, active: null };
          warnings.push("The payee must hold an Agent ID; the contract checks this.");
        } else {
          const profile = await resolveOptedIn(cfg, recipientRaw);
          if (!profile) return fail(404, NOT_ACTIVATED_MESSAGE);
          recipient = profile.address;
          recipientInfo = {
            input: recipientRaw,
            address: profile.address,
            handle: profile.handle ? `${profile.handle}.ai` : null,
            active: true,
            trustScore: profile.uniqueTrustedPayers,
          };
        }
      } catch {
        return fail(503, "Could not reach the chain");
      }
      if (from && sameAddress(from, recipient)) return fail(400, "You can't pay yourself");

      const tokenAddress = token === "NATIVE" ? NATIVE_TOKEN : cfg.usdt;
      if (!tokenAddress) return fail(503, "USDT address not configured");
      const fiatCurrency = fiatToHex(fiat);
      if (action === "pay") {
        call = {
          label: "Instant pay",
          to: hub,
          data: hubCalldata.payInstant({ recipient, token: tokenAddress, amount: amountWei, fiatCurrency, fiatAmountMinor: fiatMinor, memo }),
          value: valueFor(token, amountWei),
        };
      } else {
        const defaultHours = action === "escrow" ? 24 : 72;
        const maxHours = action === "escrow" ? 90 * 24 : 30 * 24;
        const hours = intParam(q.get("durationHours"), defaultHours, 1, maxHours);
        if (hours === null) return fail(400, `durationHours must be between 1 and ${maxHours}`);
        // +2 minutes so "1 hour" still clears the contract's 1-hour minimum by the time it is mined.
        deadline = BigInt((await chainNow(cfg)) + hours * 3600 + (hours === 1 ? 120 : 0));
        call =
          action === "escrow"
            ? {
                label: "Create escrow",
                to: hub,
                data: hubCalldata.createEscrow({
                  payee: recipient,
                  token: tokenAddress,
                  amount: amountWei,
                  deadline,
                  fiatCurrency,
                  fiatAmountMinor: fiatMinor,
                  memo,
                }),
                value: valueFor(token, amountWei),
              }
            : {
                label: "Create split bill",
                to: hub,
                data: hubCalldata.createSplitBill({
                  recipient,
                  token: tokenAddress,
                  shareAmount: amountWei,
                  totalShares: shares ?? 2,
                  deadline,
                  fiatCurrency,
                  fiatShareMinor: fiatMinor,
                  memo,
                }),
                value: 0n,
              };
      }
    }
  }

  // USDT approvals: creating a split moves no funds, so it never needs one.
  let steps: TxStep[] = [];
  if (call) {
    const needsApproval = token === "USDT" && action !== "split";
    let allowance: bigint | null = null;
    if (needsApproval && from && cfg.usdt) {
      try {
        allowance = await client.readContract({ address: cfg.usdt, abi: erc20Abi, functionName: "allowance", args: [from, hub] });
      } catch {
        allowance = null;
      }
    }
    steps = needsApproval ? withApproval({ token, usdt: cfg.usdt, hub, amount: amountWei, allowance, call }) : [call];
  }

  const label = tokenLabel(token === "NATIVE");
  return {
    status: 200,
    body: {
      ok: true,
      mode: cfg.mode,
      chainId: cfg.chainId,
      hub,
      action,
      fiat,
      fiatSymbol: FIAT_META[fiat].symbol,
      fiatCurrencyHex: fiatToHex(fiat),
      fiatAmountMinor: fiatMinor.toString(),
      fiatAmountFormatted: formatFiatMinor(fiatMinor, fiat),
      ...(shares !== null && totalFiatMinor !== null
        ? {
            shares,
            totalFiatMinor: totalFiatMinor.toString(),
            splitSummary: `${formatFiatMinor(totalFiatMinor, fiat)} ÷ ${shares} = ${formatFiatMinor(fiatMinor, fiat)} each`,
          }
        : {}),
      token,
      tokenAddress: token === "NATIVE" ? NATIVE_TOKEN : cfg.usdt,
      tokenAmountWei: amountWei.toString(),
      tokenAmountFormatted: `${formatTokenAmount(amountWei)} ${label}`,
      usdValueE8: usdE8.toString(),
      usdValueFormatted: formatUsd(usdE8ToNumber(usdE8)),
      rates: {
        fiatPerUsd: fx.perUsd[fiat],
        fxSource: fx.source,
        nativeUsd: price ? usdE8ToNumber(price.usdE8) : null,
        priceSource: price?.source ?? null,
        fallback: fx.fallback || !!price?.fallback,
        cacheSeconds: RATE_CACHE_SECONDS,
        fetchedAt: new Date(Math.min(fx.fetchedAt, price?.fetchedAt ?? fx.fetchedAt)).toISOString(),
      },
      recipient: recipientInfo,
      memo,
      deadline: deadline?.toString() ?? null,
      to: call ? call.to : null,
      value: call ? call.value.toString() : null,
      calldata: call ? call.data : null,
      cli: call ? bawPreviewCommand(call, from) : null,
      cliScript: steps.length ? bawScript(steps, from) : null,
      steps: steps.map((s) => stepJson(s, from, cfg)),
      ...(cfg.mode === "local"
        ? { note: "Local Anvil mode: the baw command targets BSC mainnet (56); use localCli to run it on Anvil." }
        : {}),
      warnings: [
        ...warnings,
        ...(fx.fallback ? ["Live FX unavailable; using a fallback rate."] : []),
        ...(price?.fallback ? ["Live native price unavailable; using a fallback price."] : []),
      ],
    },
  };
}
