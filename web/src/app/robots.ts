import type { MetadataRoute } from "next";

/** Production may be indexed (except the API). Staging and local builds are never indexed. */
export const dynamic = "force-static";

export default function robots(): MetadataRoute.Robots {
  if (process.env.NEXT_PUBLIC_CHAIN_MODE !== "mainnet") return { rules: { userAgent: "*", disallow: "/" } };
  return { rules: { userAgent: "*", allow: "/", disallow: "/api/" } };
}
