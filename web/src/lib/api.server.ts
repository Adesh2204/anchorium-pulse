import { NextResponse } from "next/server";
import type { ApiResult } from "./orders.server";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BODY_BYTES = 16_384;

/** Runs a route body, mapping its ApiResult to JSON and any unexpected throw to a generic 500. */
export async function respond(tag: string, run: () => Promise<ApiResult>): Promise<NextResponse> {
  try {
    const { status, body } = await run();
    return NextResponse.json(body, { status, headers: NO_STORE });
  } catch (error) {
    console.error(`[${tag}]`, error);
    return NextResponse.json({ ok: false, error: "Something went wrong. Please try again." }, { status: 500, headers: NO_STORE });
  }
}

/** Small JSON request bodies only; anything unparsable becomes null (and fails validation as a 400). */
export async function readJsonBody(request: Request): Promise<unknown> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return null;
  try {
    const text = await request.text();
    return text.length > MAX_BODY_BYTES ? null : JSON.parse(text);
  } catch {
    return null;
  }
}
