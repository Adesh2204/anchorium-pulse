// Unit test for toUserRecord (the stored sign-in record). Run: npm run test:unit
import assert from "node:assert/strict";
import { test } from "node:test";
import { toUserRecord } from "../src/lib/user-record.ts";

const ADDR = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";

test("wallet sign-in stores a lower-cased address as both account id and walletAddress", () => {
  assert.deepEqual(toUserRecord({ provider: "wallet", providerAccountId: ADDR, address: ADDR }), {
    provider: "wallet",
    providerAccountId: ADDR.toLowerCase(),
    walletAddress: ADDR.toLowerCase(),
  });
});

test("OAuth sign-in keeps the opaque account id and has no wallet", () => {
  assert.deepEqual(toUserRecord({ provider: "google", providerAccountId: "117029384756" }), {
    provider: "google",
    providerAccountId: "117029384756",
    walletAddress: null,
  });
});

test("never stores email, an email hash or the profile name", () => {
  const record = toUserRecord({ provider: "github", providerAccountId: "42", name: "Asha Rao", email: "asha@example.com" });
  assert.deepEqual(Object.keys(record).sort(), ["provider", "providerAccountId", "walletAddress"]);
  const json = JSON.stringify(record);
  assert.ok(!json.includes("asha"), "no name or email anywhere in the record");
  assert.ok(!json.includes("@"), "no email address");
});

test("ignores a malformed wallet address instead of storing it", () => {
  assert.equal(toUserRecord({ provider: "github", providerAccountId: "42", address: "0x123" }).walletAddress, null);
});

test("rejects an empty provider or account id", () => {
  assert.throws(() => toUserRecord({ provider: "", providerAccountId: "x" }));
  assert.throws(() => toUserRecord({ provider: "google", providerAccountId: "  " }));
});
