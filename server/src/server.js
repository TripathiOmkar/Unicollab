// Render injects production variables directly; only load .env for local use.
if (process.env.NODE_ENV !== "production") {
  require("dotenv").config();
}

const http = require("http");
const { Server } = require("socket.io");
const { connectDB, disconnectDB } = require("./config/db");
const { getClientOrigins } = require("./config/clientOrigins");
const { initializeChatSocket } = require("./socket/chat.socket");
const {
  startGitHubSyncWorker,
  stopGitHubSyncWorker,
} = require("./services/githubIntegration.service");

const PORT = Number(process.env.PORT || 3000);

// ============================================================
// BOOT SEQUENCE
// ============================================================
// The HTTP server is started ONLY after MongoDB successfully
// connects. This prevents the server from accepting requests
// before the database is ready.

const start = async () => {
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
    throw new Error("PORT must be a valid TCP port.");
  }
  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET environment variable is required.");
  }
  if (process.env.NODE_ENV === "production" && process.env.JWT_SECRET.length < 32) {
    throw new Error("JWT_SECRET must be at least 32 characters in production.");
  }

  const allowedOrigins = getClientOrigins();
  await connectDB();

  const app = require("./app");
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: {
      origin: allowedOrigins,
      credentials: true,
    },
    maxHttpBufferSize: 64 * 1024,
  });
  initializeChatSocket(io);
  startGitHubSyncWorker();

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[Server] Listening on port ${PORT}.`);
  });

  // ============================================================
  // GRACEFUL SHUTDOWN
  // ============================================================

  const shutdown = async (signal) => {
    console.log(`\n[Server] ${signal} received. Shutting down gracefully…`);
    stopGitHubSyncWorker();

    const shutdownTimer = setTimeout(() => {
      console.error("[Server] Forced shutdown after timeout.");
      process.exit(1);
    }, 10000);

    io.close(async () => {
      clearTimeout(shutdownTimer);
      console.log("[Server] HTTP and Socket.IO servers closed.");
      await disconnectDB();
      process.exit(0);
    });
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT",  () => shutdown("SIGINT"));
};

start().catch((error) => {
  console.error("[Server] Startup failed:", error.message);
  process.exit(1);
});
