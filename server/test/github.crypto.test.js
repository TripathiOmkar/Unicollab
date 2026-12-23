const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  decryptSecret,
  encryptSecret,
  hashState,
} = require("../src/services/githubCrypto.service");

const originalKey = process.env.GITHUB_TOKEN_ENCRYPTION_KEY;
process.env.GITHUB_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

test("GitHub secrets encrypt and decrypt with authenticated encryption", () => {
  const secret = "sensitive-access-token";
  const encrypted = encryptSecret(secret);

  assert.notEqual(encrypted.ciphertext, Buffer.from(secret).toString("base64"));
  assert.equal(decryptSecret(encrypted), secret);
  assert.notEqual(hashState("one-time-state"), "one-time-state");
});

test("GitHub secret ciphertext rejects tampering", () => {
  const encrypted = encryptSecret("token");
  encrypted.ciphertext = Buffer.from("tampered").toString("base64");

  assert.throws(() => decryptSecret(encrypted));
});

test("GitHub secret encryption rejects missing and invalid keys", (t) => {
  t.after(() => {
    if (originalKey === undefined) delete process.env.GITHUB_TOKEN_ENCRYPTION_KEY;
    else process.env.GITHUB_TOKEN_ENCRYPTION_KEY = originalKey;
  });

  delete process.env.GITHUB_TOKEN_ENCRYPTION_KEY;
  assert.throws(() => encryptSecret("token"), /not configured/);

  process.env.GITHUB_TOKEN_ENCRYPTION_KEY = Buffer.alloc(16, 1).toString("base64");
  assert.throws(() => encryptSecret("token"), /32-byte key/);
});
