"use client";

import { Download } from "lucide-react";
import { xIntentUrl } from "@/lib/receipt-shared";
import { CopyButton } from "./ui";

/** Buttons for the public /receipt share page. */
export function ShareActions({ shareUrl, imageUrl, postText }: { shareUrl: string; imageUrl: string | null; postText: string }) {
  return (
    <div className="space-y-2">
      <a
        href={xIntentUrl(postText, shareUrl)}
        target="_blank"
        rel="noopener noreferrer"
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-mist-50 px-4 py-2 text-center text-sm font-medium leading-tight text-ink-950 transition-colors hover:bg-white"
      >
        <svg viewBox="0 0 24 24" className="size-4 shrink-0" aria-hidden>
          <path fill="currentColor" d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
        </svg>
        <span>Post Receipt on X</span>
      </a>
      <div className="grid grid-cols-2 gap-2">
        <CopyButton text={shareUrl} label="Copy link" size="md" />
        <a
          href={imageUrl ?? undefined}
          aria-disabled={!imageUrl}
          download="anchorium-pulse-receipt.png"
          className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-white/[0.12] text-sm font-medium text-mist-50 transition-colors hover:border-white/20 hover:bg-white/[0.04]"
        >
          <Download className="size-4" aria-hidden /> Download PNG
        </a>
      </div>
    </div>
  );
}
