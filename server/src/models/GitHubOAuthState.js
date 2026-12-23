const mongoose = require("mongoose");

const githubOAuthStateSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    stateHash: {
      type: String,
      required: true,
      unique: true,
    },

    encryptedCodeVerifier: {
      type: String,
      required: true,
      select: false,
    },

    codeVerifierIv: {
      type: String,
      required: true,
      select: false,
    },

    codeVerifierTag: {
      type: String,
      required: true,
      select: false,
    },

    returnPath: {
      type: String,
      required: true,
    },

    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

githubOAuthStateSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("GitHubOAuthState", githubOAuthStateSchema);
