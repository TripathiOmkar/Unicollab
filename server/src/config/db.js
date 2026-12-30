const mongoose = require("mongoose");
const { resolveMongoUri } = require("./mongoUri");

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
    const errorCode = error.code ? `, code ${error.code}` : "";
    throw new Error(
      `MongoDB connection failed (${error.name || "connection error"}${errorCode}). Check the Atlas URI, IP access list, and database user.`
    );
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

module.exports = { connectDB, disconnectDB };
