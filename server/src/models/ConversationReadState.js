const mongoose = require("mongoose");

const conversationReadStateSchema = new mongoose.Schema(
  {
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      required: true,
    },

    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    lastReadAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

conversationReadStateSchema.index(
  { conversationId: 1, userId: 1 },
  { unique: true }
);

module.exports = mongoose.model(
  "ConversationReadState",
  conversationReadStateSchema
);
