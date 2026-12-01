import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";
import { getAppConfig } from "@/lib/config.server";
import { formatDateTimeUtc, shortHash } from "@/lib/format";
import {
  loadReceipt,
  MODE_HEADLINE,
  MODE_LABEL,
  receiptAmountText,
  receiptTokenText,
  type ReceiptData,
} from "@/lib/receipt.server";

export const dynamic = "force-dynamic";

type FontWeight = 400 | 500 | 600 | 700 | 800;
type LoadedFont = { name: string; data: ArrayBuffer; weight: FontWeight; style: "normal" };

const FONT_FILES: [string, FontWeight][] = [
  ["Regular", 400],
  ["Medium", 500],
  ["SemiBold", 600],
  ["Bold", 700],
  ["ExtraBold", 800],
];

let fontsPromise: Promise<LoadedFont[]> | null = null;

type AssetsBinding = { fetch(input: Request | URL | string): Promise<Response> };

/** On Cloudflare Workers there is no disk: the fonts are read from the static assets binding (public/receipt-fonts). */
async function assetsBinding(): Promise<AssetsBinding | null> {
  if (typeof navigator === "undefined" || navigator.userAgent !== "Cloudflare-Workers") return null;
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    return ((getCloudflareContext().env as { ASSETS?: AssetsBinding }).ASSETS ?? null);
  } catch {
    return null;
  }
}

async function readFont(file: string, origin: string): Promise<ArrayBuffer> {
  const assets = await assetsBinding();
  if (assets) {
    const res = await assets.fetch(new URL(`/receipt-fonts/Inter-${file}.ttf`, origin));
    if (!res.ok) throw new Error(`font ${file}: HTTP ${res.status}`);
    return res.arrayBuffer();
  }
  const buf = await readFile(path.join(process.cwd(), "assets", "fonts", `Inter-${file}.ttf`));
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

function loadFonts(origin: string): Promise<LoadedFont[]> {
  fontsPromise ??= Promise.all(
    FONT_FILES.map(async ([file, weight]) => {
      const data = await readFont(file, origin);
      return { name: "Inter", data, weight, style: "normal" as const };
    }),
  ).catch((error) => {
    fontsPromise = null;
    throw error;
  });
  return fontsPromise;
}

// Gold on black, matching the app. "pulse" is the gold accent; "amber" (unverified previews) is copper.
const C = {
  bg: "#050505",
  text: "#F8F4EA",
  muted: "#BCB19B",
  faint: "#968C79",
  pulse: "#E2B044",
  amber: "#F98B45",
  line: "rgba(242, 205, 114, 0.16)",
};

function Mark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#F9E2A6" />
          <stop offset="0.42" stopColor="#E2B044" />
          <stop offset="0.78" stopColor="#B8862A" />
          <stop offset="1" stopColor="#F2CD72" />
        </linearGradient>
      </defs>
      <circle cx="24" cy="24" r="23" fill="url(#g)" />
      <path
        d="M8.5 25h7.5l3.2-8.4 6 16.8 4.2-11.6 2.9 3.2h7.2"
        fill="none"
        stroke="#0B0B0B"
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ReceiptCard({ r }: { r: ReceiptData }) {
  const amount = receiptAmountText(r);
  const tokenText = receiptTokenText(r);
  const amountSize = amount.length > 12 ? 104 : amount.length > 8 ? 128 : 150;
  const sub = [tokenText, r.detail].filter(Boolean).join("  ·  ");
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        backgroundColor: C.bg,
        backgroundImage:
          "radial-gradient(circle at 88% 0%, rgba(226,176,68,0.30), rgba(5,5,5,0) 55%), radial-gradient(circle at 0% 100%, rgba(191,147,88,0.18), rgba(5,5,5,0) 50%)",
        padding: "52px 64px",
        color: C.text,
        fontFamily: "Inter",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center" }}>
          <Mark size={58} />
          <div style={{ display: "flex", flexDirection: "column", marginLeft: 18 }}>
            <div style={{ display: "flex", fontSize: 32, fontWeight: 700, letterSpacing: -0.5 }}>Anchorium Pulse</div>
            <div style={{ display: "flex", fontSize: 20, fontWeight: 500, color: C.muted }}>{`${MODE_LABEL[r.mode]} receipt`}</div>
          </div>
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            padding: "12px 22px",
            borderRadius: 999,
            fontSize: 22,
            fontWeight: 600,
            color: r.verified ? C.pulse : C.amber,
            backgroundColor: r.verified ? "rgba(226,176,68,0.12)" : "rgba(249,139,69,0.12)",
            border: `2px solid ${r.verified ? "rgba(226,176,68,0.45)" : "rgba(249,139,69,0.45)"}`,
          }}
        >
          {r.verified ? "✓ Verified on-chain" : "Unverified preview"}
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", marginTop: 54 }}>
        <div style={{ display: "flex", fontSize: amountSize, fontWeight: 800, letterSpacing: -5, lineHeight: 1 }}>{amount}</div>
        <div style={{ display: "flex", alignItems: "center", fontSize: 40, fontWeight: 600, marginTop: 22 }}>
          <span>{r.verified ? MODE_HEADLINE[r.mode] : "receipt preview"}</span>
          <span style={{ color: C.pulse, margin: "0 18px" }}>•</span>
          <span>{r.verified ? "Verified Agent ID" : "not yet verified"}</span>
        </div>
      </div>

      <div
        style={{
          display: "flex",
          marginTop: "auto",
          paddingTop: 26,
          borderTop: `2px solid ${C.line}`,
          alignItems: "flex-end",
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", maxWidth: 760 }}>
          <div style={{ display: "flex", alignItems: "center", fontSize: 30, fontWeight: 600 }}>
            <span>{r.fromLabel ?? "Sender"}</span>
            <span style={{ color: C.pulse, margin: "0 16px" }}>→</span>
            <span>{r.toLabel ?? "Recipient"}</span>
          </div>
          {sub || r.memo ? (
            <div style={{ display: "flex", fontSize: 22, color: C.muted, marginTop: 10 }}>
              {[sub, r.memo ? `“${r.memo}”` : ""].filter(Boolean).join("  ·  ")}
            </div>
          ) : null}
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", fontSize: 20, color: C.faint }}>
          <span>{r.chainLabel}</span>
          {r.txHash ? <span>{`tx ${shortHash(r.txHash)}`}</span> : null}
          {r.timestamp ? <span>{`${formatDateTimeUtc(r.timestamp)} UTC`}</span> : null}
        </div>
      </div>
    </div>
  );
}

/**
 * GET /api/receipt?tx=&fiat=&amount=&to=&from=&mode=instant|escrow|release|split|checkout&memo=
 * PNG receipt (1200×630). With a mined hub tx it renders the verified on-chain values; otherwise a clearly
 * marked unverified preview built from the query parameters.
 */
export async function GET(request: NextRequest) {
  const receipt = await loadReceipt(getAppConfig(), request.nextUrl.searchParams);
  const fonts = await loadFonts(request.nextUrl.origin);
  return new ImageResponse(<ReceiptCard r={receipt} />, {
    width: 1200,
    height: 630,
    fonts,
    headers: {
      "Cache-Control": receipt.verified ? "public, max-age=300, s-maxage=86400" : "no-store",
    },
  });
}
