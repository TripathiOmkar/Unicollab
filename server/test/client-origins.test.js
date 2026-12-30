const assert = require("node:assert/strict");
const { test } = require("node:test");
const { getClientOrigins } = require("../src/config/clientOrigins");
const { validateEnvironment } = require("../src/config/environment");

const originalNodeEnv = process.env.NODE_ENV;
const originalClientOrigin = process.env.CLIENT_ORIGIN;
const originalMongoUri = process.env.MONGO_URI;

test.afterEach(() => {
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
  if (originalClientOrigin === undefined) delete process.env.CLIENT_ORIGIN;
  else process.env.CLIENT_ORIGIN = originalClientOrigin;
  if (originalMongoUri === undefined) delete process.env.MONGO_URI;
  else process.env.MONGO_URI = originalMongoUri;
});

test("development uses the local frontend origin when none is configured", () => {
  process.env.NODE_ENV = "development";
  delete process.env.CLIENT_ORIGIN;

  assert.deepEqual(getClientOrigins(), ["http://localhost:5173"]);
});

test("production requires exact HTTPS frontend origins", () => {
  process.env.NODE_ENV = "production";
  delete process.env.CLIENT_ORIGIN;
  assert.deepEqual(getClientOrigins(), []);

  process.env.CLIENT_ORIGIN = "https://app.example,https://admin.example";
  assert.deepEqual(getClientOrigins(), [
    "https://app.example",
    "https://admin.example",
  ]);
  process.env.CLIENT_ORIGIN = "http://app.example";
  assert.throws(getClientOrigins, /exact HTTPS origins/);
  process.env.CLIENT_ORIGIN = "https://app.example/path";
  assert.throws(getClientOrigins, /exact HTTPS origins/);
});

test("production normalizes whitespace and trailing slashes in frontend origins", () => {
  const env = {
    NODE_ENV: "production",
    CLIENT_ORIGIN: " https://app.example/ , https://admin.example/// ",
  };

  assert.deepEqual(getClientOrigins(env), [
    "https://app.example",
    "https://admin.example",
  ]);
});

test("missing MongoDB URI is reported without terminating the process", async () => {
  const { connectDB } = require("../src/config/db");
  delete process.env.MONGO_URI;

  await assert.rejects(connectDB(), /Missing required environment variable: MONGO_URI/);
});

test("startup validation reports all missing required variables together", () => {
  assert.throws(
    () => validateEnvironment({ NODE_ENV: "production" }),
    /MONGO_URI/
  );
});

test("startup validation accepts the configured production environment", () => {
  const config = validateEnvironment({
    NODE_ENV: "production",
    MONGO_URI: "mongodb+srv://cluster.invalid/app",
    JWT_SECRET: "x".repeat(64),
    CLIENT_ORIGIN: "https://unicollab-client.onrender.com",
    PORT: "10000",
  });

  assert.deepEqual(config, {
    port: 10000,
    clientOrigins: ["https://unicollab-client.onrender.com"],
  });
});

test("production can start without CLIENT_ORIGIN or JWT_SECRET", () => {
  const config = validateEnvironment({
    NODE_ENV: "production",
    MONGO_URI: "mongodb://example.invalid/app",
  });

  assert.deepEqual(config, { port: 3000, clientOrigins: [] });
});
