const mongoose = require("mongoose");

const projectMembershipSchema = new mongoose.Schema(
  {
    projectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Project",
      required: true,
    },

    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Student",
      required: true,
    },

    status: {
      type: String,
      enum: ["Active", "Removed"],
      default: "Active",
      required: true,
    },

    joinedAt: {
      type: Date,
      default: null,
    },

    removedAt: {
      type: Date,
      default: null,
    },

    removedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

projectMembershipSchema.index(
  { projectId: 1, studentId: 1 },
  { unique: true }
);

projectMembershipSchema.index({ projectId: 1, status: 1 });

module.exports = mongoose.model("ProjectMembership", projectMembershipSchema);
