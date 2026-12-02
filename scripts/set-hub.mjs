#!/usr/bin/env node
/**
 * Launch-day switch: point the app at a deployed AgentPayHub and redeploy. One command, no code change.
 *
 *   node scripts/set-hub.mjs contracts/deployments/56.json
 *
 * 1. Reads AgentPayHub + deployBlock (else scriptBlock) from the deployments file. Chain must be 56.
 * 2. Checks the contract on-chain: code exists, agentId(), usdt() and nativeUsdFeed() are the official mainnet
 *    addresses, it is not paused, and USDT is allowlisted.
 * 3. Writes NEXT_PUBLIC_HUB_ADDRESS and NEXT_PUBLIC_DEPLOY_BLOCK into web/wrangler.jsonc (comments kept).
 * 4. Builds and deploys (web: npm run deploy), which bakes the address into the pages and the API Worker.
 * 5. Polls <site>/api/health until it reports launched, the hub deployed, RPC and database OK (indexer catching up is
 *    allowed). Exits non-zero if anything is wrong.
 *
 * Options:
 *   --config web/wrangler.fork.jsonc   use another wrangler config (the fork rehearsal; see docs/LAUNCH_DAY.md)
 *   --local                            build, then run `wrangler dev` on :8787 (left running) instead of deploying
 *   --no-deploy                        only check and write the config
 *   --rpc URL                          RPC for the on-chain checks (default: the config's NEXT_PUBLIC_RPC_URL)
 */
import { execSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const web = path.join(root, "web");
const require = createRequire(path.join(web, "package.json"));
const { createPublicClient, getAddress, http, isAddress, parseAbi } = require("viem");

const args = process.argv.slice(2);
const opt = (n) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : null);
const file = args.find((a) => a.endsWith(".json"));
if (!file) {
  console.error("usage: node scripts/set-hub.mjs contracts/deployments/56.json [--config web/wrangler.jsonc] [--local] [--no-deploy]");
  process.exit(2);
}
const configPath = path.resolve(root, opt("config") ?? "web/wrangler.jsonc");
const local = args.includes("--local");
const noDeploy = args.includes("--no-deploy");

const OFFICIAL = {
  agentId: "0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F",
  usdt: "0x55d398326f99059fF775485246999027B3197955",
  feed: "0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE",
};

const die = (msg) => {
  console.error(`set-hub: FAILED: ${msg}`);
  process.exit(1);
};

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
    } else if (c === "/" && text[i + 1] === "*") i = text.indexOf("*/", i + 2) + 1;
    else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

// 1. Deployments file
const dep = JSON.parse(readFileSync(path.resolve(root, file), "utf8"));
if (dep.chainId !== 56) die(`${file} is for chain ${dep.chainId}, not BNB Smart Chain (56)`);
if (!isAddress(dep.AgentPayHub ?? "")) die(`${file} has no AgentPayHub address`);
const hub = getAddress(dep.AgentPayHub);
const deployBlock = Number(dep.deployBlock ?? dep.scriptBlock);
if (!Number.isSafeInteger(deployBlock) || deployBlock <= 0) die(`${file} has no deployBlock (run contracts/script/record-deployment.sh 56)`);
console.log(`set-hub: AgentPayHub ${hub}, deploy block ${deployBlock}`);

// 2. On-chain checks
const configText = readFileSync(configPath, "utf8");
const config = parseJsonc(configText);
const rpc = opt("rpc") ?? config.vars?.NEXT_PUBLIC_RPC_URL ?? "https://bsc-rpc.publicnode.com";
const client = createPublicClient({ transport: http(rpc, { timeout: 15_000 }) });
const abi = parseAbi([
  "function agentId() view returns (address)",
  "function usdt() view returns (address)",
  "function nativeUsdFeed() view returns (address)",
  "function paused() view returns (bool)",
  "function allowedToken(address) view returns (bool)",
  "function owner() view returns (address)",
]);
const [code, chainId] = await Promise.all([client.getCode({ address: hub }), client.getChainId()]);
if (chainId !== 56) die(`RPC ${rpc} is chain ${chainId}, not 56`);
if (!code || code === "0x") die(`no contract code at ${hub} on ${rpc}`);
const read = (functionName, a = []) => client.readContract({ address: hub, abi, functionName, args: a });
const [agentId, usdt, feed, paused, usdtAllowed, owner] = await Promise.all([
  read("agentId"),
  read("usdt"),
  read("nativeUsdFeed"),
  read("paused"),
  read("allowedToken", [OFFICIAL.usdt]),
  read("owner"),
]);
if (getAddress(agentId) !== OFFICIAL.agentId) die(`hub.agentId() is ${agentId}, expected the official Agent ID ${OFFICIAL.agentId}`);
if (getAddress(usdt) !== OFFICIAL.usdt) die(`hub.usdt() is ${usdt}, expected ${OFFICIAL.usdt}`);
if (getAddress(feed) !== OFFICIAL.feed) die(`hub.nativeUsdFeed() is ${feed}, expected Chainlink BNB/USD ${OFFICIAL.feed}`);
if (paused) die("the hub is paused");
if (!usdtAllowed) die("USDT is not allowlisted on the hub");
console.log(`set-hub: on-chain checks OK (owner ${owner})`);

// 3. Config (text replace keeps the comments)
let next = configText;
for (const [k, v] of [
  ["NEXT_PUBLIC_HUB_ADDRESS", hub],
  ["NEXT_PUBLIC_DEPLOY_BLOCK", String(deployBlock)],
]) {
  const re = new RegExp(`("${k}"\\s*:\\s*)"[^"]*"`);
  if (!re.test(next)) die(`${path.relative(root, configPath)} has no "${k}" var`);
  next = next.replace(re, `$1"${v}"`);
}
writeFileSync(configPath, next);
console.log(`set-hub: wrote NEXT_PUBLIC_HUB_ADDRESS and NEXT_PUBLIC_DEPLOY_BLOCK to ${path.relative(root, configPath)}`);
if (noDeploy) process.exit(0);

// 4. Build + deploy (or run locally)
const cfgArg = path.relative(web, configPath) === "wrangler.jsonc" ? "" : ` --config ${JSON.stringify(path.relative(web, configPath))}`;
let base = config.vars?.NEXT_PUBLIC_SITE_URL ?? "";
if (local) {
  execSync(`node scripts/cf-deploy.mjs --dry-run${cfgArg}`, { cwd: web, stdio: "inherit" });
  const wargs = ["wrangler", "dev", "--port", "8787", "--test-scheduled"];
  if (cfgArg) wargs.push("-c", path.relative(web, configPath));
  const child = spawn("npx", wargs, { cwd: web, detached: true, stdio: "ignore" });
  child.unref();
  console.log(`set-hub: wrangler dev started (pid ${child.pid}); stop it with: kill ${child.pid}`);
  base = "http://127.0.0.1:8787";
} else {
  execSync(`npm run deploy --${cfgArg ? ` ${cfgArg}` : ""}`, { cwd: web, stdio: "inherit" });
}

// 5. Health
const deadline = Date.now() + 180_000;
let last = null;
while (Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 5_000));
  try {
    const res = await fetch(`${base}/api/health`, { headers: { "cache-control": "no-store" } });
    last = await res.json();
    if (last.launched && last.hubDeployed && last.rpc?.ok && last.db?.ok && last.hub && getAddress(last.hub) === hub) {
      console.log(`set-hub: health OK at ${base} (commit ${last.commit}, indexer at block ${last.indexer?.lastIndexedBlock ?? "?"}, lag ${last.indexer?.lagBlocks ?? "?"})`);
      process.exit(0);
    }
  } catch {
    /* not up yet */
  }
}
die(`${base}/api/health did not turn green within 3 minutes. Last answer: ${JSON.stringify(last)?.slice(0, 600)}`);
