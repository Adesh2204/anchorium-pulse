/** Receipt helpers shared by server routes and client components (no server-only imports). */
export type ReceiptMode = "instant" | "escrow" | "release" | "split" | "split-created" | "refund" | "cancel" | "checkout";

export const MODE_HEADLINE: Record<ReceiptMode, string> = {
  instant: "settled on-chain",
  escrow: "locked in Smart Escrow",
  release: "released from escrow",
  split: "split share settled",
  "split-created": "split bill created",
  refund: "refunded to payer",
  cancel: "returned to payer",
  checkout: "paid via Guest Checkout",
};

export const MODE_LABEL: Record<ReceiptMode, string> = {
  instant: "Instant Pay",
  escrow: "Smart Escrow",
  release: "Escrow Release",
  split: "Split Bill",
  "split-created": "Split Bill",
  refund: "Escrow Refund",
  cancel: "Escrow Cancelled",
  checkout: "Guest Checkout",
};

/** Modes a share link can name explicitly (others are re-derived from the transaction). */
export const SHAREABLE_MODES: readonly ReceiptMode[] = ["instant", "escrow", "release", "split", "checkout"];

export const SHARE_HASHTAG = "BinanceWalletHackathon";

/** Query string that reproduces a receipt (share links and the OG image). Empty values are dropped. */
export function receiptQuery(p: {
  tx?: string | null;
  fiat?: string | null;
  amount?: string | null;
  to?: string | null;
  from?: string | null;
  mode?: string | null;
  memo?: string | null;
}): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v) q.set(k, v);
  return q.toString();
}

/** X (Twitter) post intent for a receipt share link. */
export function xIntentUrl(text: string, url: string): string {
  const q = new URLSearchParams({ text, url, hashtags: SHARE_HASHTAG });
  return `https://x.com/intent/post?${q.toString()}`;
}
