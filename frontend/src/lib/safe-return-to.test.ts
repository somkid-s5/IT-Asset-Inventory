import { test } from "node:test";
import assert from "node:assert/strict";
import { getSafeReturnTo } from "./safe-return-to";

const origin = "https://sysops.example.internal";

test("preserves a normalized same-origin deep link", () => {
  assert.equal(
    getSafeReturnTo("/dashboard/assets?search=db-prod#credentials", origin),
    "/dashboard/assets?search=db-prod#credentials",
  );
});

test("rejects external and protocol-relative return destinations", () => {
  for (const candidate of [
    "https://attacker.example/",
    "//attacker.example/",
    "/..//attacker.example/",
    "/%2e%2e//attacker.example/",
    "/\\\\attacker.example/",
  ]) {
    assert.equal(getSafeReturnTo(candidate, origin), "/dashboard", candidate);
  }
});

test("uses the dashboard for empty and malformed destinations", () => {
  assert.equal(getSafeReturnTo(null, origin), "/dashboard");
  assert.equal(getSafeReturnTo("javascript:alert(1)", origin), "/dashboard");
});
