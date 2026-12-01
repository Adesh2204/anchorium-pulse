import type { Metadata } from "next";
import { LegalPage } from "@/components/legal-page";

export const metadata: Metadata = { title: "Privacy", description: "What Anchorium Pulse stores, and what it never stores." };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy note" updated="1 December 2026">
      <p>
        Anchorium Pulse is a hackathon project for the Binance Wallet × BNB Chain Agent ID Hackathon. It is not audited. This note says plainly what
        we keep and what we don&apos;t.
      </p>

      <h2>When you sign in</h2>
      <p>You can sign in with a crypto wallet, Google or GitHub. For each sign-in account we store only:</p>
      <ul>
        <li>which sign-in method you used (wallet, Google or GitHub);</li>
        <li>the account ID that method gives us (for a wallet, your wallet address; for Google or GitHub, their internal account number);</li>
        <li>your wallet address in lower case, if you signed in with a wallet;</li>
        <li>when you first signed in and when you last signed in.</li>
      </ul>
      <p>
        We do <strong>not</strong> store your email address, a hash of your email address, your name or your profile picture. Google or GitHub
        show us your name and email during sign-in; your name is kept only inside the signed session cookie in your own browser, so the
        dashboard can greet you. It is not saved on our servers. Signing out deletes that cookie.
      </p>

      <h2>When you use the app</h2>
      <ul>
        <li>
          <strong>Payments</strong> happen on BNB Smart Chain and are public by nature: the addresses, amounts and times are on the blockchain
          for anyone to see. We keep an index of the app&apos;s own contract events so activity pages load quickly.
        </li>
        <li>
          <strong>Usage steps</strong> (for example &ldquo;connected a wallet&rdquo; or &ldquo;sent a first payment&rdquo;): the step, your wallet
          address if connected, a random browser ID, the invite code you came with and the page. No cookies from third parties, no ad trackers.
        </li>
        <li>
          <strong>Feedback</strong> you choose to send: your rating, your answers and your wallet address if connected.
        </li>
        <li>
          <strong>Early testers wall</strong>: your .ai name is shown only if you tick the consent box, and only after the team approves it.
        </li>
        <li>
          <strong>Error reports</strong>: the error message, the page and a random browser ID, so we can fix bugs.
        </li>
        <li>
          <strong>Abuse protection</strong>: a short, one-way hash of your IP address is kept for a few minutes to rate-limit requests, then
          deleted automatically. We never store the IP address itself.
        </li>
      </ul>

      <h2>What we never do</h2>
      <ul>
        <li>We never ask for, see or store a seed phrase or private key. Every transaction is signed in your own wallet.</li>
        <li>We never hold your money. Funds move only through the on-chain contract.</li>
        <li>We don&apos;t sell or share your data, and there is no public directory of users. Profiles are opt-in.</li>
      </ul>

      <h2>Where data lives and how to delete it</h2>
      <p>
        The app runs on Cloudflare Workers and stores the data above in MongoDB Atlas (Mumbai region). To have your sign-in record, feedback or
        tester entry deleted, open an issue on the project&apos;s GitHub page or contact the team, and tell us the wallet address or sign-in method.
        On-chain transactions can&apos;t be deleted by anyone.
      </p>
    </LegalPage>
  );
}
