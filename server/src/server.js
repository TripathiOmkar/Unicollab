// Render injects production variables directly; only load .env for local use.
if (process.env.NODE_ENV !== "production") {
  require("dotenv").config({ override: false });
}
if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = "production";
}

const http = require("http");
const { Server } = require("socket.io");
const { connectDB, disconnectDB } = require("./config/db");
const { validateEnvironment } = require("./config/environment");
const { ensureJwtSecret } = require("./config/jwtSecret");
const { initializeChatSocket } = require("./socket/chat.socket");
const {
  startGitHubSyncWorker,
  stopGitHubSyncWorker,
} = require("./services/githubIntegration.service");

// ============================================================
// BOOT SEQUENCE
// ============================================================
// The HTTP server is started ONLY after MongoDB successfully
// connects. This prevents the server from accepting requests
// before the database is ready.

const start = async () => {
  const { port, clientOrigins } = validateEnvironment();
  ensureJwtSecret();
  if (clientOrigins.length === 0) {
    console.warn(
      "[Security] CLIENT_ORIGIN is not configured; browser requests from other origins will not be allowed."
    );
  }
  await connectDB();

  const app = require("./app");
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: {
      origin: clientOrigins,
      credentials: true,
    },
    maxHttpBufferSize: 64 * 1024,
  });
  initializeChatSocket(io);
  startGitHubSyncWorker();

  server.listen(port, "0.0.0.0", () => {
    console.log(`[Server] Listening on port ${port}.`);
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
