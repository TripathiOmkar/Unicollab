const mongoose = require("mongoose");
const { resolveMongoUri } = require("./mongoUri");

const getMongoErrorDetails = (error) => {
  const pending = [error];
  const seen = new Set();
  const errors = [];

  while (pending.length > 0) {
    const current = pending.pop();
    if (!current || typeof current !== "object" || seen.has(current)) {
      continue;
    }

    seen.add(current);
    errors.push(current);
    pending.push(current.cause, current.reason, current.error);
    if (current.servers instanceof Map) {
      pending.push(...current.servers.values());
    } else if (current.servers && typeof current.servers === "object") {
      pending.push(...Object.values(current.servers));
    }
    if (Array.isArray(current.errors)) {
      pending.push(...current.errors);
    }
  }

  return errors;
};

const describeMongoConnectionError = (error) => {
  const errors = getMongoErrorDetails(error);
  const messages = errors
    .map((item) => `${item.codeName || ""} ${item.message || ""}`)
    .join(" ");

  if (errors.some((item) => item.name === "MongoParseError")) {
    return "[DB] MongoParseError: the MongoDB URI or its options are invalid. Check the URI format, database name, and percent-encode special characters in credentials.";
  }

  if (
    errors.some((item) => ["ENOTFOUND", "EAI_AGAIN"].includes(item.code)) ||
    /\bENOTFOUND\b|\bEAI_AGAIN\b/.test(messages)
  ) {
    return "[DB] MongoDB DNS/SRV lookup failed (ENOTFOUND/EAI_AGAIN). Check the Atlas hostname, cluster state, and DNS resolution from the service.";
  }

  if (
    errors.some(
      (item) =>
        item.code === 18 ||
        item.codeName === "AuthenticationFailed"
    ) ||
    /authentication failed|bad auth|sasl authentication/i.test(messages)
  ) {
    return "[DB] MongoDB authentication failed. Check the Atlas database username/password and database-user permissions; URL-encode special characters in credentials.";
  }

  if (
    errors.some(
      (item) =>
        item.name === "MongooseServerSelectionError" ||
        item.name === "MongoNetworkError" ||
        ["ETIMEDOUT", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH"].includes(item.code)
    )
  ) {
    return "[DB] MongoDB server selection/network failure. Check that the Atlas cluster is available, the Render service can reach it, and Atlas Network Access allows the service's outbound IP addresses.";
  }

  const cause = errors[0] || {};
  const errorCode = cause.code ? `, code ${cause.code}` : "";
  return `[DB] MongoDB connection failed (${cause.name || "connection error"}${errorCode}). Check the Atlas URI, cluster availability, network access, and database user.`;
};

mongoose.connection.on("disconnected", () => {
  console.warn("[DB] MongoDB connection lost; waiting for Mongoose to reconnect.");
});

mongoose.connection.on("reconnected", () => {
  console.log("[DB] MongoDB connection restored.");
});

// ============================================================
// CONNECT TO MONGODB
// ============================================================

const connectDB = async () => {
  const mongoUri = resolveMongoUri(process.env);
  if (!mongoUri) {
    throw new Error(
      "Missing required environment variable: MONGO_URI. Set it in the Render Dashboard environment. MONGODB_URI and DATABASE_URL are also accepted aliases."
    );
  }

  try {
    await mongoose.connect(mongoUri, {
      // Fail fast on connection issues and keep the pool bounded.
      serverSelectionTimeoutMS: 10000,  // 10 s — fail fast on bad URI
      socketTimeoutMS: 45000,           // keep connection alive
      maxPoolSize: 10,
    });

    console.log("[DB] MongoDB connected successfully.");
  } catch (error) {
    throw new Error(describeMongoConnectionError(error), { cause: error });
  }
};

// ============================================================
// GRACEFUL SHUTDOWN
// ============================================================

const disconnectDB = async () => {
  try {
    await mongoose.connection.close();
    console.log("[DB] MongoDB connection closed.");
  } catch (error) {
    console.error("[DB] Error closing MongoDB connection:", error.message);
  }
};

module.exports = {
  connectDB,
  disconnectDB,
  describeMongoConnectionError,
};
