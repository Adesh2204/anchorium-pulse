import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      /** "wallet", "google" or "github". */
      provider?: string;
      /** Checksummed address for wallet sign-ins. */
      address?: string;
    } & DefaultSession["user"];
  }
  interface User {
    address?: string;
  }
}
