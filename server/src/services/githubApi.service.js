const API_BASE = "https://api.github.com";
const API_VERSION = "2026-03-10";

class GitHubApiError extends Error {
  constructor(status, message, retryAfterSeconds = null) {
    super(message);
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const request = async (accessToken, path, { method = "GET", body } = {}) => {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${accessToken}`,
        "User-Agent": "Campus-Talent-Platform",
        "X-GitHub-Api-Version": API_VERSION,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new GitHubApiError(502, "GitHub API is temporarily unavailable.");
  }

  if (response.status === 204) {
    return null;
  }

  let payload = {};
  try {
    payload = await response.json();
  } catch {
    if (response.ok) {
      throw new GitHubApiError(502, "GitHub returned an invalid response.");
    }
  }

  if (!response.ok) {
    const message =
      typeof payload.message === "string"
        ? payload.message.slice(0, 250)
        : "GitHub API request failed.";
    const retryAfter = Number(response.headers.get("retry-after"));
    throw new GitHubApiError(
      response.status,
      message,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null
    );
  }
  return payload;
};

const createPrivateUserRepository = (accessToken, { name, description }) =>
  request(accessToken, "/user/repos", {
    method: "POST",
    body: {
      name,
      description,
      private: true,
      auto_init: true,
    },
  });

const getRepository = (accessToken, owner, repository) =>
  request(
    accessToken,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`
  );

const addRepositoryCollaborator = (accessToken, owner, repository, login) =>
  request(
    accessToken,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/collaborators/${encodeURIComponent(login)}`,
    { method: "PUT", body: {} }
  );

const removeRepositoryCollaborator = (accessToken, owner, repository, login) =>
  request(
    accessToken,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/collaborators/${encodeURIComponent(login)}`,
    { method: "DELETE" }
  );

const revokeGitHubAppAuthorization = async (clientId, clientSecret, accessToken) => {
  const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  let response;
  try {
    response = await fetch(
      `${API_BASE}/applications/${encodeURIComponent(clientId)}/grant`,
      {
        method: "DELETE",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Basic ${credentials}`,
          "User-Agent": "Campus-Talent-Platform",
          "X-GitHub-Api-Version": API_VERSION,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ access_token: accessToken }),
      }
    );
  } catch {
    throw new GitHubApiError(502, "GitHub authorization revocation failed.");
  }
  if (!response.ok && response.status !== 404) {
    throw new GitHubApiError(
      response.status,
      "GitHub authorization revocation failed."
    );
  }
};

module.exports = {
  GitHubApiError,
  createPrivateUserRepository,
  getRepository,
  addRepositoryCollaborator,
  removeRepositoryCollaborator,
  revokeGitHubAppAuthorization,
};
