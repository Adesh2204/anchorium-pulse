#!/usr/bin/env node
/**
 * Browser check of every page at desktop (1440) and phone (390) width: console errors, failed requests (4xx/5xx or
 * network errors), horizontal scroll, and a full-page screenshot.
 *
 *   [CHROMIUM_PATH=…] PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core node scripts/crawl.mjs [baseUrl] [--out dir] [--cookie "ap_session=…"]
 *
 * Needs playwright-core with its Chromium (npx playwright-core install chromium). Exit code 1 if any page has a
 * problem. Writes <out>/crawl.json and <out>/<viewport>-<page>.png.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const flag = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const base = (args.find((a) => /^https?:\/\//.test(a)) ?? "https://anchorium-pulse.anchorium-pulse-web.workers.dev").replace(/\/$/, "");
const out = flag("out", "crawl-out");
const cookie = flag("cookie", "");
const only = flag("pages", "");
const { chromium } = await import(process.env.PLAYWRIGHT_CORE ? path.join(process.env.PLAYWRIGHT_CORE, "index.mjs") : "playwright-core");

const PAGES = (only ? only.split(",") : [
  "/",
  "/dashboard",
  "/login",
  "/start",
  "/agents",
  "/profile",
  "/orders",
  "/sponsor",
  "/privacy",
  "/terms",
  "/receipt",
  "/pay/friend.ai",
  "/split/1",
  "/escrow/1",
  "/l/demo0000",
  "/order/G0000000",
]);
const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844 },
];

mkdirSync(out, { recursive: true });
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const report = [];
let problems = 0;
for (const vp of VIEWPORTS) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1 });
  if (cookie) {
    const [name, ...rest] = cookie.split("=");
    await ctx.addCookies([{ name, value: rest.join("="), url: base, httpOnly: true, secure: base.startsWith("https"), sameSite: "Lax" }]);
  }
  for (const p of PAGES) {
    const page = await ctx.newPage();
    const errors = [];
    const failed = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text().slice(0, 300));
    });
    page.on("pageerror", (e) => errors.push(`pageerror: ${String(e.message).slice(0, 300)}`));
    page.on("requestfailed", (r) => {
      const why = r.failure()?.errorText ?? "";
      // Aborted prefetches during navigation are not failures.
      if (!/ERR_ABORTED|NS_BINDING_ABORTED/.test(why)) failed.push(`${r.method()} ${r.url()} ${why}`);
    });
    page.on("response", (r) => {
      if (r.status() >= 400) failed.push(`${r.status()} ${r.request().method()} ${r.url()}`);
    });
    let status = 0;
    let finalUrl = "";
    try {
      const res = await page.goto(base + p, { waitUntil: "networkidle", timeout: 45_000 });
      status = res?.status() ?? 0;
      await page.waitForTimeout(1_500);
      finalUrl = page.url();
    } catch (e) {
      errors.push(`navigation: ${e.message.slice(0, 200)}`);
    }
    const scroll = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })).catch(() => ({ sw: 0, cw: 0 }));
    const sideways = scroll.sw > scroll.cw + 1;
    const file = `${vp.name}-${p.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "") || "home"}.png`;
    await page.screenshot({ path: path.join(out, file), fullPage: true }).catch(() => null);
    const bad = errors.length + failed.length + (sideways ? 1 : 0);
    problems += bad;
    report.push({ viewport: vp.name, page: p, status, finalUrl: finalUrl.replace(base, ""), errors, failed, sideways, scrollWidth: scroll.sw, clientWidth: scroll.cw, screenshot: file });
    console.log(`${bad ? "FAIL" : "ok  "} ${vp.name.padEnd(7)} ${p.padEnd(18)} → ${finalUrl.replace(base, "") || "?"} HTTP ${status}${errors.length ? ` · ${errors.length} console error(s)` : ""}${failed.length ? ` · ${failed.length} failed request(s)` : ""}${sideways ? ` · sideways scroll ${scroll.sw}>${scroll.cw}` : ""}`);
    for (const e of errors) console.log(`       console: ${e}`);
    for (const f of failed) console.log(`       request: ${f}`);
    await page.close();
  }
  await ctx.close();
}
await browser.close();
writeFileSync(path.join(out, "crawl.json"), JSON.stringify({ base, at: new Date().toISOString(), problems, report }, null, 1));
console.log(`\n${report.length} page loads, ${problems} problem(s). Report: ${path.join(out, "crawl.json")}`);
process.exit(problems ? 1 : 0);
