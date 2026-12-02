#!/usr/bin/env node
/**
 * One-command Cloudflare deploy that always matches the Worker's runtime config.
 *
 *   npm run deploy:cf                 # production Worker (top-level vars in wrangler.jsonc)
 *   npm run deploy:cf -- staging      # the "staging" env in wrangler.jsonc
 *
 * Why: Next.js inlines NEXT_PUBLIC_* into the bundle at BUILD time, while wrangler.jsonc sets them at RUNTIME. Building
 * without them gives a "local" bundle (Demo Shop, sample names, guest checkout open) served as mainnet. This script
 * copies the vars from wrangler.jsonc into the build env, runs the forbidden-content check for mainnet, removes the
 * .env.local values OpenNext copies into the Worker (the real values are Worker secrets), then deploys.
 */
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const envName = process.argv[2] ?? "";

/** Drops // and /* *\/ comments outside strings, then trailing commas, so JSON.parse can read wrangler.jsonc. */
function parseJsonc(text) {
  let out = "";
  for (let i = 0, inStr = false; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      out += c;
      if (c === "\\") out += text[++i];
      else if (c === '"') inStr = false;
    } else if (c === '"') {
      inStr = true;
      out += c;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2) + 1;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

const wrangler = parseJsonc(readFileSync("wrangler.jsonc", "utf8"));
const vars = envName ? wrangler.env?.[envName]?.vars : wrangler.vars;
if (!vars) {
  console.error(`cf-deploy: no vars for env "${envName || "(production)"}" in wrangler.jsonc`);
  process.exit(2);
}

const buildEnv = { ...process.env };
for (const [k, v] of Object.entries(vars)) if (k.startsWith("NEXT_PUBLIC_")) buildEnv[k] = String(v);
if (envName) buildEnv.CLOUDFLARE_ENV = envName;
try {
  buildEnv.APP_COMMIT = execSync("git rev-parse --short=12 HEAD", { encoding: "utf8" }).trim();
} catch {
  /* not a git checkout: /api/health reports "local" */
}
const mode = buildEnv.NEXT_PUBLIC_CHAIN_MODE;
console.log(`cf-deploy: building "${envName || "production"}" (NEXT_PUBLIC_CHAIN_MODE=${mode})`);

const run = (cmd) => execSync(cmd, { stdio: "inherit", env: buildEnv });
run("npx opennextjs-cloudflare build");
// Empty OpenNext's copy of .env.local right after the build, so it never sits on disk or gets uploaded, even if a
// later step fails.
const nextEnv = ".open-next/cloudflare/next-env.mjs";
if (existsSync(nextEnv)) writeFileSync(nextEnv, "export const production = {};\nexport const development = {};\nexport const test = {};\n");
if (mode === "mainnet") run("node scripts/check-prod-bundle.mjs");

run(`npx opennextjs-cloudflare deploy --env=${JSON.stringify(envName)}`);
