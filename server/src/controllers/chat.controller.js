const mongoose = require("mongoose");
const chatService = require("../services/projectChat.service");

const sendError = (res, error, context) => {
  if (error instanceof chatService.ChatAccessError) {
    return res.status(error.status).json({
      success: false,
      message: error.message,
    });
  }

  console.error(`${context}:`, error);
  return res.status(500).json({
    success: false,
    message: "Unable to complete the chat request.",
  });
};

exports.getProjectChat = async (req, res) => {
  try {
    const data = await chatService.getProjectChatOverview(
      req.params.projectId,
      req.user._id
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    return sendError(res, error, "Get Project Chat Error");
  }
};

exports.createDirectConversation = async (req, res) => {
  try {
    const conversation = await chatService.createDirectConversation(
      req.params.projectId,
      req.user._id,
      req.body.participantId
    );
    return res.status(200).json({
      success: true,
      message: "Conversation ready.",
      data: conversation,
    });
  } catch (error) {
    return sendError(res, error, "Create Direct Conversation Error");
  }
};

exports.getConversationMessages = async (req, res) => {
  try {
    const parsedLimit = Number(req.query.limit || 50);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
      return res.status(400).json({
        success: false,
        message: "Message limit must be a positive integer.",
      });
    }

    const limit = Math.min(parsedLimit, 100);
    if (
      req.query.before &&
      !mongoose.Types.ObjectId.isValid(req.query.before)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid message cursor.",
      });
    }

    const messages = await chatService.getConversationMessages(
      req.params.conversationId,
      req.user._id,
      { before: req.query.before, limit }
    );
    await chatService.markConversationRead(
      req.params.conversationId,
      req.user._id
    );

    return res.status(200).json({
      success: true,
      count: messages.length,
      data: messages,
      nextCursor: messages.length ? messages[0].id : null,
    });
  } catch (error) {
    return sendError(res, error, "Get Conversation Messages Error");
  }
};

exports.markConversationRead = async (req, res) => {
  try {
    await chatService.markConversationRead(
      req.params.conversationId,
      req.user._id
    );
    return res.status(200).json({
      success: true,
      message: "Conversation marked as read.",
    });
  } catch (error) {
    return sendError(res, error, "Mark Conversation Read Error");
  }
};
