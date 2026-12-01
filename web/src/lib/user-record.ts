/**
 * What we keep about a person when they sign in. Pure (no imports) so it can be unit-tested with plain Node.
 *
 * Launch rule (see /privacy): store the sign-in method, the provider's opaque account id, the wallet address (lower case,
 * wallet sign-ins only) and timestamps. Never the email, a hash of the email or the profile name: the display name lives
 * only in the signed session cookie in the user's own browser.
 */

/** What the auth layer knows about a sign-in. Name and email may be present but are deliberately ignored. */
export type SignInInput = {
  provider: string;
  providerAccountId: string;
  address?: string | null;
  name?: string | null;
  email?: string | null;
};

/** The stored fields we set on every sign-in. createdAt / lastSeenAt are added by the upsert. */
export type UserRecord = {
  provider: string;
  providerAccountId: string;
  walletAddress: string | null;
};

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function toUserRecord(input: SignInInput): UserRecord {
  const provider = input.provider.trim().toLowerCase();
  const providerAccountId = input.providerAccountId.trim();
  if (!provider || !providerAccountId) throw new Error("toUserRecord: provider and providerAccountId are required");
  const address = input.address?.trim();
  return {
    provider,
    // Wallet sign-ins use the address as the account id; store it lower-cased so it matches walletAddress.
    providerAccountId: provider === "wallet" && ADDRESS.test(providerAccountId) ? providerAccountId.toLowerCase() : providerAccountId,
    walletAddress: address && ADDRESS.test(address) ? address.toLowerCase() : null,
  };
}
