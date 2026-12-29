const DEFAULT_DEVELOPMENT_ORIGIN = "http://localhost:5173";

const getClientOrigins = () => {
  const configuredOrigins = process.env.CLIENT_ORIGIN;
  if (!configuredOrigins) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("CLIENT_ORIGIN must be set in production.");
    }
    return [DEFAULT_DEVELOPMENT_ORIGIN];
  }

  const origins = configuredOrigins
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (origins.length === 0) {
    throw new Error("CLIENT_ORIGIN must contain at least one frontend origin.");
  }

  return origins.map((origin) => {
    let parsedOrigin;
    try {
      parsedOrigin = new URL(origin);
    } catch {
      throw new Error("CLIENT_ORIGIN must contain valid frontend origins.");
    }

    if (
      parsedOrigin.origin !== origin ||
      (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") ||
      (process.env.NODE_ENV === "production" && parsedOrigin.protocol !== "https:")
    ) {
      throw new Error("CLIENT_ORIGIN must contain exact HTTPS origins in production.");
    }

    return parsedOrigin.origin;
  });
};

module.exports = { getClientOrigins };
