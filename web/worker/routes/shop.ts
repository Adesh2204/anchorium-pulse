import { Hono } from "hono";
import type { Env } from "../env";

/** Payment links, guest orders and the Sponsor Desk (WS3). */
export const shop = new Hono<Env>();
