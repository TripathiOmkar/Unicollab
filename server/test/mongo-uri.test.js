const assert = require("node:assert/strict");
const { test } = require("node:test");
const { resolveMongoUri } = require("../src/config/mongoUri");
const { validateEnvironment } = require("../src/config/environment");
const { describeMongoConnectionError } = require("../src/config/db");

test("prefers MONGO_URI and normalizes whitespace", () => {
  const env = {
    MONGO_URI: " mongodb://primary.invalid/app ",
    MONGODB_URI: "mongodb://alias.invalid/app",
  };

  assert.equal(resolveMongoUri(env), "mongodb://primary.invalid/app");
  assert.equal(env.MONGO_URI, "mongodb://primary.invalid/app");
});

test("accepts MONGODB_URI and DATABASE_URL as aliases", () => {
  const mongodbAlias = { MONGODB_URI: "mongodb+srv://cluster.invalid/app" };
  const databaseUrlAlias = { DATABASE_URL: "mongodb://database.invalid/app" };

  assert.equal(resolveMongoUri(mongodbAlias), mongodbAlias.MONGO_URI);
  assert.equal(resolveMongoUri(databaseUrlAlias), databaseUrlAlias.MONGO_URI);
});

test("startup validation normalizes the database URL alias", () => {
  const env = {
    NODE_ENV: "production",
    DATABASE_URL: "mongodb://database.invalid/app",
  };

  assert.equal(validateEnvironment(env).port, 3000);
  assert.equal(env.MONGO_URI, env.DATABASE_URL);
});

test("rejects aliases that are not MongoDB connection strings", () => {
  assert.throws(
    () => resolveMongoUri({ DATABASE_URL: "postgres://example.invalid/app" }),
    /must start with mongodb:\/\/ or mongodb\+srv:\/\//
  );
});

test("MongoDB startup errors are classified without logging URI details", () => {
  const parseError = new Error("invalid connection string");
  parseError.name = "MongoParseError";
  assert.match(describeMongoConnectionError(parseError), /MongoParseError/);

  const dnsError = new Error("getaddrinfo ENOTFOUND");
  dnsError.code = "ENOTFOUND";
  const selectionError = new Error("server selection failed");
  selectionError.name = "MongooseServerSelectionError";
  selectionError.reason = {
    servers: new Map([["cluster.invalid", { error: dnsError }]]),
  };
  assert.match(describeMongoConnectionError(selectionError), /DNS\/SRV lookup failed/);

  const authError = new Error("Authentication failed");
  authError.code = 18;
  assert.match(describeMongoConnectionError(authError), /authentication failed/i);

  const networkError = new Error("server selection timed out");
  networkError.name = "MongooseServerSelectionError";
  assert.match(describeMongoConnectionError(networkError), /Network Access/);
});
