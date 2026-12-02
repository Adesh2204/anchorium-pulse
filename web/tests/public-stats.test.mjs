// Unit test for countPublicActivity (public stats with team wallets excluded). Run: npm run test:unit
import assert from "node:assert/strict";
import { test } from "node:test";
import { countPublicActivity } from "../src/lib/public-stats.ts";

const A = "0x00000000000000000000000000000000000000aa";
const B = "0x00000000000000000000000000000000000000bb";
const TEAM = "0x00000000000000000000000000000000000000cc";

test("counts every real action and sums payment + split volume", () => {
  const r = countPublicActivity(
    [
      { name: "ProfileActivated", args: { user: A } },
      { name: "PaymentSent", args: { payer: A, recipient: B, usdValueE8: "150000000" } },
      { name: "SplitCreated", args: { id: "1", creator: B } },
      { name: "SplitSharePaid", args: { id: "1", payer: A, usdValueE8: "50000000" } },
    ],
    new Set(),
  );
  assert.equal(r.actions, 4);
  assert.equal(r.usdVolumeE8, 200000000n);
});

test("team wallets never count, as actor of any event", () => {
  const r = countPublicActivity(
    [
      { name: "PaymentSent", args: { payer: TEAM, recipient: A, usdValueE8: "999" } },
      { name: "EscrowCreated", args: { id: "7", payer: TEAM, payee: A } },
      { name: "EscrowReleased", args: { id: "7", payee: A, newTrustScore: "1" } },
      { name: "PaymentSent", args: { payer: A, recipient: TEAM, usdValueE8: "100" } },
    ],
    new Set([TEAM]),
  );
  // Only A's payment to the team wallet counts (A is a real user).
  assert.equal(r.actions, 1);
  assert.equal(r.usdVolumeE8, 100n);
});

test("escrow cancel is the payee's action, refund the payer's", () => {
  const r = countPublicActivity(
    [
      { name: "EscrowCreated", args: { id: "1", payer: A, payee: TEAM } },
      { name: "EscrowCancelled", args: { id: "1" } },
      { name: "EscrowCreated", args: { id: "2", payer: TEAM, payee: A } },
      { name: "EscrowRefunded", args: { id: "2" } },
    ],
    new Set([TEAM]),
  );
  // Counted: A creates #1. Not counted: team cancels #1 (payee), team creates #2, refund of #2 (payer = team).
  assert.equal(r.actions, 1);
});

test("unknown events and missing USD values add nothing", () => {
  const r = countPublicActivity([{ name: "UserFirstSeen", args: { user: A } }, { name: "PaymentSent", args: { payer: A } }], new Set());
  assert.equal(r.actions, 1);
  assert.equal(r.usdVolumeE8, 0n);
});
