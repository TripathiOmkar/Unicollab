const assert = require("node:assert/strict");
const { test } = require("node:test");
const mongoose = require("mongoose");

const ChatMessage = require("../src/models/ChatMessage");
const Conversation = require("../src/models/Conversation");
const ConversationReadState = require("../src/models/ConversationReadState");
const Project = require("../src/models/Project");
const Student = require("../src/models/Student");
const User = require("../src/models/User");
const chatService = require("../src/services/projectChat.service");

const objectId = () => new mongoose.Types.ObjectId();

const makeQuery = (value) => ({
  select() {
    return this;
  },
  then(resolve, reject) {
    return Promise.resolve(value).then(resolve, reject);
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

test("project group sync includes only active creator and accepted project members", async (t) => {
  const creatorId = objectId();
  const ownerStudentId = objectId();
  const acceptedStudentId = objectId();
  const pendingStudentId = objectId();
  const disabledStudentId = objectId();
  const ownerUserId = objectId();
  const acceptedUserId = objectId();
  const disabledUserId = objectId();
  const project = {
    _id: objectId(),
    createdByUser: creatorId,
    projectType: "Student",
    owner: ownerStudentId,
    members: [acceptedStudentId, disabledStudentId],
  };
  let conversationUpdate;
  const studentProfiles = [
    { _id: ownerStudentId, userId: ownerUserId },
    { _id: acceptedStudentId, userId: acceptedUserId },
    { _id: pendingStudentId, userId: objectId() },
    { _id: disabledStudentId, userId: disabledUserId },
  ];

  stubMethods(t, [
    [Student, {
      find: (filter) =>
        makeQuery(
          studentProfiles.filter((student) =>
            filter._id.$in.some(
              (id) => id.toString() === student._id.toString(),
            ),
          ),
        ),
    }],
    [User, {
      find: () => makeQuery([
        { _id: creatorId },
        { _id: ownerUserId },
        { _id: acceptedUserId },
      ]),
    }],
    [Conversation, {
      findOneAndUpdate: async (_filter, update) => {
        conversationUpdate = update;
        return {
          _id: objectId(),
          projectId: project._id,
          type: "group",
          ...update.$set,
        };
      },
    }],
    [ConversationReadState, {
      updateOne: async () => ({ acknowledged: true }),
    }],
  ]);

  const group = await chatService.syncProjectGroupConversation(project);

  assert.deepEqual(
    group.participants.map((id) => id.toString()).sort(),
    [creatorId, ownerUserId, acceptedUserId].map((id) => id.toString()).sort(),
  );
  assert.equal(group.admins[0].toString(), creatorId.toString());
  assert.equal(conversationUpdate.$setOnInsert.type, "group");
  assert.ok(
    !group.participants.some(
      (id) => id.toString() === pendingStudentId.toString(),
    ),
  );
});

test("removed members cannot access historical conversation messages", async (t) => {
  const creatorId = objectId();
  const removedUserId = objectId();
  const projectId = objectId();
  const studentId = objectId();
  const conversation = {
    _id: objectId(),
    projectId,
    type: "group",
    participants: [creatorId],
  };
  const project = {
    _id: projectId,
    isActive: true,
    createdByUser: creatorId,
    owner: objectId(),
    members: [],
  };
  let messagesRead = false;

  stubMethods(t, [
    [Conversation, {
      findById: () => makeQuery(conversation),
    }],
    [Project, {
      findOne: () => makeQuery(project),
    }],
    [User, {
      findOne: () => makeQuery({ _id: removedUserId }),
    }],
    [Student, {
      findOne: () => makeQuery({ _id: studentId, userId: removedUserId }),
    }],
    [ChatMessage, {
      find: () => {
        messagesRead = true;
        return [];
      },
    }],
  ]);

  await assert.rejects(
    chatService.getConversationMessages(
      conversation._id.toString(),
      removedUserId,
    ),
    (error) =>
      error instanceof chatService.ChatAccessError && error.status === 403,
  );
  assert.equal(messagesRead, false);
});

test("direct conversations use the same unique participant key regardless of request order", async (t) => {
  const creatorId = objectId();
  const memberUserId = objectId();
  const projectId = objectId();
  const studentId = objectId();
  const conversationId = objectId();
  const project = {
    _id: projectId,
    isActive: true,
    createdByUser: creatorId,
    owner: objectId(),
    members: [studentId],
  };
  const users = [
    { _id: creatorId, username: "creator", role: "student" },
    { _id: memberUserId, username: "member", role: "student" },
  ];
  const filters = [];
  const conversation = {
    _id: conversationId,
    projectId,
    type: "direct",
    participants: [creatorId, memberUserId],
    lastMessageText: "",
    lastMessageAt: null,
    lastMessageSenderId: null,
  };

  stubMethods(t, [
    [Project, {
      findOne: () => makeQuery(project),
    }],
    [User, {
      findOne: (filter) => makeQuery(users.find((user) =>
        user._id.toString() === filter._id.toString(),
      )),
      find: () => makeQuery(users),
    }],
    [Student, {
      findOne: () => makeQuery({ _id: studentId, userId: memberUserId }),
      find: () => makeQuery([]),
    }],
    [require("../src/models/Admin"), {
      find: () => makeQuery([]),
    }],
    [Conversation, {
      findOneAndUpdate: async (filter) => {
        filters.push(filter);
        return conversation;
      },
    }],
    [ConversationReadState, {
      updateOne: async () => ({ acknowledged: true }),
      findOne: () => makeQuery({ lastReadAt: new Date() }),
    }],
    [ChatMessage, {
      countDocuments: async () => 0,
    }],
  ]);

  await chatService.createDirectConversation(
    projectId.toString(),
    creatorId,
    memberUserId.toString(),
  );
  await chatService.createDirectConversation(
    projectId.toString(),
    memberUserId,
    creatorId.toString(),
  );

  assert.equal(filters.length, 2);
  assert.equal(filters[0].participantKey, filters[1].participantKey);
  assert.equal(filters[0].projectId.toString(), projectId.toString());
});
