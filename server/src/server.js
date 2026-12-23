require("dotenv").config();

const http = require("http");
const { Server } = require("socket.io");
const { connectDB, disconnectDB } = require("./config/db");
const app = require("./app");
const { initializeChatSocket } = require("./socket/chat.socket");
const {
  startGitHubSyncWorker,
  stopGitHubSyncWorker,
} = require("./services/githubIntegration.service");

const PORT = process.env.PORT || 3000;

// ============================================================
// BOOT SEQUENCE
// ============================================================
// The HTTP server is started ONLY after MongoDB successfully
// connects. This prevents the server from accepting requests
// before the database is ready.

const start = async () => {
  await connectDB();

  const server = http.createServer(app);
  const allowedOrigins = (process.env.CLIENT_ORIGIN || "http://localhost:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  const io = new Server(server, {
    cors: {
      origin: allowedOrigins,
      credentials: true,
    },
    maxHttpBufferSize: 64 * 1024,
  });
  initializeChatSocket(io);
  startGitHubSyncWorker();

  server.listen(PORT, () => {
    console.log(`[Server] Listening on http://localhost:${PORT}`);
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
