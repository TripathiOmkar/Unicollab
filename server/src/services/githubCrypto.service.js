const crypto = require("crypto");

const getEncryptionKey = () => {
  const configuredKey = process.env.GITHUB_TOKEN_ENCRYPTION_KEY;
  if (!configuredKey) {
    throw new Error("GITHUB_TOKEN_ENCRYPTION_KEY is not configured.");
  }

  const key = Buffer.from(configuredKey, "base64");
  if (key.length !== 32) {
    throw new Error(
      "GITHUB_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key."
    );
  }
  return key;
};

const encryptSecret = (value) => {
  if (typeof value !== "string" || !value) {
    throw new TypeError("Only non-empty string secrets can be encrypted.");
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
};

const decryptSecret = ({ ciphertext, iv, tag }) => {
  if (!ciphertext || !iv || !tag) {
    throw new TypeError("Encrypted secret data is incomplete.");
  }

  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    getEncryptionKey(),
    Buffer.from(iv, "base64")
  );
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
};

const hashState = (state) =>
  crypto.createHash("sha256").update(state, "utf8").digest("hex");

module.exports = {
  encryptSecret,
  decryptSecret,
  hashState,
};
