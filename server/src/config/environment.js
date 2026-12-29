const { getClientOrigins } = require("./clientOrigins");

const REQUIRED_ENV_VARS = [
  "MONGO_URI",
];

const validateEnvironment = (env = process.env) => {
  const missing = REQUIRED_ENV_VARS.filter(
    (key) => typeof env[key] !== "string" || env[key].trim() === ""
  );
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(", ")}.`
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
