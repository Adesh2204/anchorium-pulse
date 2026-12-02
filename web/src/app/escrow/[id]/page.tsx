import type { Metadata } from "next";
import { EscrowShellPage } from "@/components/pages/shell-pages";

export const metadata: Metadata = { title: "Escrow" };

/** One prebuilt shell for every id: the Worker serves it for /escrow/<anything>, the browser reads the id. */
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ id: "_" }];
}

export default function Page() {
  return <EscrowShellPage />;
}
