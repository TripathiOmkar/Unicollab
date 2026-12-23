const mongoose = require("mongoose");

const Admin = require("../models/Admin");
const ChatMessage = require("../models/ChatMessage");
const Conversation = require("../models/Conversation");
const ConversationReadState = require("../models/ConversationReadState");
const Project = require("../models/Project");
const Student = require("../models/Student");
const User = require("../models/User");

const MESSAGE_MAX_LENGTH = 2000;

class ChatAccessError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const withSession = (query, session) =>
  session ? query.session(session) : query;

const uniqueObjectIds = (ids) => {
  const values = new Map();
  for (const id of ids.filter(Boolean)) {
    values.set(id.toString(), id);
  }
  return [...values.values()];
};

const resolveProjectCreatorUserId = async (project, session) => {
  if (project.createdByUser) {
    return project.createdByUser;
  }

  if (project.projectType === "Student" && project.owner) {
    const owner = await withSession(
      Student.findById(project.owner).select("userId"),
      session
    );
    return owner?.userId || null;
  }

  if (project.createdBy) {
    const admin = await withSession(
      Admin.findById(project.createdBy).select("userId"),
      session
    );
    return admin?.userId || null;
  }

  return null;
};

const getActiveProjectUserIds = async (project, session) => {
  const creatorUserId = await resolveProjectCreatorUserId(project, session);
  const studentIds = uniqueObjectIds([
    project.owner,
    ...(project.members || []),
  ]);
  let studentQuery = Student.find({ _id: { $in: studentIds } }).select("userId");
  studentQuery = withSession(studentQuery, session);
  const students = await studentQuery;

  const projectUserIds = uniqueObjectIds([
    creatorUserId,
    ...students.map((student) => student.userId),
  ]);
  let userQuery = User.find({
    _id: { $in: projectUserIds },
    status: "active",
  }).select("_id");
  userQuery = withSession(userQuery, session);
  const activeUsers = await userQuery;
  return activeUsers.map((user) => user._id);
};

const isActiveProjectChatMember = async (project, userId, session) => {
  let userQuery = User.findOne({ _id: userId, status: "active" }).select("_id");
  userQuery = withSession(userQuery, session);
  if (!(await userQuery)) {
    return false;
  }

  const creatorUserId = await resolveProjectCreatorUserId(project, session);
  if (creatorUserId?.toString() === userId.toString()) {
    return true;
  }

  let studentQuery = Student.findOne({ userId }).select("_id");
  studentQuery = withSession(studentQuery, session);
  const student = await studentQuery;
  if (!student) {
    return false;
  }

  return Boolean(
    (project.owner && project.owner.toString() === student._id.toString()) ||
    (project.members || []).some(
      (member) => member.toString() === student._id.toString()
    )
  );
};

const ensureReadState = async (conversationId, userId, session) => {
  const filter = { conversationId, userId };
  try {
    await ConversationReadState.updateOne(
      filter,
      { $setOnInsert: { lastReadAt: new Date() } },
      { upsert: true, ...(session ? { session } : {}) }
    );
  } catch (error) {
    if (error.code !== 11000 || session) {
      throw error;
    }
    const state = await ConversationReadState.findOne(filter).select("_id");
    if (!state) {
      throw error;
    }
  }
};

const syncProjectGroupConversation = async (project, session) => {
  const creatorUserId = await resolveProjectCreatorUserId(project, session);
  if (!creatorUserId) {
    throw new ChatAccessError(
      409,
      "The project creator could not be determined for group chat setup."
    );
  }

  const participants = await getActiveProjectUserIds(project, session);
  const query = Conversation.findOneAndUpdate(
    { projectId: project._id, type: "group" },
    {
      $set: {
        participants,
        admins: [creatorUserId],
        createdByUser: creatorUserId,
      },
      $setOnInsert: {
        projectId: project._id,
        type: "group",
      },
    },
    {
      new: true,
      upsert: true,
      runValidators: true,
      setDefaultsOnInsert: true,
      ...(session ? { session } : {}),
    }
  );
  let conversation;
  try {
    conversation = await query;
  } catch (error) {
    if (error.code !== 11000 || session) {
      throw error;
    }
    conversation = await Conversation.findOne({
      projectId: project._id,
      type: "group",
    });
    if (!conversation) {
      throw error;
    }
  }

  for (const userId of participants) {
    await ensureReadState(conversation._id, userId, session);
  }

  return conversation;
};

const getProjectForChat = async (projectId, userId, session) => {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new ChatAccessError(400, "Invalid project ID.");
  }

  const projectQuery = Project.findOne({ _id: projectId, isActive: true });
  const project = await withSession(projectQuery, session);
  if (!project) {
    throw new ChatAccessError(404, "Project not found or inactive.");
  }

  if (!(await isActiveProjectChatMember(project, userId, session))) {
    throw new ChatAccessError(403, "You are not an active project member.");
  }

  return project;
};

const getUserSummaries = async (userIds) => {
  const ids = uniqueObjectIds(userIds);
  if (!ids.length) {
    return [];
  }

  const [users, students, admins] = await Promise.all([
    User.find({ _id: { $in: ids } }).select("username role"),
    Student.find({ userId: { $in: ids } }).select("userId name"),
    Admin.find({ userId: { $in: ids } }).select("userId name"),
  ]);
  const studentsByUserId = new Map(
    students.map((student) => [student.userId.toString(), student])
  );
  const adminsByUserId = new Map(
    admins.map((admin) => [admin.userId.toString(), admin])
  );

  return users.map((user) => {
    const student = studentsByUserId.get(user._id.toString());
    const admin = adminsByUserId.get(user._id.toString());
    return {
      id: user._id,
      username: user.username,
      role: user.role,
      name: student?.name || admin?.name || user.username,
      avatarUrl: student?.avatarUrl || admin?.avatarUrl || null,
    };
  });
};

const getReadState = async (conversationId, userId) =>
  ConversationReadState.findOne({ conversationId, userId }).select("lastReadAt");

const getConversationSummary = async (conversation, currentUserId) => {
  const participants = await getUserSummaries(conversation.participants);
  const readState = await getReadState(conversation._id, currentUserId);
  const unreadCount = await ChatMessage.countDocuments({
    conversationId: conversation._id,
    senderId: { $ne: currentUserId },
    createdAt: { $gt: readState?.lastReadAt || new Date(0) },
  });

  return {
    id: conversation._id,
    projectId: conversation.projectId,
    type: conversation.type,
    participants,
    otherParticipant:
      conversation.type === "direct"
        ? participants.find(
            (participant) =>
              participant.id.toString() !== currentUserId.toString()
          ) || null
        : null,
    lastMessageText: conversation.lastMessageText,
    lastMessageAt: conversation.lastMessageAt,
    lastMessageSenderId: conversation.lastMessageSenderId,
    unreadCount,
  };
};

const getProjectChatOverview = async (projectId, userId) => {
  const project = await getProjectForChat(projectId, userId);
  const group = await syncProjectGroupConversation(project);
  const directConversations = await Conversation.find({
    projectId: project._id,
    type: "direct",
    participants: userId,
  }).sort({ lastMessageAt: -1, updatedAt: -1 });
  const userIds = await getActiveProjectUserIds(project);
  const [members, groupSummary, directSummaries] = await Promise.all([
    getUserSummaries(userIds),
    getConversationSummary(group, userId),
    Promise.all(
      directConversations.map((conversation) =>
        getConversationSummary(conversation, userId)
      )
    ),
  ]);

  return {
    project: { id: project._id, title: project.title },
    group: groupSummary,
    conversations: directSummaries,
    members,
  };
};

const createDirectConversation = async (projectId, userId, participantId) => {
  if (!mongoose.Types.ObjectId.isValid(participantId)) {
    throw new ChatAccessError(400, "Invalid conversation participant ID.");
  }

  const project = await getProjectForChat(projectId, userId);
  if (!(await isActiveProjectChatMember(project, participantId))) {
    throw new ChatAccessError(
      403,
      "The selected student is not an active project member."
    );
  }
  if (participantId.toString() === userId.toString()) {
    throw new ChatAccessError(400, "You cannot start a conversation with yourself.");
  }

  const participants = uniqueObjectIds([userId, participantId]).sort((a, b) =>
    a.toString().localeCompare(b.toString())
  );
  const participantKey = participants.map((id) => id.toString()).join(":");
  let conversation;

  try {
    conversation = await Conversation.findOneAndUpdate(
      { projectId: project._id, type: "direct", participantKey },
      {
        $setOnInsert: {
          projectId: project._id,
          type: "direct",
          participants,
          participantKey,
          createdByUser: userId,
        },
      },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) {
      throw error;
    }
    conversation = await Conversation.findOne({
      projectId: project._id,
      type: "direct",
      participantKey,
    });
  }

  await Promise.all(
    participants.map((participant) =>
      ensureReadState(conversation._id, participant)
    )
  );
  return getConversationSummary(conversation, userId);
};

const getAuthorizedConversation = async (conversationId, userId, session) => {
  if (!mongoose.Types.ObjectId.isValid(conversationId)) {
    throw new ChatAccessError(400, "Invalid conversation ID.");
  }

  const conversationQuery = Conversation.findById(conversationId);
  const conversation = await withSession(conversationQuery, session);
  if (!conversation) {
    throw new ChatAccessError(404, "Conversation not found.");
  }

  const project = await getProjectForChat(
    conversation.projectId,
    userId,
    session
  );
  const isParticipant = conversation.participants.some(
    (participant) => participant.toString() === userId.toString()
  );
  if (!isParticipant) {
    throw new ChatAccessError(403, "You are not a participant in this conversation.");
  }

  return { conversation, project };
};

const sanitizeMessageContent = (content) => {
  if (typeof content !== "string") {
    throw new ChatAccessError(400, "Message content must be text.");
  }

  const sanitized = content
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
  if (!sanitized) {
    throw new ChatAccessError(400, "Message content cannot be empty.");
  }
  if (sanitized.length > MESSAGE_MAX_LENGTH) {
    throw new ChatAccessError(
      400,
      `Message content cannot exceed ${MESSAGE_MAX_LENGTH} characters.`
    );
  }
  return sanitized;
};

const saveMessage = async (conversationId, senderId, content) => {
  const sanitizedContent = sanitizeMessageContent(content);
  const session = await mongoose.startSession();
  let savedMessage;

  try {
    await session.withTransaction(async () => {
      const { conversation, project } = await getAuthorizedConversation(
        conversationId,
        senderId,
        session
      );
      if (
        conversation.type === "group" &&
        !conversation.participants.some(
          (participant) => participant.toString() === senderId.toString()
        )
      ) {
        throw new ChatAccessError(403, "You cannot send messages to this group.");
      }
      if (conversation.type === "direct") {
        const otherParticipants = conversation.participants.filter(
          (participant) => participant.toString() !== senderId.toString()
        );
        if (
          otherParticipants.length !== 1 ||
          !(await isActiveProjectChatMember(
            project,
            otherParticipants[0],
            session
          ))
        ) {
          throw new ChatAccessError(
            403,
            "The other participant is no longer an active project member."
          );
        }
      }

      const [message] = await ChatMessage.create(
        [
          {
            conversationId: conversation._id,
            projectId: project._id,
            senderId,
            content: sanitizedContent,
          },
        ],
        { session }
      );
      await Conversation.updateOne(
        { _id: conversation._id },
        {
          $set: {
            lastMessageText: sanitizedContent,
            lastMessageAt: message.createdAt,
            lastMessageSenderId: senderId,
          },
        },
        { session }
      );
      savedMessage = message;
    });
  } finally {
    await session.endSession();
  }

  const [sender] = await getUserSummaries([senderId]);
  return {
    id: savedMessage._id,
    conversationId: savedMessage.conversationId,
    projectId: savedMessage.projectId,
    content: savedMessage.content,
    createdAt: savedMessage.createdAt,
    sender,
  };
};

const getConversationMessages = async (
  conversationId,
  userId,
  { before, limit = 50 } = {}
) => {
  await getAuthorizedConversation(conversationId, userId);
  const query = { conversationId };
  if (before) {
    if (!mongoose.Types.ObjectId.isValid(before)) {
      throw new ChatAccessError(400, "Invalid message cursor.");
    }
    query._id = { $lt: before };
  }

  const messages = await ChatMessage.find(query)
    .sort({ _id: -1 })
    .limit(limit);
  const senders = await getUserSummaries(
    messages.map((message) => message.senderId)
  );
  const sendersById = new Map(
    senders.map((sender) => [sender.id.toString(), sender])
  );
  return messages.reverse().map((message) => ({
    id: message._id,
    conversationId: message.conversationId,
    projectId: message.projectId,
    content: message.content,
    createdAt: message.createdAt,
    sender: sendersById.get(message.senderId.toString()),
  }));
};

const markConversationRead = async (conversationId, userId) => {
  await getAuthorizedConversation(conversationId, userId);
  await ConversationReadState.findOneAndUpdate(
    { conversationId, userId },
    { $set: { lastReadAt: new Date() } },
    { upsert: true, new: true, runValidators: true }
  );
};

module.exports = {
  ChatAccessError,
  MESSAGE_MAX_LENGTH,
  resolveProjectCreatorUserId,
  getActiveProjectUserIds,
  isActiveProjectChatMember,
  syncProjectGroupConversation,
  getProjectForChat,
  getUserSummaries,
  getConversationSummary,
  getProjectChatOverview,
  createDirectConversation,
  getAuthorizedConversation,
  getConversationMessages,
  markConversationRead,
  saveMessage,
};
