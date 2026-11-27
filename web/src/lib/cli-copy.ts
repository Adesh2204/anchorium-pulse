import type { AppConfig } from "./config-types";
import { bawScript, castSendCommand, type TxStep } from "./hub-calls";

/**
 * Text placed on the clipboard by every "Copy baw CLI" button. Mainnet: the exact baw preview command(s).
 * Local mode: the same baw command for reference plus the runnable Anvil equivalent (unlocked test account).
 */
export function cliClipboardText(cfg: AppConfig, steps: TxStep[], from: string | null | undefined): string {
  const baw = bawScript(steps, from);
  if (cfg.mode !== "local") return baw;
  const sender = from || "<ANVIL_ACCOUNT>";
  const cast = steps.map((s) => castSendCommand(s, sender, cfg.rpcUrl)).join("\n");
  return `# Agentic Wallet (BSC mainnet, chain 56). The hub address below is your LOCAL one: reference only.\n${baw}\n\n# Local Anvil equivalent (unlocked test account, no key needed):\n${cast}`;
}
