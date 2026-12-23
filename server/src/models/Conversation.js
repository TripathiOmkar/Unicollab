const mongoose = require("mongoose");

const conversationSchema = new mongoose.Schema(
  {
    projectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Project",
      required: true,
    },

    type: {
      type: String,
      enum: ["group", "direct"],
      required: true,
    },

    participants: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],

    admins: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],

    participantKey: {
      type: String,
      default: null,
    },

    createdByUser: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    lastMessageText: {
      type: String,
      maxlength: 2000,
      default: "",
    },

    lastMessageAt: {
      type: Date,
      default: null,
    },

    lastMessageSenderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

  },
  {
    timestamps: true,
  }
);

conversationSchema.index(
  { projectId: 1, type: 1 },
  {
    unique: true,
    partialFilterExpression: { type: "group" },
  }
);

conversationSchema.index(
  { projectId: 1, participantKey: 1 },
  {
    unique: true,
    partialFilterExpression: { type: "direct" },
  }
);

conversationSchema.index({ projectId: 1, participants: 1, lastMessageAt: -1 });

module.exports = mongoose.model("Conversation", conversationSchema);
