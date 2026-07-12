import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { createGuestToken, createSessionToken, verifyGuestToken, verifySessionToken } from "../lib/auth/session";

test("guest identities are unique and signed", () => {
  const a = createGuestToken();
  const b = createGuestToken();
  assert.notEqual(verifyGuestToken(a), verifyGuestToken(b));
  assert.ok(verifyGuestToken(a));
  assert.equal(verifyGuestToken(`${a.slice(0, -1)}x`), null);
});

test("signed user sessions preserve tokenVersion and reject tampering", () => {
  const token = createSessionToken("user-1", 7);
  assert.deepEqual(verifySessionToken(token), { uid: "user-1", tv: 7 });
  assert.equal(verifySessionToken(`${token}x`), null);
});

test("production refuses a weak AUTH_SECRET", () => {
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "--eval", "import('./lib/auth/session.ts')"],
    {
      cwd: process.cwd(),
      env: { ...process.env, NODE_ENV: "production", AUTH_SECRET: "weak" },
      encoding: "utf8",
    }
  );
  assert.notEqual(result.status, 0);
  assert.match(`${result.stderr}${result.stdout}`, /AUTH_SECRET_MISSING_OR_WEAK/);
});
