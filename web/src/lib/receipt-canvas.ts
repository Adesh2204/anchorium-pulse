"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { coinAmountText, type Coin } from "./coins";
import { formatFiatMinor, type Fiat } from "./fiat";
import { formatDateTimeUtc, shortHash } from "./format";
import { MODE_HEADLINE, MODE_LABEL, type ReceiptMode } from "./receipt-shared";

/**
 * Shareable receipt image (1200×630 PNG), drawn on a <canvas> in the browser from /api/receipt/data. The Worker never
 * renders images (that would blow the Workers Free CPU budget).
 */

export type ReceiptJson = {
  verified: boolean;
  mode: ReceiptMode;
  fiat: Fiat | null;
  fiatMinor: string | null;
  coin: Coin | null;
  amountWei: string | null;
  from: string | null;
  to: string | null;
  fromLabel: string | null;
  toLabel: string | null;
  memo: string;
  txHash: string | null;
  timestamp: number | null;
  chainLabel: string;
  detail: string | null;
};

export function receiptAmountText(r: ReceiptJson): string {
  if (r.fiat && r.fiatMinor !== null) return formatFiatMinor(BigInt(r.fiatMinor), r.fiat);
  if (r.amountWei !== null) return coinAmountText(BigInt(r.amountWei), r.coin);
  return "Payment";
}

export function receiptTokenText(r: ReceiptJson): string | null {
  if (r.amountWei === null || !r.verified) return null;
  return coinAmountText(BigInt(r.amountWei), r.coin);
}

const C = { bg: "#050505", text: "#F8F4EA", muted: "#BCB19B", faint: "#968C79", pulse: "#E2B044", amber: "#F98B45", line: "rgba(242, 205, 114, 0.16)" };

/** The page's Inter face (next/font gives it a generated family name, exposed as --font-inter). */
function interFamily(): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue("--font-inter").trim();
  return v || "Inter, system-ui, sans-serif";
}

function drawMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const s = size / 48;
  const g = ctx.createLinearGradient(x, y, x + size, y + size);
  g.addColorStop(0, "#F9E2A6");
  g.addColorStop(0.42, "#E2B044");
  g.addColorStop(0.78, "#B8862A");
  g.addColorStop(1, "#F2CD72");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x + 24 * s, y + 24 * s, 23 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#0B0B0B";
  ctx.lineWidth = 3.4 * s;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const pts = [
    [8.5, 25],
    [16, 25],
    [19.2, 16.6],
    [25.2, 33.4],
    [29.4, 21.8],
    [32.3, 25],
    [39.5, 25],
  ];
  ctx.beginPath();
  pts.forEach(([px, py], i) => (i ? ctx.lineTo(x + px * s, y + py * s) : ctx.moveTo(x + px * s, y + py * s)));
  ctx.stroke();
}

function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

/** Draws the receipt and returns a PNG blob. */
export async function drawReceipt(r: ReceiptJson): Promise<Blob> {
  const W = 1200;
  const H = 630;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available");
  const family = interFamily();
  await Promise.all([800, 700, 600, 500].map((w) => document.fonts.load(`${w} 40px ${family}`).catch(() => null)));
  const font = (weight: number, size: number) => `${weight} ${size}px ${family}`;

  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  const glow = (cx: number, cy: number, r0: number, color: string) => {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r0);
    g.addColorStop(0, color);
    g.addColorStop(1, "rgba(5,5,5,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  };
  glow(W * 0.88, 0, 700, "rgba(226,176,68,0.30)");
  glow(0, H, 600, "rgba(191,147,88,0.18)");

  // Header: mark, name, receipt type, verified pill.
  drawMark(ctx, 64, 52, 58);
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = C.text;
  ctx.font = font(700, 32);
  ctx.fillText("Anchorium Pulse", 140, 82);
  ctx.fillStyle = C.muted;
  ctx.font = font(500, 20);
  ctx.fillText(`${MODE_LABEL[r.mode]} receipt`, 140, 108);

  const pill = r.verified ? "✓ Verified on-chain" : "Unverified preview";
  ctx.font = font(600, 22);
  const pw = ctx.measureText(pill).width + 44;
  const px = W - 64 - pw;
  ctx.fillStyle = r.verified ? "rgba(226,176,68,0.12)" : "rgba(249,139,69,0.12)";
  ctx.strokeStyle = r.verified ? "rgba(226,176,68,0.45)" : "rgba(249,139,69,0.45)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(px, 58, pw, 50, 25);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = r.verified ? C.pulse : C.amber;
  ctx.fillText(pill, px + 22, 91);

  // Amount and headline.
  const amount = receiptAmountText(r);
  const amountSize = amount.length > 12 ? 104 : amount.length > 8 ? 128 : 150;
  ctx.fillStyle = C.text;
  ctx.font = font(800, amountSize);
  ctx.fillText(fit(ctx, amount, W - 128), 64, 220 + amountSize * 0.78);
  const headY = 220 + amountSize + 54;
  ctx.font = font(600, 40);
  const left = r.verified ? MODE_HEADLINE[r.mode] : "receipt preview";
  ctx.fillText(left, 64, headY);
  const lw = ctx.measureText(left).width;
  ctx.fillStyle = C.pulse;
  ctx.fillText("•", 64 + lw + 18, headY);
  ctx.fillStyle = C.text;
  ctx.fillText(r.verified ? "Verified Agent ID" : "not yet verified", 64 + lw + 54, headY);

  // Footer: rule, parties, details, chain + tx + time.
  ctx.fillStyle = C.line;
  ctx.fillRect(64, 500, W - 128, 2);
  ctx.font = font(600, 30);
  const fromL = r.fromLabel ?? "Sender";
  const toL = r.toLabel ?? "Recipient";
  ctx.fillStyle = C.text;
  ctx.fillText(fromL, 64, 548);
  const fw = ctx.measureText(fromL).width;
  ctx.fillStyle = C.pulse;
  ctx.fillText("→", 64 + fw + 16, 548);
  ctx.fillStyle = C.text;
  ctx.fillText(fit(ctx, toL, 700 - fw), 64 + fw + 62, 548);
  const tokenText = receiptTokenText(r);
  const sub = [[tokenText, r.detail].filter(Boolean).join("  ·  "), r.memo ? `“${r.memo}”` : ""].filter(Boolean).join("  ·  ");
  if (sub) {
    ctx.font = font(500, 22);
    ctx.fillStyle = C.muted;
    ctx.fillText(fit(ctx, sub, 760), 64, 584);
  }
  ctx.textAlign = "right";
  ctx.font = font(500, 20);
  ctx.fillStyle = C.faint;
  const lines = [r.chainLabel, r.txHash ? `tx ${shortHash(r.txHash)}` : "", r.timestamp ? `${formatDateTimeUtc(r.timestamp)} UTC` : ""].filter(Boolean);
  lines.forEach((l, i) => ctx.fillText(l, W - 64, 540 + i * 26));
  ctx.textAlign = "left";

  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG export failed"))), "image/png"));
}

/** Receipt values from the API plus an object URL of the drawn PNG (null while loading). */
export function useReceiptImage(query: string | null): { receipt: ReceiptJson | null; imageUrl: string | null; error: boolean } {
  const data = useQuery({
    queryKey: ["receipt", query],
    enabled: query !== null,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetch(`/api/receipt/data?${query}`);
      const body = (await res.json()) as { ok: boolean; receipt?: ReceiptJson };
      if (!body.receipt) throw new Error("Receipt unavailable");
      return body.receipt;
    },
  });
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!data.data) return;
    let url: string | null = null;
    let cancelled = false;
    drawReceipt(data.data)
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setImageUrl(url);
      })
      .catch(() => null);
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [data.data]);
  return { receipt: data.data ?? null, imageUrl, error: data.isError };
}
