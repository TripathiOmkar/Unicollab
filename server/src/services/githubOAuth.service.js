const crypto = require("crypto");
const GitHubAccount = require("../models/GitHubAccount");
const GitHubOAuthState = require("../models/GitHubOAuthState");
const githubApi = require("./githubApi.service");
const { decryptSecret, encryptSecret, hashState } = require("./githubCrypto.service");

const STATE_TTL_MS = 10 * 60 * 1000;
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
const GITHUB_API_BASE = "https://api.github.com";

class GitHubOAuthError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const getGitHubConfiguration = () => {
  const { GITHUB_APP_CLIENT_ID, GITHUB_APP_CLIENT_SECRET, GITHUB_APP_CALLBACK_URL } =
    process.env;
  if (
    !GITHUB_APP_CLIENT_ID ||
    !GITHUB_APP_CLIENT_SECRET ||
    !GITHUB_APP_CALLBACK_URL
  ) {
    throw new GitHubOAuthError(
      503,
      "GitHub account connection is not configured."
    );
  }

  let callbackUrl;
  try {
    callbackUrl = new URL(GITHUB_APP_CALLBACK_URL);
  } catch {
    throw new GitHubOAuthError(503, "GitHub callback URL is invalid.");
  }
  if (
    callbackUrl.protocol !== "https:" &&
    callbackUrl.hostname !== "localhost" &&
    callbackUrl.hostname !== "127.0.0.1"
  ) {
    throw new GitHubOAuthError(
      503,
      "GitHub callback URL must use HTTPS outside local development."
    );
  }

  return {
    clientId: GITHUB_APP_CLIENT_ID,
    clientSecret: GITHUB_APP_CLIENT_SECRET,
    callbackUrl: callbackUrl.toString(),
  };
};

const getAllowedFrontendOrigins = () =>
  (process.env.CLIENT_ORIGIN || "http://localhost:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

const normalizeReturnPath = (returnPath) => {
  if (
    typeof returnPath !== "string" ||
    !returnPath.startsWith("/") ||
    returnPath.startsWith("//") ||
    returnPath.includes("\\") ||
    /[\u0000-\u001F\u007F]/.test(returnPath)
  ) {
    return "/";
  }

  const origin = new URL(getAllowedFrontendOrigins()[0]).origin;
  const destination = new URL(returnPath, origin);
  return destination.origin === origin
    ? `${destination.pathname}${destination.search}${destination.hash}`
    : "/";
};

const createAuthorizationRequest = async (userId, returnPath) => {
  const configuration = getGitHubConfiguration();
  const state = crypto.randomBytes(32).toString("base64url");
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto
    .createHash("sha256")
    .update(codeVerifier, "ascii")
    .digest("base64url");
  const encryptedVerifier = encryptSecret(codeVerifier);

  await GitHubOAuthState.create({
    userId,
    stateHash: hashState(state),
    encryptedCodeVerifier: encryptedVerifier.ciphertext,
    codeVerifierIv: encryptedVerifier.iv,
    codeVerifierTag: encryptedVerifier.tag,
    returnPath: normalizeReturnPath(returnPath),
    expiresAt: new Date(Date.now() + STATE_TTL_MS),
  });

  const authorizationUrl = new URL("https://github.com/login/oauth/authorize");
  authorizationUrl.searchParams.set("client_id", configuration.clientId);
  authorizationUrl.searchParams.set("redirect_uri", configuration.callbackUrl);
  authorizationUrl.searchParams.set("state", state);
  authorizationUrl.searchParams.set("scope", "offline_access");
  authorizationUrl.searchParams.set("code_challenge", codeChallenge);
  authorizationUrl.searchParams.set("code_challenge_method", "S256");

  return authorizationUrl.toString();
};

const consumeOAuthState = async (state) => {
  if (typeof state !== "string" || state.length < 32 || state.length > 200) {
    throw new GitHubOAuthError(400, "GitHub authorization state is invalid or expired.");
  }

  const stateRecord = await GitHubOAuthState.findOneAndDelete({
    stateHash: hashState(state),
    expiresAt: { $gt: new Date() },
  }).select(
    "+encryptedCodeVerifier +codeVerifierIv +codeVerifierTag"
  );
  if (!stateRecord) {
    throw new GitHubOAuthError(400, "GitHub authorization state is invalid or expired.");
  }

  return {
    userId: stateRecord.userId,
    returnPath: stateRecord.returnPath,
    codeVerifier: decryptSecret({
      ciphertext: stateRecord.encryptedCodeVerifier,
      iv: stateRecord.codeVerifierIv,
      tag: stateRecord.codeVerifierTag,
    }),
  };
};

const fetchGitHubJson = async (url, options) => {
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new GitHubOAuthError(
      502,
      "GitHub could not be reached. Please try again."
    );
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new GitHubOAuthError(502, "GitHub returned an invalid response.");
  }
  if (!response.ok) {
    throw new GitHubOAuthError(
      response.status === 401 ? 401 : 502,
      response.status === 401
        ? "GitHub authorization was not accepted."
        : "GitHub could not complete the authorization request."
    );
  }
  return payload;
};

const exchangeAuthorizationCode = async (code, codeVerifier) => {
  if (typeof code !== "string" || !code || code.length > 2000) {
    throw new GitHubOAuthError(400, "GitHub authorization code is invalid.");
  }
  const configuration = getGitHubConfiguration();
  const payload = await fetchGitHubJson(GITHUB_TOKEN_URL, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      client_id: configuration.clientId,
      client_secret: configuration.clientSecret,
      code,
      code_verifier: codeVerifier,
      redirect_uri: configuration.callbackUrl,
    }),
  });

  if (
    typeof payload.access_token !== "string" ||
    !payload.access_token ||
    typeof payload.refresh_token !== "string" ||
    !payload.refresh_token ||
    !Number.isFinite(Number(payload.expires_in)) ||
    !Number.isFinite(Number(payload.refresh_token_expires_in))
  ) {
    throw new GitHubOAuthError(
      502,
      "GitHub did not return expiring access and refresh tokens. Check the GitHub App configuration."
    );
  }
  return payload;
};

const fetchGitHubAccount = async (accessToken) => {
  const account = await fetchGitHubJson(`${GITHUB_API_BASE}/user`, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${accessToken}`,
      "User-Agent": "Campus-Talent-Platform",
      "X-GitHub-Api-Version": "2026-03-10",
    },
  });
  if (!Number.isSafeInteger(account.id) || typeof account.login !== "string") {
    throw new GitHubOAuthError(502, "GitHub returned incomplete account information.");
  }
  return account;
};

const saveGitHubConnection = async (userId, tokenPayload, githubUser) => {
  const encryptedAccess = encryptSecret(tokenPayload.access_token);
  const encryptedRefresh = encryptSecret(tokenPayload.refresh_token);
  try {
    await GitHubAccount.findOneAndUpdate(
      { userId },
      {
        $set: {
          githubUserId: githubUser.id,
          login: githubUser.login,
          avatarUrl: githubUser.avatar_url || null,
          status: "connected",
          encryptedAccessToken: encryptedAccess.ciphertext,
          accessTokenIv: encryptedAccess.iv,
          accessTokenTag: encryptedAccess.tag,
          encryptedRefreshToken: encryptedRefresh.ciphertext,
          refreshTokenIv: encryptedRefresh.iv,
          refreshTokenTag: encryptedRefresh.tag,
          accessTokenExpiresAt: new Date(
            Date.now() + Number(tokenPayload.expires_in) * 1000
          ),
          refreshTokenExpiresAt: new Date(
            Date.now() +
              Number(tokenPayload.refresh_token_expires_in) * 1000
          ),
          refreshLockUntil: null,
        },
      },
      { new: true, upsert: true, runValidators: true }
    );
  } catch (error) {
    if (error.code === 11000) {
      throw new GitHubOAuthError(
        409,
        "This GitHub account is already connected to another Campus Talent Platform account."
      );
    }
    throw error;
  }

};

const completeAuthorization = async ({ code, state }) => {
  const stateRecord = await consumeOAuthState(state);
  if (!code) {
    const error = new GitHubOAuthError(
      400,
      "GitHub authorization was cancelled."
    );
    error.returnPath = stateRecord.returnPath;
    throw error;
  }
  try {
    const tokenPayload = await exchangeAuthorizationCode(
      code,
      stateRecord.codeVerifier
    );
    const githubUser = await fetchGitHubAccount(tokenPayload.access_token);
    await saveGitHubConnection(stateRecord.userId, tokenPayload, githubUser);
    return { userId: stateRecord.userId, returnPath: stateRecord.returnPath };
  } catch (error) {
    error.returnPath = stateRecord.returnPath;
    throw error;
  }
};

const getSafeAccountStatus = async (userId) => {
  const account = await GitHubAccount.findOne({ userId }).select(
    "githubUserId login avatarUrl status accessTokenExpiresAt"
  );
  if (!account) {
    return { connected: false };
  }
  return {
    connected: account.status === "connected",
    login: account.login,
    githubUserId: account.githubUserId,
    avatarUrl: account.avatarUrl,
    status: account.status,
    accessTokenExpiresAt: account.accessTokenExpiresAt,
  };
};

const disconnectGitHubAccount = async (userId) => {
  const accountWithToken = await GitHubAccount.findOne({ userId }).select(
    "+encryptedAccessToken +accessTokenIv +accessTokenTag"
  );
  if (!accountWithToken) return null;

  let authorizationRevoked = false;
  if (accountWithToken.encryptedAccessToken) {
    try {
      const configuration = getGitHubConfiguration();
      const accessToken = decryptSecret({
        ciphertext: accountWithToken.encryptedAccessToken,
        iv: accountWithToken.accessTokenIv,
        tag: accountWithToken.accessTokenTag,
      });
      await githubApi.revokeGitHubAppAuthorization(
        configuration.clientId,
        configuration.clientSecret,
        accessToken
      );
      authorizationRevoked = true;
    } catch (error) {
      console.error("GitHub remote authorization revocation failed:", error.message);
    }
  }

  const account = await GitHubAccount.findOneAndUpdate(
    { userId },
    {
      $set: {
        status: "disconnected",
        encryptedAccessToken: null,
        accessTokenIv: null,
        accessTokenTag: null,
        encryptedRefreshToken: null,
        refreshTokenIv: null,
        refreshTokenTag: null,
        accessTokenExpiresAt: null,
        refreshTokenExpiresAt: null,
        refreshLockUntil: null,
      },
    },
    { new: true }
  );
  return account
    ? { disconnected: true, authorizationRevoked }
    : null;
};

const loadAccountForTokenUse = (userId) =>
  GitHubAccount.findOne({
    userId,
    status: "connected",
  }).select(
    "+encryptedAccessToken +accessTokenIv +accessTokenTag +encryptedRefreshToken +refreshTokenIv +refreshTokenTag"
  );

const decryptAccessToken = (account) =>
  decryptSecret({
    ciphertext: account.encryptedAccessToken,
    iv: account.accessTokenIv,
    tag: account.accessTokenTag,
  });

const refreshAccessToken = async (account) => {
  const now = new Date();
  const lockUntil = new Date(now.getTime() + 30_000);
  const claimed = await GitHubAccount.findOneAndUpdate(
    {
      _id: account._id,
      status: "connected",
      accessTokenExpiresAt: { $lte: new Date(Date.now() + 60_000) },
      $or: [
        { refreshLockUntil: null },
        { refreshLockUntil: { $lt: now } },
      ],
    },
    { $set: { refreshLockUntil: lockUntil } },
    { new: true }
  ).select(
    "+encryptedAccessToken +accessTokenIv +accessTokenTag +encryptedRefreshToken +refreshTokenIv +refreshTokenTag"
  );

  if (!claimed) {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const refreshed = await loadAccountForTokenUse(account.userId);
      if (
        refreshed?.accessTokenExpiresAt &&
        refreshed.accessTokenExpiresAt.getTime() > Date.now() + 60_000
      ) {
        return { account: refreshed, accessToken: decryptAccessToken(refreshed) };
      }
      if (!refreshed || refreshed.status !== "connected") {
        break;
      }
    }
    throw new GitHubOAuthError(
      503,
      "GitHub token refresh is in progress. Please retry shortly."
    );
  }

  try {
    if (
      !claimed.encryptedRefreshToken ||
      !claimed.refreshTokenExpiresAt ||
      claimed.refreshTokenExpiresAt.getTime() <= Date.now()
    ) {
      await GitHubAccount.updateOne(
        { _id: claimed._id },
        {
          $set: { status: "reauth_required", refreshLockUntil: null },
        }
      );
      throw new GitHubOAuthError(
        401,
        "The GitHub connection expired. Reconnect the account and retry."
      );
    }

    const configuration = getGitHubConfiguration();
    const refreshToken = decryptSecret({
      ciphertext: claimed.encryptedRefreshToken,
      iv: claimed.refreshTokenIv,
      tag: claimed.refreshTokenTag,
    });
    const payload = await fetchGitHubJson(GITHUB_TOKEN_URL, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        client_id: configuration.clientId,
        client_secret: configuration.clientSecret,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      }),
    });
    if (payload.error) {
      throw new GitHubOAuthError(
        401,
        "The GitHub refresh token is no longer valid. Reconnect the account."
      );
    }
    if (
      typeof payload.access_token !== "string" ||
      !payload.access_token ||
      typeof payload.refresh_token !== "string" ||
      !payload.refresh_token ||
      !Number.isFinite(Number(payload.expires_in)) ||
      !Number.isFinite(Number(payload.refresh_token_expires_in))
    ) {
      throw new GitHubOAuthError(502, "GitHub token refresh returned incomplete data.");
    }

    const encryptedAccess = encryptSecret(payload.access_token);
    const encryptedRefresh = encryptSecret(payload.refresh_token);
    const updated = await GitHubAccount.findOneAndUpdate(
      { _id: claimed._id, refreshLockUntil: lockUntil },
      {
        $set: {
          encryptedAccessToken: encryptedAccess.ciphertext,
          accessTokenIv: encryptedAccess.iv,
          accessTokenTag: encryptedAccess.tag,
          encryptedRefreshToken: encryptedRefresh.ciphertext,
          refreshTokenIv: encryptedRefresh.iv,
          refreshTokenTag: encryptedRefresh.tag,
          accessTokenExpiresAt: new Date(
            Date.now() + Number(payload.expires_in) * 1000
          ),
          refreshTokenExpiresAt: new Date(
            Date.now() +
              Number(payload.refresh_token_expires_in) * 1000
          ),
          refreshLockUntil: null,
        },
      },
      { new: true }
    ).select(
      "+encryptedAccessToken +accessTokenIv +accessTokenTag +encryptedRefreshToken +refreshTokenIv +refreshTokenTag"
    );
    if (!updated) {
      throw new GitHubOAuthError(503, "GitHub token refresh lost its lease.");
    }
    return { account: updated, accessToken: decryptAccessToken(updated) };
  } catch (error) {
    await GitHubAccount.updateOne(
      { _id: claimed._id, refreshLockUntil: lockUntil },
      {
        $set: {
          refreshLockUntil: null,
          ...(error instanceof GitHubOAuthError && error.status === 401
            ? { status: "reauth_required" }
            : {}),
        },
      }
    );
    throw error;
  }
};

const getAccessToken = async (userId) => {
  const account = await loadAccountForTokenUse(userId);
  if (!account) {
    throw new GitHubOAuthError(
      409,
      "Connect the project creator's GitHub account before using repository integration."
    );
  }
  if (
    !account.accessTokenExpiresAt ||
    account.accessTokenExpiresAt.getTime() <= Date.now() + 60_000
  ) {
    return refreshAccessToken(account);
  }
  return {
    account,
    accessToken: decryptAccessToken(account),
  };
};

const buildFrontendCallbackUrl = (returnPath, status) => {
  const origin = getAllowedFrontendOrigins()[0];
  const destination = new URL(normalizeReturnPath(returnPath), origin);
  destination.searchParams.set("github", status);
  return destination.toString();
};

module.exports = {
  GitHubOAuthError,
  createAuthorizationRequest,
  consumeOAuthState,
  completeAuthorization,
  getSafeAccountStatus,
  disconnectGitHubAccount,
  getAccessToken,
  buildFrontendCallbackUrl,
};
