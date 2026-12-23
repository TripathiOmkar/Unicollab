const crypto = require("crypto");
const mongoose = require("mongoose");
const GitHubAccount = require("../models/GitHubAccount");
const GitHubSyncJob = require("../models/GitHubSyncJob");
const Project = require("../models/Project");
const Student = require("../models/Student");
const githubApi = require("./githubApi.service");
const githubOAuth = require("./githubOAuth.service");
const chatService = require("./projectChat.service");

const MAX_SYNC_ATTEMPTS = 8;
const JOB_LOCK_MS = 60_000;

const withSession = (query, session) =>
  session ? query.session(session) : query;

const enqueueMemberProjectAccess = async (
  project,
  memberUserId,
  desiredAccess,
  session
) => {
  if (!project.githubRepositoryId || !project.githubRepositoryName) {
    return null;
  }

  const accountQuery = GitHubAccount.findOne({ userId: memberUserId }).select(
    "login status"
  );
  const account = await withSession(accountQuery, session);
  const status =
    desiredAccess && account?.status !== "connected"
      ? "waiting_for_account"
      : desiredAccess || account?.login
        ? "pending"
        : "done";

  return GitHubSyncJob.findOneAndUpdate(
    { projectId: project._id, memberUserId },
    {
      $set: {
        memberLogin: account?.login || null,
        desiredAccess,
        status,
        nextAttemptAt: new Date(),
        lockedUntil: null,
        lastError: null,
        attempts: 0,
      },
      $inc: { generation: 1 },
    },
    {
      new: true,
      upsert: true,
      runValidators: true,
      setDefaultsOnInsert: false,
      ...(session ? { session } : {}),
    }
  );
};

const enqueueProjectMembers = async (project, session) => {
  const studentIds = project.members || [];
  if (!studentIds.length) return;

  const studentQuery = Student.find({ _id: { $in: studentIds } }).select("userId");
  const students = await withSession(studentQuery, session);
  for (const student of students) {
    await enqueueMemberProjectAccess(
      project,
      student.userId,
      true,
      session
    );
  }
};

const slugifyProjectName = (title, projectId) => {
  const normalized = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const base = (normalized || "project").slice(0, 76).replace(/-+$/g, "");
  return `${base}-${projectId.toString().slice(-8)}`;
};

const claimRepositoryProvisioning = async (projectId) => {
  const project = await Project.findById(projectId).select(
    "+githubRepositoryProvisioningKey +githubRepositoryProvisioningUntil"
  );
  if (!project || !project.isActive) {
    throw new githubOAuth.GitHubOAuthError(404, "Project not found or inactive.");
  }
  if (project.githubRepositoryId) {
    throw new githubOAuth.GitHubOAuthError(
      409,
      "A GitHub repository is already connected to this project."
    );
  }
  if (
    project.githubRepositoryProvisioningUntil &&
    project.githubRepositoryProvisioningUntil.getTime() > Date.now()
  ) {
    throw new githubOAuth.GitHubOAuthError(
      409,
      "Repository creation is already in progress."
    );
  }

  const provisioningKey =
    project.githubRepositoryProvisioningKey ||
    crypto.randomBytes(12).toString("hex");
  const now = new Date();
  const claimed = await Project.findOneAndUpdate(
    {
      _id: project._id,
      githubRepositoryId: null,
      $or: [
        { githubRepositoryProvisioningUntil: null },
        { githubRepositoryProvisioningUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        githubRepositoryProvisioningKey: provisioningKey,
        githubRepositoryProvisioningUntil: new Date(
          now.getTime() + JOB_LOCK_MS
        ),
      },
    },
    { new: true }
  ).select("+githubRepositoryProvisioningKey");

  if (!claimed) {
    throw new githubOAuth.GitHubOAuthError(
      409,
      "Repository creation is already in progress."
    );
  }
  return claimed;
};

const releaseRepositoryProvisioning = async (projectId, provisioningKey) => {
  await Project.updateOne(
    { _id: projectId, githubRepositoryProvisioningKey: provisioningKey },
    { $set: { githubRepositoryProvisioningUntil: null } }
  );
};

const createProjectGitHubRepository = async (projectId, creatorUserId) => {
  const project = await claimRepositoryProvisioning(projectId);
  const provisioningKey = project.githubRepositoryProvisioningKey;
  try {
    const { account, accessToken } = await githubOAuth.getAccessToken(
      creatorUserId
    );
    const repositoryName = slugifyProjectName(project.title, project._id);
    const description = `Campus Talent Platform project ${project._id}`;
    let repository;

    try {
      repository = await githubApi.createPrivateUserRepository(accessToken, {
        name: repositoryName,
        description,
      });
    } catch (error) {
      if (!(error instanceof githubApi.GitHubApiError) || error.status !== 422) {
        throw error;
      }
      repository = await githubApi.getRepository(
        accessToken,
        account.login,
        repositoryName
      );
      if (
        repository.owner?.id !== account.githubUserId ||
        repository.private !== true ||
        repository.description !== description
      ) {
        throw new githubOAuth.GitHubOAuthError(
          409,
          "A repository with the generated name already exists and does not match this project."
        );
      }
    }

    if (
      repository.private !== true ||
      repository.owner?.id !== account.githubUserId
    ) {
      throw new githubOAuth.GitHubOAuthError(
        502,
        "GitHub did not create a private repository under the connected account."
      );
    }

    const session = await mongoose.startSession();
    let savedProject;
    try {
      await session.withTransaction(async () => {
        savedProject = await Project.findOneAndUpdate(
          {
            _id: project._id,
            githubRepositoryId: null,
            githubRepositoryProvisioningKey: provisioningKey,
          },
          {
            $set: {
              githubRepositoryId: repository.id,
              githubRepositoryName: repository.name,
              githubRepositoryOwnerId: repository.owner.id,
              githubRepositoryOwnerLogin: repository.owner.login,
              githubRepositoryPrivate: repository.private,
              githubRepositoryDefaultBranch: repository.default_branch || null,
              githubRepoUrl: repository.html_url,
              githubRepositoryProvisioningKey: null,
              githubRepositoryProvisioningUntil: null,
            },
          },
          { new: true, runValidators: true, session }
        );
        if (!savedProject) {
          throw new githubOAuth.GitHubOAuthError(
            409,
            "The project repository changed while GitHub was creating it."
          );
        }
        await enqueueProjectMembers(savedProject, session);
      });
    } finally {
      await session.endSession();
    }

    const pendingCollaborators = await GitHubSyncJob.countDocuments({
      projectId: project._id,
      status: { $in: ["pending", "waiting_for_account", "processing"] },
    });
    return {
      repositoryId: savedProject.githubRepositoryId,
      name: savedProject.githubRepositoryName,
      ownerLogin: savedProject.githubRepositoryOwnerLogin,
      private: savedProject.githubRepositoryPrivate,
      defaultBranch: savedProject.githubRepositoryDefaultBranch,
      url: savedProject.githubRepoUrl,
      pendingCollaborators,
    };
  } catch (error) {
    await releaseRepositoryProvisioning(project._id, provisioningKey);
    throw error;
  }
};

const getProjectGitHubStatus = async (projectId, userId) => {
  const project = await Project.findOne({ _id: projectId, isActive: true });
  if (!project) {
    throw new githubOAuth.GitHubOAuthError(404, "Project not found or inactive.");
  }
  if (!(await chatService.isActiveProjectChatMember(project, userId))) {
    throw new githubOAuth.GitHubOAuthError(
      403,
      "You are not an active project member."
    );
  }

  const [jobCounts, accountStatus] = await Promise.all([
    GitHubSyncJob.aggregate([
      { $match: { projectId: project._id } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    githubOAuth.getSafeAccountStatus(userId),
  ]);
  return {
    repository: project.githubRepositoryId
      ? {
          id: project.githubRepositoryId,
          name: project.githubRepositoryName,
          ownerLogin: project.githubRepositoryOwnerLogin,
          private: project.githubRepositoryPrivate,
          defaultBranch: project.githubRepositoryDefaultBranch,
          url: project.githubRepoUrl,
        }
      : null,
    account: accountStatus,
    sync: Object.fromEntries(jobCounts.map((entry) => [entry._id, entry.count])),
  };
};

const setJobState = (job, update) =>
  GitHubSyncJob.updateOne(
    { _id: job._id, generation: job.generation },
    update
  );

const completeJob = async (job) => {
  await setJobState(job, {
    $set: { status: "done", lockedUntil: null, lastError: null },
  });
};

const waitForAccount = async (job, message) => {
  await setJobState(job, {
    $set: {
      status: "waiting_for_account",
      lockedUntil: null,
      lastError: message,
    },
  });
};

const retryJob = async (job, error) => {
  if (
    error instanceof githubApi.GitHubApiError &&
    error.status === 401
  ) {
    await GitHubAccount.updateOne(
      { userId: job.ownerUserId, status: "connected" },
      { $set: { status: "reauth_required" } }
    );
  }
  const terminal =
    job.attempts >= MAX_SYNC_ATTEMPTS ||
    (error instanceof githubApi.GitHubApiError &&
      [400, 401, 403, 404, 422].includes(error.status));
  const retryDelay =
    error instanceof githubApi.GitHubApiError && error.retryAfterSeconds
      ? error.retryAfterSeconds * 1000
      : Math.min(60 * 60 * 1000, 1000 * 2 ** Math.min(job.attempts, 12));
  await setJobState(job, {
    $set: {
      status: terminal ? "failed" : "pending",
      nextAttemptAt: new Date(Date.now() + retryDelay),
      lockedUntil: null,
      lastError: String(error.message || "GitHub collaborator sync failed.").slice(
        0,
        500
      ),
    },
  });
}

const performSyncJob = async (job) => {
  const project = await Project.findOne({
    _id: job.projectId,
    isActive: true,
  });
  if (!project?.githubRepositoryId) {
    await completeJob(job);
    return;
  }

  if (job.desiredAccess) {
    const active = await chatService.isActiveProjectChatMember(
      project,
      job.memberUserId
    );
    if (!active) {
      await enqueueMemberProjectAccess(
        project,
        job.memberUserId,
        false
      );
      return;
    }
  }

  let memberLogin = job.memberLogin;
  if (job.desiredAccess || !memberLogin) {
    const memberAccount = await GitHubAccount.findOne({
      userId: job.memberUserId,
    }).select("login status");
    memberLogin = memberAccount?.login || memberLogin;
    if (job.desiredAccess && memberAccount?.status !== "connected") {
      await waitForAccount(job, "Member must connect GitHub to receive repository access.");
      return;
    }
  }
  if (!memberLogin) {
    await completeJob(job);
    return;
  }

  const ownerUserId = project.createdByUser ||
    (await chatService.resolveProjectCreatorUserId(project));
  if (!ownerUserId) {
    throw new githubOAuth.GitHubOAuthError(
      409,
      "The project creator cannot be resolved for GitHub synchronization."
    );
  }
  const ownerAccount = await GitHubAccount.findOne({
    userId: ownerUserId,
    status: "connected",
  }).select("_id");
  if (!ownerAccount) {
    await waitForAccount(job, "Project creator must reconnect GitHub to sync collaborators.");
    return;
  }

  try {
    const { accessToken } = await githubOAuth.getAccessToken(ownerUserId);
    if (job.desiredAccess) {
      await githubApi.addRepositoryCollaborator(
        accessToken,
        project.githubRepositoryOwnerLogin,
        project.githubRepositoryName,
        memberLogin
      );
    } else {
      try {
        await githubApi.removeRepositoryCollaborator(
          accessToken,
          project.githubRepositoryOwnerLogin,
          project.githubRepositoryName,
          memberLogin
        );
      } catch (error) {
        if (!(error instanceof githubApi.GitHubApiError) || error.status !== 404) {
          throw error;
        }
      }
    }
    await completeJob(job);
  } catch (error) {
    await retryJob({ ...job, ownerUserId }, error);
  }
};

let workerTimer = null;
let workerRunning = false;

const processNextSyncJob = async () => {
  const now = new Date();
  const job = await GitHubSyncJob.findOneAndUpdate(
    {
      status: { $in: ["pending", "processing"] },
      nextAttemptAt: { $lte: now },
      $or: [
        { status: "pending" },
        { lockedUntil: null },
        { lockedUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        status: "processing",
        lockedUntil: new Date(now.getTime() + JOB_LOCK_MS),
      },
      $inc: { attempts: 1 },
    },
    { new: true, sort: { nextAttemptAt: 1, createdAt: 1 } }
  );
  if (!job) return false;

  try {
    await performSyncJob(job);
  } catch (error) {
    console.error("GitHub collaborator sync job failed:", error.message);
    await retryJob(job, error);
  }
  return true;
};

const runWorkerTick = async () => {
  if (workerRunning) return;
  workerRunning = true;
  try {
    for (let count = 0; count < 10; count += 1) {
      if (!(await processNextSyncJob())) break;
    }
  } catch (error) {
    console.error("GitHub collaborator worker error:", error.message);
  } finally {
    workerRunning = false;
  }
};

const startGitHubSyncWorker = () => {
  if (workerTimer) return;
  workerTimer = setInterval(runWorkerTick, 5000);
  workerTimer.unref();
  void runWorkerTick();
};

const wakeGitHubSyncWorker = () => {
  void runWorkerTick();
};

const stopGitHubSyncWorker = () => {
  if (!workerTimer) return;
  clearInterval(workerTimer);
  workerTimer = null;
};

const requeueJobsForConnectedAccount = async (userId) => {
  const ownedProjects = await Project.find({
    createdByUser: userId,
    githubRepositoryId: { $ne: null },
  }).select("_id");
  const projectIds = ownedProjects.map((project) => project._id);
  await GitHubSyncJob.updateMany(
    {
      status: { $in: ["waiting_for_account", "failed"] },
      $or: [
        { memberUserId: userId },
        ...(projectIds.length ? [{ projectId: { $in: projectIds } }] : []),
      ],
    },
    {
      $set: {
        status: "pending",
        attempts: 0,
        nextAttemptAt: new Date(),
        lockedUntil: null,
        lastError: null,
      },
    }
  );
  void runWorkerTick();
};

module.exports = {
  enqueueMemberProjectAccess,
  enqueueProjectMembers,
  createProjectGitHubRepository,
  getProjectGitHubStatus,
  requeueJobsForConnectedAccount,
  startGitHubSyncWorker,
  wakeGitHubSyncWorker,
  stopGitHubSyncWorker,
};
