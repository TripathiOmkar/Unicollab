const githubOAuthService = require("../services/githubOAuth.service");
const githubIntegrationService = require("../services/githubIntegration.service");
const githubApiService = require("../services/githubApi.service");
const chatService = require("../services/projectChat.service");

const respondWithError = (res, error, context) => {
  if (error instanceof githubOAuthService.GitHubOAuthError) {
    return res.status(error.status).json({
      success: false,
      message: error.message,
    });
  }
  if (error instanceof githubApiService.GitHubApiError) {
    const status = error.status === 422 ? 409 : 502;
    return res.status(status).json({
      success: false,
      message:
        status === 409
          ? "GitHub reports that the generated repository name is unavailable."
          : "GitHub could not complete the repository operation. Check the GitHub App permissions and try again.",
    });
  }

  console.error(`${context}:`, error);
  return res.status(500).json({
    success: false,
    message: "Unable to complete the GitHub request.",
  });
};

exports.startOAuth = async (req, res) => {
  try {
    const authorizationUrl = await githubOAuthService.createAuthorizationRequest(
      req.user._id,
      req.body.returnPath
    );
    return res.status(200).json({
      success: true,
      data: { authorizationUrl },
    });
  } catch (error) {
    return respondWithError(res, error, "Start GitHub OAuth Error");
  }
};

exports.oauthCallback = async (req, res) => {
  let returnPath = "/";
  try {
    const result = await githubOAuthService.completeAuthorization({
      code: req.query.code,
      state: req.query.state,
    });
    returnPath = result.returnPath;
    try {
      await githubIntegrationService.requeueJobsForConnectedAccount(
        result.userId
      );
    } catch (error) {
      console.error("Requeue GitHub collaborator jobs error:", error.message);
    }
    return res.redirect(
      302,
      githubOAuthService.buildFrontendCallbackUrl(returnPath, "connected")
    );
  } catch (error) {
    returnPath = error.returnPath || returnPath;
    if (!(error instanceof githubOAuthService.GitHubOAuthError)) {
      console.error("Complete GitHub OAuth Error:", error);
    }
    return res.redirect(
      302,
      githubOAuthService.buildFrontendCallbackUrl(returnPath, "error")
    );
  }
};

exports.getAccountStatus = async (req, res) => {
  try {
    const data = await githubOAuthService.getSafeAccountStatus(req.user._id);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    return respondWithError(res, error, "Get GitHub Account Status Error");
  }
};

exports.disconnectAccount = async (req, res) => {
  try {
    const disconnected = await githubOAuthService.disconnectGitHubAccount(
      req.user._id
    );
    if (!disconnected) {
      return res.status(404).json({
        success: false,
        message: "No GitHub account is connected.",
      });
    }
    return res.status(200).json({
      success: true,
      message: disconnected.authorizationRevoked
        ? "GitHub account disconnected and authorization revoked."
        : "GitHub account disconnected locally. GitHub authorization could not be revoked; remove the app from GitHub settings if you want to revoke it there.",
      data: {
        authorizationRevoked: disconnected.authorizationRevoked,
      },
    });
  } catch (error) {
    return respondWithError(res, error, "Disconnect GitHub Account Error");
  }
};

exports.createProjectRepository = async (req, res) => {
  try {
    const project = req.project;
    const creatorUserId = await chatService.resolveProjectCreatorUserId(project);
    if (
      !creatorUserId ||
      creatorUserId.toString() !== req.user._id.toString()
    ) {
      return res.status(403).json({
        success: false,
        message: "Only the project creator can create its GitHub repository.",
      });
    }

    const repository =
      await githubIntegrationService.createProjectGitHubRepository(
        project._id,
        req.user._id
      );
    githubIntegrationService.wakeGitHubSyncWorker();
    return res.status(201).json({
      success: true,
      message: "Private GitHub repository created.",
      data: repository,
    });
  } catch (error) {
    return respondWithError(res, error, "Create Project GitHub Repository Error");
  }
};

exports.getProjectRepositoryStatus = async (req, res) => {
  try {
    const data = await githubIntegrationService.getProjectGitHubStatus(
      req.params.projectId,
      req.user._id
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    return respondWithError(res, error, "Get Project GitHub Status Error");
  }
};
