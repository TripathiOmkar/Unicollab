const express = require("express");
const authMiddleware = require("../middleware/auth.middleware");
const chatController = require("../controllers/chat.controller");

const router = express.Router();

router.get(
  "/projects/:projectId",
  authMiddleware,
  chatController.getProjectChat
);

router.post(
  "/projects/:projectId/direct",
  authMiddleware,
  chatController.createDirectConversation
);

router.get(
  "/conversations/:conversationId/messages",
  authMiddleware,
  chatController.getConversationMessages
);

router.post(
  "/conversations/:conversationId/read",
  authMiddleware,
  chatController.markConversationRead
);

module.exports = router;
