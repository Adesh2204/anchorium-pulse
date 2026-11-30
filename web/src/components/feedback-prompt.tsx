"use client";

import { Star } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useSelfAccount } from "@/lib/hooks";
import { storedRef, track } from "@/lib/track";
import { useApp } from "./app-context";
import { useToast } from "./toast";
import { Button, Field, Sheet, Segmented, cx, inputClass } from "./ui";

const DONE_KEY = "ap-feedback-done";

function alreadyAsked(address: string): boolean {
  try {
    return (localStorage.getItem(DONE_KEY) ?? "").split(",").includes(address.toLowerCase());
  } catch {
    return false;
  }
}

function markAsked(address: string) {
  try {
    const list = (localStorage.getItem(DONE_KEY) ?? "").split(",").filter(Boolean);
    localStorage.setItem(DONE_KEY, [...new Set([...list, address.toLowerCase()])].join(","));
  } catch {
    /* ignore */
  }
}

/** Three quick questions after a wallet's first transaction, plus an opt-in for the Early testers wall. */
export function FeedbackPrompt() {
  const { cfg } = useApp();
  const self = useSelfAccount();
  const toast = useToast();
  const [ctx, setCtx] = useState<{ hash: string; address: string } | null>(null);
  const [rating, setRating] = useState(0);
  const [confused, setConfused] = useState("");
  const [wouldUse, setWouldUse] = useState<"yes" | "maybe" | "no" | null>(null);
  const [wall, setWall] = useState(false);
  const [sending, setSending] = useState(false);
  const handle = self.data?.profile.active ? self.data.handle : null;

  useEffect(() => {
    const onTx = (e: Event) => {
      const d = (e as CustomEvent<{ hash: string; address: string }>).detail;
      if (d?.address && !alreadyAsked(d.address)) window.setTimeout(() => setCtx(d), 1_800);
    };
    window.addEventListener("ap:first-tx", onTx);
    return () => window.removeEventListener("ap:first-tx", onTx);
  }, []);

  const close = useCallback(() => {
    if (ctx) markAsked(ctx.address);
    setCtx(null);
  }, [ctx]);

  const send = async () => {
    if (!ctx || !rating || !wouldUse) return;
    setSending(true);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address: ctx.address, rating, confused, wouldUse, txHash: ctx.hash, ref: storedRef() }),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't send feedback");
      if (wall && handle) {
        await fetch("/api/testers", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: handle, consent: true }) }).catch(() => null);
      }
      track("feedback_sent", { address: ctx.address, chainId: cfg.chainId });
      toast({ kind: "success", title: "Thank you!", body: "That helps us fix the confusing bits first." });
      close();
    } catch (error) {
      toast({ kind: "error", title: "Not sent", body: (error as Error).message });
    } finally {
      setSending(false);
    }
  };

  return (
    <Sheet open={!!ctx} onClose={close} title="How did that go?" description="Three quick questions. Your answers help us fix things for the next person.">
      <div className="space-y-5">
        <Field label="How easy was it?">
          <div className="flex gap-1.5" role="radiogroup" aria-label="Rating from 1 to 5">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={rating === n}
                aria-label={`${n} of 5`}
                onClick={() => setRating(n)}
                className="grid size-11 place-items-center rounded-xl border border-white/[0.08] hover:border-white/20"
              >
                <Star className={cx("size-5", n <= rating ? "fill-pulse-400 text-pulse-400" : "text-mist-500")} aria-hidden />
              </button>
            ))}
          </div>
        </Field>
        <Field label="What confused you, if anything?" htmlFor="fb-confused">
          <textarea
            id="fb-confused"
            className={cx(inputClass, "min-h-20 py-2.5")}
            maxLength={1000}
            value={confused}
            onChange={(e) => setConfused(e.target.value)}
            placeholder="Anything that made you stop and think"
          />
        </Field>
        <Field label="Would you use this again?">
          <Segmented
            value={wouldUse ?? ("" as "yes")}
            onChange={(v) => setWouldUse(v)}
            label="Would you use this again?"
            options={[
              { value: "yes", label: "Yes" },
              { value: "maybe", label: "Maybe" },
              { value: "no", label: "No" },
            ]}
          />
        </Field>
        {handle ? (
          <label className="flex items-start gap-3 text-sm text-mist-300">
            <input type="checkbox" className="mt-1 size-4 accent-pulse-400" checked={wall} onChange={(e) => setWall(e.target.checked)} />
            <span>
              Show <b className="font-semibold text-mist-100">{handle}.ai</b> on the Early testers wall. Optional. Only your name is shown, and you can ask us to remove it.
            </span>
          </label>
        ) : null}
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={close}>
            Skip
          </Button>
          <Button className="flex-1" onClick={() => void send()} disabled={!rating || !wouldUse} loading={sending}>
            Send feedback
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
