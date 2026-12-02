import { erc20Abi, getAddress, isAddress, zeroAddress, type Address } from "viem";
import { agentPayHubAbi } from "./abi";
import { getPublicClient, isTokenAllowed, resolveOptedIn } from "./chain.server";
import { COINS, COIN_META, coinAddress, coinAmountText, coinForAddress, parseCoin, type Coin } from "./coins";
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
  usdE8ToWei,
  type Fiat,
} from "./fiat";
import { sameAddress, utf8Bytes } from "./format";
import { bawPreviewCommand, bawScript, castSendCommand, hubCalldata, NATIVE_TOKEN, valueFor, withApproval, type TxStep } from "./hub-calls";
import { getCoinPrices, getFxRates, RATE_CACHE_SECONDS, type CoinPrice } from "./pricing.server";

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

function notDeployed(cfg: AppConfig, coin: Coin): string {
  return (!(process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet") && cfg.mode === "local")
    ? `${COIN_META[coin].label} isn't deployed on this local chain yet. Re-run ./contracts/script/local-dev.sh`
    : `${COIN_META[coin].label} isn't configured on this network`;
}

function stepJson(step: TxStep, from: string | null, cfg: AppConfig) {
  return {
    label: step.label,
    to: step.to,
    value: step.value.toString(),
    data: step.data,
    cli: bawPreviewCommand(step, from),
    ...(!(process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet") && cfg.mode === "local" ? { localCli: castSendCommand(step, from ?? "<ANVIL_ACCOUNT>", cfg.rpcUrl) } : {}),
  };
}

/**
 * GET /api/quote. Converts a fiat amount into the exact amount (wei) of a settlement coin (mainnet: BNB or USDT) and, when a
 * recipient (or split id) is given, returns ready-to-sign calldata plus the copy-ready `baw contract-call preview`
 * command. Coins the hub hasn't allowlisted yet still quote, flagged with tokenAllowed: false.
 */
export async function buildQuote(cfg: AppConfig, q: URLSearchParams): Promise<QuoteResult> {
  // Without the contract a plain conversion still works (live prices need no hub); anything that builds a
  // transaction (a recipient, or paying a split share) needs the contract.
  const buildsTx = !!q.get("recipient") || q.get("action") === "share";
  if (!cfg.hub && ((!(process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet") && cfg.mode === "local") || buildsTx)) {
    return fail(
      503,
      !(process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet") && cfg.mode === "local"
        ? "Hub not deployed. Start `anvil` and run ./contracts/script/local-dev.sh"
        : "Payments open very soon: the payment contract isn't live yet.",
    );
  }
  const hub = (cfg.hub ?? zeroAddress) as Address;
  const action = (q.get("action") ?? "pay") as Action;
  if (!ACTIONS.includes(action)) return fail(400, "action must be pay, escrow, split or share");

  // The API also accepts the chain's own ticker for its native coin (what people and agents type); the app calls it NATIVE.
  const rawToken = (q.get("token") ?? "NATIVE").trim();
  const parsedToken = parseCoin(/^t?bnb$/i.test(rawToken) ? "NATIVE" : rawToken);
  if (!parsedToken) return fail(400, `token must be one of ${COINS.join(", ")}`);
  let token: Coin = parsedToken;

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
  const [fx, prices] = await Promise.all([getFxRates(), getCoinPrices(cfg)]);
  let price: CoinPrice;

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
    if (split.closed) return fail(409, `Split #${idRaw} is already closed: every share is paid or it expired.`);
    if (Number(split.deadline) <= Math.floor(Date.now() / 1000)) return fail(409, `Split #${idRaw} has expired.`);
    if (from && sameAddress(from, split.recipient)) return fail(400, `Split #${idRaw} pays you, so you don't owe a share of it.`);
    const splitFiat = hexToFiat(split.fiatCurrency);
    if (!splitFiat) return fail(422, "Split uses an unknown fiat label");
    fiat = splitFiat;
    const splitCoin = coinForAddress(cfg.tokens, split.token);
    if (!splitCoin) return fail(422, "This split settles in a token this app doesn't list");
    token = splitCoin;
    price = prices[token];
    fiatMinor = split.fiatShareMinor;
    amountWei = split.shareAmount;
    usdE8 = (amountWei * price.usdE8) / 10n ** 18n;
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
    price = prices[token];
    amountWei = usdE8ToWei(usdE8, price.usdE8);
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
      // Pay and escrow can't target yourself (SelfPayment). A split you create may collect to yourself: that's
      // "split the chai I paid for"; only paying a share of your own split is refused (by the share action).
      if (action !== "split" && from && sameAddress(from, recipient)) return fail(400, "You can't pay yourself");

      const tokenAddress = coinAddress(cfg.tokens, token);
      if (!tokenAddress) return fail(503, notDeployed(cfg, token));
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

  // Token approvals (every coin but NATIVE): creating a split moves no funds, so it never needs one.
  const tokenAddress = coinAddress(cfg.tokens, token);
  let steps: TxStep[] = [];
  if (call) {
    const needsApproval = token !== "NATIVE" && action !== "split";
    let allowance: bigint | null = null;
    if (needsApproval && from && tokenAddress) {
      try {
        allowance = await client.readContract({ address: tokenAddress, abi: erc20Abi, functionName: "allowance", args: [from, hub] });
      } catch {
        allowance = null;
      }
    }
    steps = needsApproval ? withApproval({ token, tokenAddress, hub, amount: amountWei, allowance, call }) : [call];
  }

  // Mainnet never quotes on a made-up number: if the live FX rate or coin price is unavailable, say so instead.
  if ((process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet") && (fx.fallback || price.fallback)) return fail(503, "Price unavailable, try again");

  // The hub settles only allowlisted tokens. A coin the owner hasn't enabled yet still quotes, clearly marked.
  const allowed = !cfg.hub ? null : tokenAddress ? await isTokenAllowed(cfg, tokenAddress) : false;
  if (allowed === false) {
    warnings.push(
      `${COIN_META[token].label} isn't enabled on this hub yet (the owner enables it with setTokenAllowed). The quote is ready; paying reverts until then.`,
    );
  }

  return {
    status: 200,
    body: {
      ok: true,
      mode: cfg.mode,
      chainId: cfg.chainId,
      hub: cfg.hub,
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
      tokenSymbol: COIN_META[token].label,
      tokenName: COIN_META[token].name,
      tokenAddress,
      tokenAllowed: allowed,
      tokenStatus: allowed === false ? "quote-ready" : allowed ? "enabled" : "unknown",
      tokenAmountWei: amountWei.toString(),
      tokenAmountFormatted: coinAmountText(amountWei, token),
      usdPrice: usdE8ToNumber(price.usdE8),
      usdValueE8: usdE8.toString(),
      usdValueFormatted: formatUsd(usdE8ToNumber(usdE8)),
      rates: {
        fiatPerUsd: fx.perUsd[fiat],
        fxSource: fx.source,
        coinUsd: usdE8ToNumber(price.usdE8),
        coinSpotUsd: price.spotUsd,
        nativeUsd: token === "NATIVE" ? usdE8ToNumber(price.usdE8) : null,
        priceSource: price.source,
        fallback: fx.fallback || price.fallback,
        cacheSeconds: RATE_CACHE_SECONDS,
        fetchedAt: new Date(Math.min(fx.fetchedAt, price.fetchedAt)).toISOString(),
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
      ...((!(process.env.NEXT_PUBLIC_CHAIN_MODE === "mainnet") && cfg.mode === "local")
        ? { note: "Local Anvil mode: the baw command targets BSC mainnet (56); use localCli to run it on Anvil." }
        : {}),
      warnings: [
        ...warnings,
        ...(fx.fallback ? ["Live FX unavailable; using a fallback rate."] : []),
        ...(price.fallback ? [`Live ${COIN_META[token].label} price unavailable; using a fallback price.`] : []),
      ],
    },
  };
}
