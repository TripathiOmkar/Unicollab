const { getClientOrigins } = require("./clientOrigins");
const { resolveMongoUri } = require("./mongoUri");

const REQUIRED_ENV_VARS = [
  "MONGO_URI",
];

const validateEnvironment = (env = process.env) => {
  resolveMongoUri(env);
  const missing = REQUIRED_ENV_VARS.filter(
    (key) => typeof env[key] !== "string" || env[key].trim() === ""
  );
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable: ${missing.join(", ")}. Set MONGO_URI in the Render Dashboard environment. MONGODB_URI and DATABASE_URL are also accepted aliases.`
    );
  }

  const errors = [];
  if (!["development", "test", "production"].includes(env.NODE_ENV)) {
    errors.push("NODE_ENV must be development, test, or production.");
  }

  let port = 3000;
  if (env.PORT !== undefined && env.PORT !== "") {
    port = Number(env.PORT);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      errors.push("PORT must be a valid TCP port.");
    }
  }

  let clientOrigins;
  try {
    clientOrigins = getClientOrigins(env);
  } catch (error) {
    errors.push(error.message);
  }

  if (errors.length > 0) {
    throw new Error(errors.join(" "));
  }

  return { port, clientOrigins };
};

module.exports = { REQUIRED_ENV_VARS, validateEnvironment };
