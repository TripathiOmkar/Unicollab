const crypto = require("node:crypto");

const ensureJwtSecret = (env = process.env, warn = console.warn) => {
  if (typeof env.JWT_SECRET === "string" && env.JWT_SECRET.trim()) {
    return env.JWT_SECRET;
  }

  env.JWT_SECRET = crypto.randomBytes(48).toString("hex");
  warn(
    "[Security] JWT_SECRET is not set. Generated an ephemeral runtime secret; tokens will be invalidated when this process restarts. Set JWT_SECRET in Render for persistent sessions."
  );
  return env.JWT_SECRET;
};

module.exports = { ensureJwtSecret };
