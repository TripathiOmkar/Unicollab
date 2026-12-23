const mongoose = require("mongoose");

const githubSyncJobSchema = new mongoose.Schema(
  {
    projectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Project",
      required: true,
    },

    memberUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    memberLogin: {
      type: String,
      default: null,
    },

    desiredAccess: {
      type: Boolean,
      required: true,
    },

    generation: {
      type: Number,
      required: true,
    },

    status: {
      type: String,
      enum: ["pending", "waiting_for_account", "processing", "done", "failed"],
      default: "pending",
      required: true,
    },

    attempts: {
      type: Number,
      default: 0,
      required: true,
    },

    nextAttemptAt: {
      type: Date,
      default: Date.now,
      required: true,
    },

    lockedUntil: {
      type: Date,
      default: null,
    },

    lastError: {
      type: String,
      default: null,
      maxlength: 500,
    },
  },
  {
    timestamps: true,
  }
);

githubSyncJobSchema.index(
  { projectId: 1, memberUserId: 1 },
  { unique: true }
);
githubSyncJobSchema.index({ status: 1, nextAttemptAt: 1 });

module.exports = mongoose.model("GitHubSyncJob", githubSyncJobSchema);
