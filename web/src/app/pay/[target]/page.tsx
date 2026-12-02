import type { Metadata } from "next";
import { PayShellPage } from "@/components/pages/shell-pages";

export const metadata: Metadata = { title: "Pay" };

/** One prebuilt shell for every id: the Worker serves it for /pay/<anything>, the browser reads the id. */
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ target: "_" }];
}

export default function Page() {
  return <PayShellPage />;
}
