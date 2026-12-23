const express = require("express");
const authMiddleware = require("../middleware/auth.middleware");
const projectMember = require("../middleware/projectMember.middleware");
const githubController = require("../controllers/github.controller");

const router = express.Router();

router.post("/oauth/start", authMiddleware, githubController.startOAuth);
router.get("/oauth/callback", githubController.oauthCallback);
router.get("/account", authMiddleware, githubController.getAccountStatus);
router.delete("/account", authMiddleware, githubController.disconnectAccount);
router.get(
  "/projects/:projectId/status",
  authMiddleware,
  projectMember,
  githubController.getProjectRepositoryStatus
);
router.post(
  "/projects/:projectId/repository",
  authMiddleware,
  projectMember,
  githubController.createProjectRepository
);

module.exports = router;
