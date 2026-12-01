import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import {
  createWorkloadToken,
  getAccessTokenCookie,
  summarizeLatencies,
} from "./api-load-acceptance.mjs";

test("summarizes latency using nearest-rank percentiles", () => {
  assert.deepEqual(summarizeLatencies([10, 1, 9, 2, 8, 3, 7, 4, 6, 5]), {
    count: 10,
    p50Ms: 5,
    p95Ms: 10,
    maxMs: 10,
  });
});

test("creates a short-lived JWT for a persisted synthetic role user", () => {
  const token = createWorkloadToken(
    { id: "synthetic-user-id", username: "load-editor", role: "EDITOR" },
    "ephemeral-acceptance-signing-secret",
    1_800_000_000,
  );
  const [encodedHeader, encodedPayload, signature] = token.split(".");
  const header = JSON.parse(Buffer.from(encodedHeader, "base64url").toString());
  const payload = JSON.parse(
    Buffer.from(encodedPayload, "base64url").toString(),
  );

  assert.deepEqual(header, { alg: "HS256", typ: "JWT" });
  assert.equal(payload.sub, "synthetic-user-id");
  assert.equal(payload.username, "load-editor");
  assert.equal(payload.role, "EDITOR");
  assert.equal(payload.sv, 1);
  assert.equal(payload.exp - payload.iat, 3600);
  assert.equal(
    signature,
    createHmac("sha256", "ephemeral-acceptance-signing-secret")
      .update(`${encodedHeader}.${encodedPayload}`)
      .digest("base64url"),
  );
});

test("rejects empty and invalid latency samples", () => {
  assert.throws(() => summarizeLatencies([]), /at least one latency/);
  assert.throws(
    () => summarizeLatencies([1, Number.NaN]),
    /finite non-negative/,
  );
});

test("extracts only the access token cookie from Set-Cookie headers", () => {
  assert.equal(
    getAccessTokenCookie([
      "theme=dark; Path=/",
      "access_token=synthetic-token; Path=/; HttpOnly; Secure; SameSite=Lax",
    ]),
    "access_token=synthetic-token",
  );
  assert.throws(
    () => getAccessTokenCookie(["theme=dark; Path=/"]),
    /access_token cookie/,
  );
});
