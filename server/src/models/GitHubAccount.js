const mongoose = require("mongoose");

const githubAccountSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },

    githubUserId: {
      type: Number,
      required: true,
      unique: true,
    },

    login: {
      type: String,
      required: true,
      trim: true,
    },

    avatarUrl: {
      type: String,
      default: null,
    },

    status: {
      type: String,
      enum: ["connected", "disconnected", "reauth_required"],
      default: "connected",
      required: true,
    },

    encryptedAccessToken: {
      type: String,
      select: false,
      default: null,
    },

    accessTokenIv: {
      type: String,
      select: false,
      default: null,
    },

    accessTokenTag: {
      type: String,
      select: false,
      default: null,
    },

    encryptedRefreshToken: {
      type: String,
      select: false,
      default: null,
    },

    refreshTokenIv: {
      type: String,
      select: false,
      default: null,
    },

    refreshTokenTag: {
      type: String,
      select: false,
      default: null,
    },

    accessTokenExpiresAt: {
      type: Date,
      default: null,
    },

    refreshTokenExpiresAt: {
      type: Date,
      default: null,
    },

    refreshLockUntil: {
      type: Date,
      default: null,
      select: false,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("GitHubAccount", githubAccountSchema);
