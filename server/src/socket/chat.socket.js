const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const User = require("../models/User");
const chatService = require("../services/projectChat.service");

const projectSockets = new Map();
let activeIO = null;

const projectRoom = (projectId) => `project-chat:${projectId}`;
const conversationRoom = (conversationId) =>
  `chat-conversation:${conversationId}`;

const addProjectSocket = (projectId, userId, socketId) => {
  let users = projectSockets.get(projectId);
  if (!users) {
    users = new Map();
    projectSockets.set(projectId, users);
  }

  let sockets = users.get(userId);
  if (!sockets) {
    sockets = new Set();
    users.set(userId, sockets);
  }
  const wasOffline = sockets.size === 0;
  sockets.add(socketId);
  return wasOffline;
};

const removeProjectSocket = (projectId, userId, socketId) => {
  const users = projectSockets.get(projectId);
  const sockets = users?.get(userId);
  if (!sockets) {
    return false;
  }

  sockets.delete(socketId);
  if (sockets.size) {
    return false;
  }
  users.delete(userId);
  if (!users.size) {
    projectSockets.delete(projectId);
  }
  return true;
};

const getOnlineUserIds = (projectId) => [
  ...(projectSockets.get(projectId)?.keys() || []),
];

const emitPresence = (projectId, userId, isOnline, excludedSocketId) => {
  if (!activeIO) {
    return;
  }
  const event = {
    projectId,
    userId,
    status: isOnline ? "online" : "offline",
  };
  if (excludedSocketId) {
    activeIO.to(projectRoom(projectId)).except(excludedSocketId).emit("chat:presence", event);
    return;
  }
  activeIO.to(projectRoom(projectId)).emit("chat:presence", event);
};

const ensureSocketUserIsActive = async (socket) => {
  const user = await User.findById(socket.data.user.id).select("_id username role status");
  if (!user || user.status !== "active") {
    throw new chatService.ChatAccessError(
      401,
      "Your chat session is no longer active."
    );
  }
  socket.data.user = {
    id: user._id.toString(),
    username: user.username,
    role: user.role,
  };
  return user;
};

const sendAck = (ack, payload) => {
  if (typeof ack === "function") {
    ack(payload);
  }
};

const reportSocketError = (socket, error, ack) => {
  const payload = {
    success: false,
    message:
      error instanceof chatService.ChatAccessError
        ? error.message
        : "Unable to complete the chat action.",
  };
  if (!(error instanceof chatService.ChatAccessError)) {
    console.error("Chat Socket Error:", error);
  }
  sendAck(ack, payload);
  socket.emit("chat:error", payload);
};

const enforceMessageRate = (socket) => {
  const now = Date.now();
  const recent = (socket.data.messageTimestamps || []).filter(
    (timestamp) => now - timestamp < 10000
  );
  if (recent.length >= 8) {
    throw new chatService.ChatAccessError(
      429,
      "You are sending messages too quickly. Please wait a moment."
    );
  }
  recent.push(now);
  socket.data.messageTimestamps = recent;
};

const joinProjectChat = async (socket, projectId) => {
  const user = await ensureSocketUserIsActive(socket);
  const overview = await chatService.getProjectChatOverview(
    projectId,
    user._id
  );
  const currentUserId = user._id.toString();
  if (
    !overview.group.participants.some(
      (participant) => participant.id.toString() === currentUserId
    )
  ) {
    throw new chatService.ChatAccessError(
      403,
      "You are not an active member of this project chat."
    );
  }

  const projectIdString = overview.project.id.toString();
  socket.data.chatProjects.add(projectIdString);
  socket.data.chatConversations.set(
    overview.group.id.toString(),
    projectIdString
  );
  await socket.join(projectRoom(projectIdString));
  await socket.join(conversationRoom(overview.group.id.toString()));

  const becameOnline = addProjectSocket(
    projectIdString,
    currentUserId,
    socket.id
  );
  if (becameOnline) {
    emitPresence(projectIdString, currentUserId, true, socket.id);
  }

  return {
    projectId: projectIdString,
    groupConversationId: overview.group.id.toString(),
    onlineUserIds: getOnlineUserIds(projectIdString),
  };
};

const leaveProjectChat = async (socket, projectId) => {
  const projectIdString = String(projectId);
  if (!socket.data.chatProjects.has(projectIdString)) {
    return;
  }

  const currentUserId = socket.data.user.id;
  socket.data.chatProjects.delete(projectIdString);
  for (const [conversationId, joinedProjectId] of socket.data.chatConversations) {
    if (joinedProjectId === projectIdString) {
      socket.data.chatConversations.delete(conversationId);
      await socket.leave(conversationRoom(conversationId));
    }
  }
  await socket.leave(projectRoom(projectIdString));
  if (removeProjectSocket(projectIdString, currentUserId, socket.id)) {
    emitPresence(projectIdString, currentUserId, false);
  }
};

const revokeProjectChatAccess = async (projectId, userId) => {
  if (!activeIO) {
    return;
  }

  const projectIdString = projectId.toString();
  const userIdString = userId.toString();
  const room = projectRoom(projectIdString);
  activeIO.to(room).emit("chat:member-removed", {
    projectId: projectIdString,
    userId: userIdString,
  });

  const users = projectSockets.get(projectIdString);
  const socketIds = [...(users?.get(userIdString) || [])];
  for (const socketId of socketIds) {
    const socket = activeIO.sockets.sockets.get(socketId);
    if (!socket) {
      continue;
    }
    socket.data.chatProjects.delete(projectIdString);
    for (const [conversationId, joinedProjectId] of socket.data.chatConversations) {
      if (joinedProjectId === projectIdString) {
        socket.data.chatConversations.delete(conversationId);
        await socket.leave(conversationRoom(conversationId));
      }
    }
    await socket.leave(room);
    socket.emit("chat:access-revoked", { projectId: projectIdString });
    if (removeProjectSocket(projectIdString, userIdString, socketId)) {
      emitPresence(projectIdString, userIdString, false);
    }
  }
};

const notifyProjectChatMemberAdded = (projectId, userId) => {
  if (!activeIO) {
    return;
  }
  activeIO.to(projectRoom(projectId.toString())).emit("chat:member-added", {
    projectId: projectId.toString(),
    userId: userId.toString(),
  });
};

const initializeChatSocket = (io) => {
  activeIO = io;

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== "string" || !token) {
        return next(new Error("Authentication required."));
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await User.findById(decoded.id).select("_id username role status");
      if (!user || user.status !== "active") {
        return next(new Error("Your account is not authorized to connect to chat."));
      }

      socket.data.user = {
        id: user._id.toString(),
        username: user.username,
        role: user.role,
      };
      socket.data.chatProjects = new Set();
      socket.data.chatConversations = new Map();
      socket.data.messageTimestamps = [];
      return next();
    } catch (error) {
      return next(new Error("Invalid or expired chat token."));
    }
  });

  io.on("connection", (socket) => {
    socket.on("chat:join-project", async (payload = {}, ack) => {
      try {
        const joined = await joinProjectChat(socket, payload.projectId);
        sendAck(ack, { success: true, data: joined });
      } catch (error) {
        reportSocketError(socket, error, ack);
      }
    });

    socket.on("chat:leave-project", async (payload = {}) => {
      await leaveProjectChat(socket, payload.projectId);
    });

    socket.on("chat:join-conversation", async (payload = {}, ack) => {
      try {
        const user = await ensureSocketUserIsActive(socket);
        const { conversation, project } =
          await chatService.getAuthorizedConversation(
            payload.conversationId,
            user._id
          );
        if (conversation.type !== "direct") {
          throw new chatService.ChatAccessError(
            400,
            "Join the project to access its group conversation."
          );
        }

        const projectIdString = project._id.toString();
        const currentUserId = user._id.toString();
        socket.data.chatProjects.add(projectIdString);
        socket.data.chatConversations.set(
          conversation._id.toString(),
          projectIdString
        );
        await socket.join(projectRoom(projectIdString));
        await socket.join(conversationRoom(conversation._id.toString()));
        const becameOnline = addProjectSocket(
          projectIdString,
          currentUserId,
          socket.id
        );
        if (becameOnline) {
          emitPresence(projectIdString, currentUserId, true, socket.id);
        }
        sendAck(ack, { success: true });
      } catch (error) {
        reportSocketError(socket, error, ack);
      }
    });

    socket.on("chat:leave-conversation", async (payload = {}) => {
      const conversationId = String(payload.conversationId || "");
      const projectId = socket.data.chatConversations.get(conversationId);
      if (projectId) {
        socket.data.chatConversations.delete(conversationId);
        await socket.leave(conversationRoom(conversationId));
      }
    });

    socket.on("chat:send-message", async (payload = {}, ack) => {
      try {
        await ensureSocketUserIsActive(socket);
        enforceMessageRate(socket);
        if (
          !mongoose.Types.ObjectId.isValid(payload.conversationId) ||
          !payload.conversationId
        ) {
          throw new chatService.ChatAccessError(400, "Invalid conversation ID.");
        }

        const conversation =
          await chatService.getAuthorizedConversation(
            payload.conversationId,
            socket.data.user.id
          );
        const conversationId = conversation.conversation._id.toString();
        const joinedProjectId = socket.data.chatConversations.get(conversationId);
        if (
          !joinedProjectId ||
          joinedProjectId !== conversation.project._id.toString() ||
          !socket.rooms.has(conversationRoom(conversationId))
        ) {
          throw new chatService.ChatAccessError(
            403,
            "Join this conversation before sending messages."
          );
        }

        const message = await chatService.saveMessage(
          conversationId,
          socket.data.user.id,
          payload.content
        );
        activeIO
          .to(conversationRoom(conversationId))
          .emit("chat:new-message", message);
        sendAck(ack, { success: true, data: message });
      } catch (error) {
        reportSocketError(socket, error, ack);
      }
    });

    socket.on("chat:mark-read", async (payload = {}, ack) => {
      try {
        await ensureSocketUserIsActive(socket);
        await chatService.markConversationRead(
          payload.conversationId,
          socket.data.user.id
        );
        sendAck(ack, { success: true });
      } catch (error) {
        reportSocketError(socket, error, ack);
      }
    });

    socket.on("disconnecting", () => {
      const currentUserId = socket.data.user?.id;
      if (!currentUserId) {
        return;
      }
      for (const projectId of socket.data.chatProjects) {
        if (removeProjectSocket(projectId, currentUserId, socket.id)) {
          socket.to(projectRoom(projectId)).emit("chat:presence", {
            projectId,
            userId: currentUserId,
            status: "offline",
          });
        }
      }
    });
  });
};

module.exports = {
  initializeChatSocket,
  revokeProjectChatAccess,
  notifyProjectChatMemberAdded,
};
