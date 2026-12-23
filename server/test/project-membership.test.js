const assert = require("node:assert/strict");
const { test } = require("node:test");
const mongoose = require("mongoose");

const Project = require("../src/models/Project");
const ProjectMembership = require("../src/models/ProjectMembership");
const Student = require("../src/models/Student");
const Invitation = require("../src/models/Invitation");
const ProjectFile = require("../src/models/ProjectFile");
const Task = require("../src/models/Task");
const projectController = require("../src/controllers/project.controller");
const invitationController = require("../src/controllers/invitation.controller");
const taskController = require("../src/controllers/task.controller");
const projectMember = require("../src/middleware/projectMember.middleware");
const projectFileMember = require("../src/middleware/projectFileMember.middleware");
const chatService = require("../src/services/projectChat.service");
const githubIntegrationService = require("../src/services/githubIntegration.service");

const objectId = () => new mongoose.Types.ObjectId();

const response = () => ({
  statusCode: null,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

const stubMethods = (t, stubs) => {
  const originals = [];
  for (const [object, methods] of stubs) {
    for (const [name, implementation] of Object.entries(methods)) {
      originals.push([object, name, object[name]]);
      object[name] = implementation;
    }
  }
  t.after(() => {
    for (const [object, name, original] of originals.reverse()) {
      object[name] = original;
    }
  });
};

const fakeSession = () => ({
  withTransaction: async (callback) => callback(),
  endSession: async () => {},
});

const queryWithSession = (value) => ({
  session: async () => value,
});

const makeProject = ({ creatorId, ownerId, memberIds = [] }) => {
  const members = [...memberIds];
  members.pull = (studentId) => {
    const index = members.findIndex((member) => member.toString() === studentId.toString());
    if (index >= 0) members.splice(index, 1);
  };
  members.addToSet = (studentId) => {
    if (!members.some((member) => member.toString() === studentId.toString())) {
      members.push(studentId);
    }
  };
  return {
    _id: objectId(),
    createdByUser: creatorId,
    owner: ownerId,
    projectType: "Student",
    isActive: true,
    status: "Open",
    teamSize: 5,
    members,
    save: async () => {},
  };
};

test("accepting an invitation adds the student and sets active membership status", async (t) => {
  const creatorId = objectId();
  const student = { _id: objectId(), userId: objectId() };
  const project = makeProject({ creatorId, ownerId: objectId() });
  project.githubRepositoryId = 901;
  project.githubRepositoryName = "campus-project";
  const invitation = {
    _id: objectId(),
    projectId: project._id,
    receiver: student._id,
    status: "Pending",
    save: async () => {},
    toObject: () => ({ _id: invitation._id }),
  };
  let membershipUpdate;
  let githubAccessGranted = false;
  let githubWorkerWoken = false;

  stubMethods(t, [
    [mongoose, { startSession: async () => fakeSession() }],
    [Student, { findOne: () => queryWithSession(student) }],
    [Invitation, { findById: () => queryWithSession(invitation) }],
    [Project, { findById: () => queryWithSession(project) }],
    [ProjectMembership, {
      findOne: () => queryWithSession(null),
      findOneAndUpdate: async (_filter, update) => {
        membershipUpdate = update;
        return {};
      },
    }],
    [chatService, { syncProjectGroupConversation: async () => ({}) }],
    [githubIntegrationService, {
      enqueueMemberProjectAccess: async (_project, userId, desiredAccess, session) => {
        assert.equal(userId.toString(), student.userId.toString());
        assert.equal(desiredAccess, true);
        assert.ok(session);
        githubAccessGranted = true;
        return { status: "pending" };
      },
      wakeGitHubSyncWorker: () => {
        githubWorkerWoken = true;
      },
    }],
  ]);

  const res = response();
  await invitationController.acceptInvitation(
    { params: { id: invitation._id.toString() }, user: { _id: student.userId } },
    res
  );

  assert.equal(res.statusCode, 200);
  assert.ok(project.members.some((member) => member.toString() === student._id.toString()));
  assert.equal(membershipUpdate.$set.status, "Active");
  assert.equal(githubAccessGranted, true);
  assert.equal(githubWorkerWoken, true);
});

test("accepting a new invitation restores a previously removed member", async (t) => {
  const creatorId = objectId();
  const student = { _id: objectId(), userId: objectId() };
  const project = makeProject({ creatorId, ownerId: objectId() });
  const invitation = {
    _id: objectId(),
    projectId: project._id,
    receiver: student._id,
    status: "Pending",
    save: async () => {},
    toObject: () => ({ _id: invitation._id }),
  };
  let membershipUpdate;

  stubMethods(t, [
    [mongoose, { startSession: async () => fakeSession() }],
    [Student, { findOne: () => queryWithSession(student) }],
    [Invitation, { findById: () => queryWithSession(invitation) }],
    [Project, { findById: () => queryWithSession(project) }],
    [ProjectMembership, {
      findOne: () => queryWithSession({ status: "Removed" }),
      findOneAndUpdate: async (_filter, update) => {
        membershipUpdate = update;
        return {};
      },
    }],
    [chatService, { syncProjectGroupConversation: async () => ({}) }],
  ]);

  const res = response();
  await invitationController.acceptInvitation(
    { params: { id: invitation._id.toString() }, user: { _id: student.userId } },
    res
  );

  assert.equal(res.statusCode, 200);
  assert.ok(project.members.some((member) => member.toString() === student._id.toString()));
  assert.equal(membershipUpdate.$set.status, "Active");
  assert.ok(membershipUpdate.$set.joinedAt instanceof Date);
  assert.equal(membershipUpdate.$set.removedAt, null);
});

test("the project creator can remove an active member", async (t) => {
  const creatorId = objectId();
  const member = { _id: objectId(), userId: objectId() };
  const project = makeProject({
    creatorId,
    ownerId: objectId(),
    memberIds: [member._id],
  });
  project.githubRepositoryId = 902;
  project.githubRepositoryName = "campus-project";
  let membershipUpdate;
  let pendingInvitationsRevoked = false;
  let githubAccessRevoked = false;
  let githubWorkerWoken = false;

  stubMethods(t, [
    [mongoose, { startSession: async () => fakeSession() }],
    [Project, { findOne: () => queryWithSession(project) }],
    [Student, { findById: () => queryWithSession(member) }],
    [ProjectMembership, {
      findOneAndUpdate: async (_filter, update) => {
        membershipUpdate = update;
        return {};
      },
    }],
    [chatService, {
      syncProjectGroupConversation: async () => ({}),
    }],
    [githubIntegrationService, {
      enqueueMemberProjectAccess: async (_project, userId, desiredAccess, session) => {
        assert.equal(userId.toString(), member.userId.toString());
        assert.equal(desiredAccess, false);
        assert.ok(session);
        githubAccessRevoked = true;
        return { status: "pending" };
      },
      wakeGitHubSyncWorker: () => {
        githubWorkerWoken = true;
      },
    }],
    [Invitation, {
      updateMany: async () => {
        pendingInvitationsRevoked = true;
      },
    }],
  ]);

  const res = response();
  await projectController.removeProjectMember(
    {
      params: {
        projectId: project._id.toString(),
        studentId: member._id.toString(),
      },
      user: { _id: creatorId },
    },
    res
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.membershipStatus, "Removed");
  assert.equal(project.members.length, 0);
  assert.equal(membershipUpdate.$set.status, "Removed");
  assert.equal(membershipUpdate.$set.removedBy.toString(), creatorId.toString());
  assert.equal(pendingInvitationsRevoked, true);
  assert.equal(githubAccessRevoked, true);
  assert.equal(githubWorkerWoken, true);
});

test("a non-creator cannot remove a member", async (t) => {
  const creatorId = objectId();
  const project = makeProject({ creatorId, ownerId: objectId(), memberIds: [objectId()] });
  let studentLookupCalled = false;

  stubMethods(t, [
    [mongoose, { startSession: async () => fakeSession() }],
    [Project, { findOne: () => queryWithSession(project) }],
    [Student, {
      findById: () => {
        studentLookupCalled = true;
        return queryWithSession({ _id: objectId(), userId: objectId() });
      },
    }],
    [chatService, {
      syncProjectGroupConversation: async () => ({}),
    }],
  ]);

  const res = response();
  await projectController.removeProjectMember(
    {
      params: {
        projectId: project._id.toString(),
        studentId: objectId().toString(),
      },
      user: { _id: objectId() },
    },
    res
  );

  assert.equal(res.statusCode, 403);
  assert.equal(studentLookupCalled, false);
  assert.equal(project.members.length, 1);
});

test("the project creator cannot be removed", async (t) => {
  const creatorId = objectId();
  const creator = { _id: objectId(), userId: creatorId };
  const project = makeProject({
    creatorId,
    ownerId: creator._id,
    memberIds: [creator._id],
  });
  let membershipUpdateCalled = false;

  stubMethods(t, [
    [mongoose, { startSession: async () => fakeSession() }],
    [Project, { findOne: () => queryWithSession(project) }],
    [Student, { findById: () => queryWithSession(creator) }],
    [ProjectMembership, {
      findOneAndUpdate: async () => {
        membershipUpdateCalled = true;
      },
    }],
    [chatService, {
      syncProjectGroupConversation: async () => ({}),
    }],
  ]);

  const res = response();
  await projectController.removeProjectMember(
    {
      params: {
        projectId: project._id.toString(),
        studentId: creator._id.toString(),
      },
      user: { _id: creatorId },
    },
    res
  );

  assert.equal(res.statusCode, 400);
  assert.equal(membershipUpdateCalled, false);
  assert.ok(project.members.some((member) => member.toString() === creator._id.toString()));
});

test("repeating a successful removal is idempotent", async (t) => {
  const creatorId = objectId();
  const removedMember = { _id: objectId(), userId: objectId() };
  const project = makeProject({ creatorId, ownerId: objectId() });
  let membershipUpdateCalled = false;

  stubMethods(t, [
    [mongoose, { startSession: async () => fakeSession() }],
    [Project, { findOne: () => queryWithSession(project) }],
    [Student, { findById: () => queryWithSession(removedMember) }],
    [ProjectMembership, {
      findOne: () => queryWithSession({ status: "Removed" }),
      findOneAndUpdate: async () => {
        membershipUpdateCalled = true;
      },
    }],
    [chatService, {
      syncProjectGroupConversation: async () => ({}),
      invalidateProjectDirectConversations: async () => {},
    }],
  ]);

  const res = response();
  await projectController.removeProjectMember(
    {
      params: {
        projectId: project._id.toString(),
        studentId: removedMember._id.toString(),
      },
      user: { _id: creatorId },
    },
    res
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.alreadyRemoved, true);
  assert.equal(membershipUpdateCalled, false);
});

test("removed members cannot access project, file, or task resources", async (t) => {
  const projectOwner = { _id: objectId(), userId: objectId() };
  const removedStudent = { _id: objectId(), userId: objectId() };
  const project = makeProject({ creatorId: projectOwner.userId, ownerId: projectOwner._id });
  const projectId = project._id;
  let taskLookupCalled = false;

  stubMethods(t, [
    [Project, {
      findById: async () => project,
      findOne: async () => project,
    }],
    [Student, {
      findOne: async () => removedStudent,
    }],
    [ProjectFile, {
      findById: () => ({
        select: async () => ({ projectId }),
      }),
    }],
    [Task, {
      find: () => {
        taskLookupCalled = true;
        return [];
      },
    }],
  ]);

  const projectRes = response();
  await projectMember(
    {
      params: { id: projectId.toString() },
      user: { _id: removedStudent.userId, role: "student" },
    },
    projectRes,
    () => assert.fail("Removed member must not pass project authorization.")
  );
  assert.equal(projectRes.statusCode, 403);

  const fileRes = response();
  await projectFileMember(
    {
      params: { id: objectId().toString() },
      user: { _id: removedStudent.userId, role: "student" },
    },
    fileRes,
    () => assert.fail("Removed member must not pass file authorization.")
  );
  assert.equal(fileRes.statusCode, 403);

  const taskRes = response();
  await taskController.getProjectTasks(
    {
      params: { projectId: projectId.toString() },
      user: { _id: removedStudent.userId, role: "student" },
    },
    taskRes
  );
  assert.equal(taskRes.statusCode, 403);
  assert.equal(taskLookupCalled, false);
});

test("the removed student's personal task list excludes former project tasks", async (t) => {
  const student = { _id: objectId() };
  let projectFilter;
  let taskFilter;

  stubMethods(t, [
    [Student, { findOne: async () => student }],
    [Project, {
      find: (filter) => {
        projectFilter = filter;
        return { select: async () => [] };
      },
    }],
    [Task, {
      find: (filter) => {
        taskFilter = filter;
        return {
          populate() {
            return this;
          },
          sort: async () => [],
        };
      },
    }],
  ]);

  const res = response();
  await taskController.getMyTasks(
    { user: { _id: objectId(), role: "student" } },
    res
  );

  assert.equal(res.statusCode, 200);
  assert.equal(projectFilter.isActive, true);
  assert.deepEqual(projectFilter.$or, [
    { owner: student._id },
    { members: student._id },
  ]);
  assert.deepEqual(taskFilter.projectId.$in, []);
  assert.deepEqual(res.body.data, []);
});
