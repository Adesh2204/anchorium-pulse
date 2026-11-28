import Link from "next/link";
import { Card } from "@/components/ui";

export default function NotFound() {
  return (
    <Card className="mx-auto max-w-xl text-center">
      <h1 className="text-xl font-semibold text-mist-50">Page not found</h1>
      <p className="mt-1 text-sm text-mist-400">That link doesn&apos;t lead anywhere on Anchorium Pulse.</p>
      <Link
        href="/"
        className="mt-5 inline-flex h-11 items-center justify-center rounded-xl border border-white/[0.12] px-4 text-sm font-medium text-mist-50 transition-colors hover:border-white/20 hover:bg-white/[0.04]"
      >
        Go home
      </Link>
    </Card>
  );
}
