/** Auth constants shared by the server config and the login page. */

/** The OAuth providers we offer, besides wallet sign-in. */
export type OAuthProviderId = "google" | "github";

/** Display order on the login page. `env` is the AUTH_<env>_ID / AUTH_<env>_SECRET pair that turns a provider on. */
export const OAUTH_PROVIDERS: { id: OAuthProviderId; label: string; env: string }[] = [
  { id: "google", label: "Google", env: "GOOGLE" },
  { id: "github", label: "GitHub", env: "GITHUB" },
];

/** httpOnly cookie that holds the one-time Sign-In with Ethereum nonce for this browser. */
export const SIWE_NONCE_COOKIE = "pulse_siwe_nonce";

/** Only same-site paths are allowed as a post-login destination. */
export function safeCallback(raw: string | null | undefined, fallback = "/dashboard"): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return fallback;
  return raw;
}
