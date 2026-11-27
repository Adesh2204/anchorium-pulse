import { headers } from "next/headers";
import { getAppConfig } from "./config.server";

/** Absolute origin for share links and OG images: NEXT_PUBLIC_SITE_URL, else the request's host. */
export async function getBaseUrl(): Promise<string> {
  const site = getAppConfig().siteUrl;
  if (site) return site;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}
