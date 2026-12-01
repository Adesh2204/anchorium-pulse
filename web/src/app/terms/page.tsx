import type { Metadata } from "next";
import { LegalPage } from "@/components/legal-page";

export const metadata: Metadata = { title: "Terms", description: "Plain-English terms for using Anchorium Pulse." };

export default function TermsPage() {
  return (
    <LegalPage title="Terms of use" updated="1 December 2026">
      <p>
        Anchorium Pulse is a hackathon project built for the Binance Wallet × BNB Chain Agent ID Hackathon. By using it you agree to these terms.
      </p>

      <h2>Use small amounts</h2>
      <p>
        The smart contract and the app have <strong>not been audited</strong>. They may contain bugs. Only send amounts you are comfortable losing
        (we suggest ₹10–₹50). Practice mode on BSC testnet uses test tokens with no real value.
      </p>

      <h2>You are in control, and responsible</h2>
      <ul>
        <li>Every payment is signed in your own wallet. Check the recipient, the amount and the network before you confirm.</li>
        <li>On-chain payments are final. We can&apos;t reverse, refund or cancel a transaction for you.</li>
        <li>Escrow funds follow the contract&apos;s rules (release, cancel, or refund after the deadline), not our discretion.</li>
        <li>You pay the blockchain network fee (gas). The app charges no protocol fee.</li>
      </ul>

      <h2>What the app is not</h2>
      <ul>
        <li>Not a bank, exchange or wallet provider. We never hold your funds or keys.</li>
        <li>
          Not financial advice. ₹, $ and € amounts are labels; value moves in BNB or USDT at the quoted rate, which can change before your
          transaction confirms.
        </li>
        <li>Not affiliated with Binance, BNB Chain, Google or GitHub. &ldquo;Works with Binance Wallet&rdquo; and &ldquo;on BNB Chain&rdquo; are plain facts.</li>
      </ul>

      <h2>Fair use</h2>
      <p>
        Don&apos;t use the app for anything illegal, to defraud anyone, or to send scripted or fake activity. We may block abusive traffic. The
        service is provided &ldquo;as is&rdquo;, without warranties, and may change or stop after the hackathon.
      </p>

      <h2>Questions</h2>
      <p>Open an issue on the project&apos;s GitHub page. Our privacy note explains what we store.</p>
    </LegalPage>
  );
}
