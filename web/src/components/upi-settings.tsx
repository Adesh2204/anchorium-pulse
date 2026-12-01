"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IndianRupee, Trash2 } from "lucide-react";
import { useState } from "react";
import { isValidUpiName, isValidVpa } from "@/lib/upi";
import { Button, Card, Field, Pill, inputClass } from "./ui";

type Claim = { amountInr: string; note: string; ref: string | null; at: string };
type MeUpi = { ok: boolean; upi: { vpa: string; name: string } | null; claims: Claim[]; error?: string };

async function call(method: "GET" | "PUT" | "DELETE", body?: unknown): Promise<MeUpi> {
  const res = await fetch("/api/upi/me", {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json()) as MeUpi;
  if (!json.ok) throw new Error(json.error ?? "Something went wrong.");
  return json;
}

/**
 * Dashboard card: opt in to receiving UPI on your pay page. Off by default, consent required, removable any time.
 * Only for wallet sign-ins, because the UPI ID is tied to the wallet behind your .ai name.
 */
export function UpiSettings({ walletSignIn }: { walletSignIn: boolean }) {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ["upi-me"], queryFn: () => call("GET"), enabled: walletSignIn, staleTime: 30_000 });
  const [vpa, setVpa] = useState("");
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  const [editing, setEditing] = useState(false);

  const save = useMutation({
    mutationFn: () => call("PUT", { vpa, name, consent }),
    onSuccess: () => {
      setEditing(false);
      setConsent(false);
      void qc.invalidateQueries({ queryKey: ["upi-me"] });
    },
  });
  const remove = useMutation({
    mutationFn: () => call("DELETE"),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["upi-me"] }),
  });

  const upi = me.data?.upi ?? null;
  const valid = isValidVpa(vpa) && isValidUpiName(name) && consent;

  return (
    <Card className="space-y-4">
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold text-mist-50">
          <IndianRupee className="size-4 text-pulse-300" aria-hidden /> Get paid by UPI too <span className="text-xs font-normal text-mist-500">optional</span>
        </h2>
        <p className="mt-1 text-[13px] leading-relaxed text-mist-400">
          Add your UPI ID and people paying your .ai name can choose UPI. The money goes from their bank to yours in their own UPI app;
          we never touch it. We show your UPI ID only on your pay page, and you can remove it any time.
        </p>
      </div>

      {!walletSignIn ? (
        <p className="text-sm text-mist-400">Sign in with your wallet to add a UPI ID. It&apos;s tied to the wallet behind your .ai name.</p>
      ) : me.isPending ? (
        <p className="text-sm text-mist-500">Loading…</p>
      ) : upi && !editing ? (
        <div className="space-y-3">
          <div className="rounded-xl border border-white/[0.08] p-3 text-sm">
            <p className="font-mono text-mist-50">{upi.vpa}</p>
            <p className="mt-0.5 text-mist-400">Shown to payers as {upi.name}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setVpa(upi.vpa);
                setName(upi.name);
                setEditing(true);
              }}
            >
              Change
            </Button>
            <Button variant="ghost" onClick={() => remove.mutate()} loading={remove.isPending}>
              <Trash2 className="size-4" aria-hidden /> Remove UPI ID
            </Button>
          </div>
          {remove.error ? <p className="text-sm text-rose-300">{(remove.error as Error).message}</p> : null}
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) save.mutate();
          }}
        >
          <Field label="Your UPI ID" htmlFor="upi-vpa" hint={vpa && !isValidVpa(vpa) ? "It looks like name@bank." : "Find it in your UPI app's profile."}>
            <input id="upi-vpa" className={inputClass} autoComplete="off" inputMode="email" value={vpa} onChange={(e) => setVpa(e.target.value.trim())} />
          </Field>
          <Field label="Name to show payers" htmlFor="upi-name" hint="Use the name your bank shows, so payers can check it matches.">
            <input id="upi-name" className={inputClass} maxLength={50} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <label className="flex items-start gap-2.5 text-[13px] leading-relaxed text-mist-300">
            <input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            I agree that Anchorium Pulse stores this UPI ID and name and shows them to people paying my .ai name.
          </label>
          {save.error ? <p className="text-sm text-rose-300">{(save.error as Error).message}</p> : null}
          <div className="flex gap-2">
            <Button type="submit" disabled={!valid} loading={save.isPending}>
              Save UPI ID
            </Button>
            {editing ? (
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            ) : null}
          </div>
        </form>
      )}

      {upi && me.data?.claims.length ? (
        <div className="border-t border-white/[0.06] pt-3">
          <p className="text-sm font-medium text-mist-50">UPI payments people told you about</p>
          <ul className="mt-2 space-y-2">
            {me.data.claims.map((c, i) => (
              <li key={`${c.at}-${i}`} className="flex flex-wrap items-center gap-2 text-sm text-mist-300">
                <span className="tabular font-semibold text-mist-50">₹{c.amountInr}</span>
                {c.note ? <span>· {c.note}</span> : null}
                {c.ref ? <span className="font-mono text-xs text-mist-400">ref {c.ref}</span> : null}
                <Pill tone="amber">UPI · confirmed by payer</Pill>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-mist-500">We can&apos;t see bank payments. Check each one in your UPI app before you rely on it.</p>
        </div>
      ) : null}
    </Card>
  );
}
