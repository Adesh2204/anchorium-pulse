import { RedirectToDashboard } from "@/components/pages/redirect-home";

export const dynamicParams = false;

export function generateStaticParams() {
  return [{ id: "_" }];
}

export default function Page() {
  return <RedirectToDashboard />;
}
