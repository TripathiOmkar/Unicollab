const assert = require("node:assert/strict");
const { test } = require("node:test");
const mongoose = require("mongoose");

const GitHubAccount = require("../src/models/GitHubAccount");
const GitHubOAuthState = require("../src/models/GitHubOAuthState");
const githubOAuth = require("../src/services/githubOAuth.service");
const { decryptSecret, hashState } = require("../src/services/githubCrypto.service");

const makeQuery = (value) => ({
  select() {
    return this;
  },
  then(resolve, reject) {
    return Promise.resolve(value).then(resolve, reject);
  },
});

const stubMethods = (t, stubs) => {
  const originals = [];
  for (const [object, methods] of stubs) {
    for (const [name, implementation] of Object.entries(methods)) {
      originals.push([object, name, object[name]]);
      object[name] = implementation;
    }
  }
  t.after(() => {
    for (const [object, name, original] of originals.reverse()) {
      object[name] = original;
    }
  });
};

const withGitHubEnvironment = (t) => {
  const names = [
    "GITHUB_APP_CLIENT_ID",
    "GITHUB_APP_CLIENT_SECRET",
    "GITHUB_APP_CALLBACK_URL",
    "GITHUB_TOKEN_ENCRYPTION_KEY",
    "CLIENT_ORIGIN",
  ];
  const original = Object.fromEntries(
    names.map((name) => [name, process.env[name]])
  );
  Object.assign(process.env, {
    GITHUB_APP_CLIENT_ID: "test-client-id",
    GITHUB_APP_CLIENT_SECRET: "test-client-secret",
    GITHUB_APP_CALLBACK_URL: "http://localhost:3000/api/github/oauth/callback",
    GITHUB_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString("base64"),
    CLIENT_ORIGIN: "http://localhost:5173",
  });
  t.after(() => {
    for (const [name, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
};

test("OAuth start uses state, encrypted PKCE, and an allowlisted return path", async (t) => {
  withGitHubEnvironment(t);
  const userId = new mongoose.Types.ObjectId();
  let stateRecord;
  stubMethods(t, [
    [GitHubOAuthState, {
      create: async (record) => {
        stateRecord = record;
      },
    }],
  ]);

  const authorizationUrl = new URL(
    await githubOAuth.createAuthorizationRequest(userId, "//attacker.example")
  );

  assert.equal(authorizationUrl.origin, "https://github.com");
  assert.equal(authorizationUrl.pathname, "/login/oauth/authorize");
  assert.equal(authorizationUrl.searchParams.get("scope"), "offline_access");
  assert.equal(authorizationUrl.searchParams.get("code_challenge_method"), "S256");
  assert.equal(stateRecord.returnPath, "/");
  assert.equal(stateRecord.stateHash, hashState(authorizationUrl.searchParams.get("state")));
  assert.notEqual(
    decryptSecret({
      ciphertext: stateRecord.encryptedCodeVerifier,
      iv: stateRecord.codeVerifierIv,
      tag: stateRecord.codeVerifierTag,
    }),
    authorizationUrl.searchParams.get("code_challenge")
  );
  assert.ok(stateRecord.expiresAt.getTime() > Date.now());
});

test("OAuth callback consumes state once and stores encrypted tokens without returning them", async (t) => {
  withGitHubEnvironment(t);
  const originalFetch = global.fetch;
  const userId = new mongoose.Types.ObjectId();
  const state = "a".repeat(43);
  const { encryptSecret } = require("../src/services/githubCrypto.service");
  const verifier = "verifier-value";
  const encryptedVerifier = encryptSecret(verifier);
  const stateRecord = {
    userId,
    returnPath: "/projects/123",
    encryptedCodeVerifier: encryptedVerifier.ciphertext,
    codeVerifierIv: encryptedVerifier.iv,
    codeVerifierTag: encryptedVerifier.tag,
  };
  let stateAvailable = true;
  let accountUpdate;
  const fetchCalls = [];

  stubMethods(t, [
    [GitHubOAuthState, {
      findOneAndDelete: (filter) => ({
        select: async () => {
          assert.equal(filter.stateHash, hashState(state));
          assert.ok(filter.expiresAt.$gt instanceof Date);
          if (!stateAvailable) return null;
          stateAvailable = false;
          return stateRecord;
        },
      }),
    }],
    [GitHubAccount, {
      findOneAndUpdate: (_filter, update) => {
        accountUpdate = update;
        return { userId };
      },
    }],
  ]);
  global.fetch = async (url, options) => {
    fetchCalls.push({ url, options });
    const body = fetchCalls.length === 1
      ? {
          access_token: "access-token-secret",
          refresh_token: "refresh-token-secret",
          expires_in: 28800,
          refresh_token_expires_in: 15897600,
        }
      : { id: 12345, login: "campus-student", avatar_url: "https://avatars.githubusercontent.com/u/12345" };
    return {
      ok: true,
      status: 200,
      json: async () => body,
    };
  };
  t.after(() => {
    global.fetch = originalFetch;
  });

  const result = await githubOAuth.completeAuthorization({
    code: "authorization-code",
    state,
  });

  assert.equal(result.userId.toString(), userId.toString());
  assert.equal(result.returnPath, "/projects/123");
  assert.equal(fetchCalls.length, 2);
  assert.match(fetchCalls[1].url, /api\.github\.com\/user$/);
  assert.equal(accountUpdate.$set.login, "campus-student");
  assert.equal(accountUpdate.$set.status, "connected");
  assert.notEqual(accountUpdate.$set.encryptedAccessToken, "access-token-secret");
  assert.notEqual(accountUpdate.$set.encryptedRefreshToken, "refresh-token-secret");
  assert.ok(accountUpdate.$set.accessTokenExpiresAt instanceof Date);
  await assert.rejects(
    githubOAuth.consumeOAuthState(state),
    (error) => error.status === 400,
  );
});

test("safe GitHub account status never contains token fields", async (t) => {
  const userId = new mongoose.Types.ObjectId();
  stubMethods(t, [
    [GitHubAccount, {
      findOne: () => ({
        select: async () => ({
          githubUserId: 123,
          login: "user",
          avatarUrl: null,
          status: "connected",
          accessTokenExpiresAt: new Date(),
          encryptedAccessToken: "should-not-be-selected",
        }),
      }),
    }],
  ]);

  const result = await githubOAuth.getSafeAccountStatus(userId);
  assert.equal(result.connected, true);
  assert.equal(Object.keys(result).includes("encryptedAccessToken"), false);
});

test("expiring GitHub App access tokens refresh using the encrypted refresh token", async (t) => {
  withGitHubEnvironment(t);
  const originalFetch = global.fetch;
  const userId = new mongoose.Types.ObjectId();
  const { encryptSecret } = require("../src/services/githubCrypto.service");
  const oldAccess = encryptSecret("old-access-token");
  const oldRefresh = encryptSecret("old-refresh-token");
  const currentAccount = {
    _id: new mongoose.Types.ObjectId(),
    userId,
    status: "connected",
    encryptedAccessToken: oldAccess.ciphertext,
    accessTokenIv: oldAccess.iv,
    accessTokenTag: oldAccess.tag,
    encryptedRefreshToken: oldRefresh.ciphertext,
    refreshTokenIv: oldRefresh.iv,
    refreshTokenTag: oldRefresh.tag,
    accessTokenExpiresAt: new Date(Date.now() - 1000),
    refreshTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
  };
  let updateCall = 0;
  let requestBody;
  stubMethods(t, [
    [GitHubAccount, {
      findOne: () => ({ select: async () => currentAccount }),
      findOneAndUpdate: (_filter, update) => {
        updateCall += 1;
        if (updateCall === 1) return makeQuery(currentAccount);
        return makeQuery({ ...currentAccount, ...update.$set });
      },
    }],
  ]);
  global.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        access_token: "new-access-token",
        refresh_token: "new-refresh-token",
        expires_in: 28800,
        refresh_token_expires_in: 15897600,
      }),
    };
  };
  t.after(() => {
    global.fetch = originalFetch;
  });

  const result = await githubOAuth.getAccessToken(userId);

  assert.equal(result.accessToken, "new-access-token");
  assert.equal(requestBody.grant_type, "refresh_token");
  assert.equal(requestBody.refresh_token, "old-refresh-token");
  assert.notEqual(result.account.encryptedAccessToken, "new-access-token");
});
