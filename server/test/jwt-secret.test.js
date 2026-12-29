const assert = require("node:assert/strict");
const { test } = require("node:test");
const { ensureJwtSecret } = require("../src/config/jwtSecret");

test("keeps a configured JWT secret unchanged without warning", () => {
  const env = { JWT_SECRET: "configured-secret" };
  const warnings = [];

  assert.equal(ensureJwtSecret(env, (message) => warnings.push(message)), "configured-secret");
  assert.equal(env.JWT_SECRET, "configured-secret");
  assert.deepEqual(warnings, []);
});

test("generates a cryptographically random ephemeral JWT secret when missing", () => {
  const env = {};
  const warnings = [];

  const secret = ensureJwtSecret(env, (message) => warnings.push(message));

  assert.match(secret, /^[a-f0-9]{96}$/);
  assert.equal(env.JWT_SECRET, secret);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /invalidated when this process restarts/);
});
