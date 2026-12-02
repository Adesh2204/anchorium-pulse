// Unit tests for the sponsor escrow memo (Guest Checkout). Run: npm run test:unit
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { linkMemo, orderMemo, parseOrderMemo, sponsorCommitment } from "../src/lib/shop-shared.ts";

test("commitment = first 16 hex of SHA-256('anchorium-pulse/upi:<id>:<upi lower case>'), as SKILL.md documents", async () => {
  const want = createHash("sha256").update("anchorium-pulse/upi:GABCD234:holder@okicici").digest("hex").slice(0, 16);
  assert.equal(await sponsorCommitment("GABCD234", " Holder@OKICICI "), want);
});

test("the memo round-trips and fits the hub's 64-byte limit", async () => {
  const memo = await orderMemo("GABCD234", "someone.with.a.long.upi.handle@okhdfcbank");
  assert.ok(new TextEncoder().encode(memo).length <= 64);
  const parsed = parseOrderMemo(memo);
  assert.equal(parsed?.orderId, "GABCD234");
  assert.equal(parsed?.commitment, await sponsorCommitment("GABCD234", "someone.with.a.long.upi.handle@okhdfcbank"));
});

test("a different UPI ID gives a different commitment (no front-running a bind)", async () => {
  assert.notEqual(await sponsorCommitment("GABCD234", "a@okicici"), await sponsorCommitment("GABCD234", "b@okicici"));
  assert.notEqual(await sponsorCommitment("GABCD234", "a@okicici"), await sponsorCommitment("GABCD235", "a@okicici"));
});

test("parseOrderMemo rejects anything else", () => {
  for (const m of ["", "ORDER:GABCD234", "ORDER:gabcd234:0123456789abcdef", "ORDER:GABCD234:0123", "L:abc dinner"]) assert.equal(parseOrderMemo(m), null);
});

test("link memo stays within 64 bytes, even with multi-byte notes", () => {
  const memo = linkMemo("abcdefghjk", "₹".repeat(40));
  assert.ok(new TextEncoder().encode(memo).length <= 64);
  assert.ok(memo.startsWith("L:abcdefghjk"));
});
