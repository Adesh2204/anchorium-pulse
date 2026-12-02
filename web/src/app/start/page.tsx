import type { Metadata } from "next";
import { StartPage } from "@/components/pages/start-page";

export const metadata: Metadata = {
  title: "Start in 60 seconds",
  description: "Get your .ai Agent ID, turn on payments, then pay a friend ₹10 or join a split. A 60-second guide.",
};

export default function Page() {
  return <StartPage />;
}
