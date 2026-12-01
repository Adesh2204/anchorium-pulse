// Unit tests for the direct-UPI helpers. Run: npm run test:unit
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildUpiLink, isValidUpiName, isValidVpa, maskVpa, upiAmount, upiNote } from "../src/lib/upi.ts";

test("UPI IDs: handle@psp only", () => {
  for (const ok of ["name@okaxis", "first.last-1@ybl", "AB_12@paytm", "9876543210@upi"]) assert.ok(isValidVpa(ok), ok);
  for (const no of ["", "name", "@okaxis", "a@okaxis", "name@", "name@1bank", "na me@okaxis", "name@ok axis", "name@@okaxis", "x".repeat(300) + "@upi"])
    assert.ok(!isValidVpa(no), no);
});

test("display names: letters, spaces and . ' - only", () => {
  assert.ok(isValidUpiName("Priyanka S."));
  assert.ok(isValidUpiName("अनन्या"));
  assert.ok(!isValidUpiName("A"));
  assert.ok(!isValidUpiName("Name <script>"));
  assert.ok(!isValidUpiName("1abc"));
});

test("amounts: 2 decimals, positive, capped", () => {
  assert.equal(upiAmount("250"), "250.00");
  assert.equal(upiAmount("250.5"), "250.50");
  assert.equal(upiAmount("0"), null);
  assert.equal(upiAmount("-5"), null);
  assert.equal(upiAmount("1.234"), null);
  assert.equal(upiAmount("100001"), null);
  assert.equal(upiAmount("1e3"), null);
});

test("notes: plain text, 50 chars max", () => {
  assert.equal(upiNote("  Dinner   & cab "), "Dinner & cab");
  assert.equal(upiNote("a<b>c\"d"), "abcd");
  assert.equal(upiNote("x".repeat(80)).length, 50);
});

test("link: every field URL-encoded, cu=INR, invalid input → null", () => {
  assert.equal(
    buildUpiLink({ vpa: "Name@OkAxis", name: "Asha K & Co", amount: "250", note: "Rent / June" }),
    "upi://pay?pa=name%40okaxis&pn=Asha%20K%20%26%20Co&am=250.00&cu=INR&tn=Rent%20%2F%20June",
  );
  assert.equal(buildUpiLink({ vpa: "name@okaxis", name: "Asha", amount: "10" }), "upi://pay?pa=name%40okaxis&pn=Asha&am=10.00&cu=INR");
  assert.equal(buildUpiLink({ vpa: "bad", name: "Asha", amount: "10" }), null);
  assert.equal(buildUpiLink({ vpa: "name@okaxis", name: "Asha", amount: "0" }), null);
});

test("mask keeps the PSP and hides most of the handle", () => {
  assert.equal(maskVpa("abcdefgh@okaxis"), "ab•••••h@okaxis");
  assert.equal(maskVpa("abc@ybl"), "a••@ybl");
});
