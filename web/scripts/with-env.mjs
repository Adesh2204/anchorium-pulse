#!/usr/bin/env node
/**
 * Runs a command with variables loaded from a dotenv file, without copying secrets anywhere.
 *
 *   node scripts/with-env.mjs ../dev.vars -- npx next dev
 *
 * Values are never printed. Lines are KEY=VALUE; # comments and blank lines are skipped; surrounding quotes are removed.
 * Variables already set in the environment win over the file.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const [file, sep, ...cmd] = process.argv.slice(2);
if (!file || sep !== "--" || cmd.length === 0) {
  console.error("usage: node scripts/with-env.mjs <dotenv-file> -- <command> [args...]");
  process.exit(2);
}

let loaded = 0;
for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith("#")) continue;
  const eq = line.indexOf("=");
  if (eq < 1) continue;
  const key = line.slice(0, eq).trim();
  let value = line.slice(eq + 1).trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
  if (process.env[key] === undefined) {
    process.env[key] = value;
    loaded++;
  }
}
console.error(`with-env: loaded ${loaded} variable(s) from ${file}`);

const child = spawn(cmd[0], cmd.slice(1), { stdio: "inherit", shell: process.platform === "win32", env: process.env });
child.on("exit", (code, signal) => process.exit(signal ? 1 : (code ?? 0)));
