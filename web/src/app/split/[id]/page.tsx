import type { Metadata } from "next";
import { SplitShellPage } from "@/components/pages/shell-pages";

export const metadata: Metadata = { title: "Split bill" };

/** One prebuilt shell for every id: the Worker serves it for /split/<anything>, the browser reads the id. */
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ id: "_" }];
}

export default function Page() {
  return <SplitShellPage />;
}
