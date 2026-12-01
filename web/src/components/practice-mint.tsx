"use client";

import { FlaskConical } from "lucide-react";
import { useState } from "react";
import { encodeFunctionData, parseAbi, type Address } from "viem";
import { useConnection } from "wagmi";
import { useSelfAccount, useTxRunner } from "@/lib/hooks";
import { track } from "@/lib/track";
import { useApp } from "./app-context";
import { Button, Field, inputClass } from "./ui";

/**
 * STAGING ONLY (NEXT_PUBLIC_CHAIN_MODE=testnet). Mints a mock Agent ID on the staging hub's test contract.
 * Only rendered behind a build-time check, so a mainnet build drops this file entirely (CI greps for it).
 */
const stagingMintAbi = parseAbi(["function mint(address to, string handle) returns (uint256)"]);
const STAGING_FAUCET_URL = "https://www.bnbchain.org/en/testnet-faucet";
const HANDLE_RE = /^[a-z0-9]{3,15}$/;

export function PracticeMint() {
  const { cfg } = useApp();
  const { address } = useConnection();
  const self = useSelfAccount();
  const tx = useTxRunner();
  const [handle, setHandle] = useState("");
  const valid = HANDLE_RE.test(handle);

  const mint = async () => {
    if (!cfg.agentId || !address || !valid) return;
    const data = encodeFunctionData({ abi: stagingMintAbi, functionName: "mint", args: [address as Address, handle] });
    const res = await tx.run([{ label: `Mint staging ID ${handle}.ai`, to: cfg.agentId, data, value: 0n }], null);
    if (res) {
      track("claim_completed", { address, chainId: cfg.chainId });
      await self.refetch();
    }
  };

  return (
    <div className="space-y-4 rounded-xl border border-white/[0.08] bg-ink-950 p-4 text-sm text-mist-300" data-testid="staging-mint">
      <div>
        <p className="flex items-center gap-2 text-[15px] font-semibold text-mist-50">
          <FlaskConical className="size-4 text-pulse-300" aria-hidden /> Staging: mint a test Agent ID
        </p>
        <p className="mt-1">This is the staging build on the test network. Nothing here is real money.</p>
      </div>
      <Field label="Test name" htmlFor="staging-handle" hint={handle && !valid ? "3 to 15 lowercase letters or digits." : "Taken names fail."}>
        <div className="flex items-center gap-2">
          <input
            id="staging-handle"
            className={inputClass}
            value={handle}
            onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 15))}
            autoComplete="off"
          />
          <span className="text-mist-400">.ai</span>
        </div>
      </Field>
      <Button className="w-full" onClick={() => void mint()} disabled={!valid} loading={tx.busy}>
        Mint test ID
      </Button>
      <p className="text-xs text-mist-500">
        Gas on the test network:{" "}
        <a href={STAGING_FAUCET_URL} target="_blank" rel="noreferrer" className="underline underline-offset-2">
          official test faucet
        </a>
        .
      </p>
    </div>
  );
}
