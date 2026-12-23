const assert = require("node:assert/strict");
const http = require("node:http");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { test } = require("node:test");
const { Server } = require("socket.io");
const { io: connectSocket } = require("socket.io-client");

const User = require("../src/models/User");
const chatService = require("../src/services/projectChat.service");
const {
  initializeChatSocket,
  revokeProjectChatAccess,
} = require("../src/socket/chat.socket");

const waitForConnect = (socket) =>
  new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
  });

const emitWithAck = (socket, event, payload) =>
  new Promise((resolve) => socket.emit(event, payload, resolve));

test("Socket.IO authenticates users, delivers messages, and revokes existing access", async (t) => {
  const originalSecret = process.env.JWT_SECRET;
  const originalFindById = User.findById;
  const originalOverview = chatService.getProjectChatOverview;
  const originalConversation = chatService.getAuthorizedConversation;
  const originalSaveMessage = chatService.saveMessage;
  const secret = "test-chat-jwt-secret";
  const userId = new mongoose.Types.ObjectId();
  const projectId = new mongoose.Types.ObjectId();
  const conversationId = new mongoose.Types.ObjectId();
  let canJoin = true;
  let savedMessageCount = 0;

  process.env.JWT_SECRET = secret;
  User.findById = () => ({
    select: async () => ({
      _id: userId,
      username: "student1",
      role: "student",
      status: "active",
    }),
  });
  chatService.getProjectChatOverview = async () => {
    if (!canJoin) {
      throw new chatService.ChatAccessError(403, "You are not an active project member.");
    }
    return {
      project: { id: projectId, title: "Test project" },
      group: {
        id: conversationId,
        participants: [{ id: userId, name: "Student One" }],
      },
    };
  };
  chatService.getAuthorizedConversation = async () => ({
    project: { _id: projectId },
    conversation: {
      _id: conversationId,
      type: "group",
      participants: [userId],
    },
  });
  chatService.saveMessage = async (_conversationId, senderId, content) => {
    savedMessageCount += 1;
    return {
      id: new mongoose.Types.ObjectId(),
      conversationId,
      projectId,
      content,
      sender: { id: senderId, name: "Student One" },
    };
  };

  const server = http.createServer();
  const io = new Server(server, { maxHttpBufferSize: 64 * 1024 });
  initializeChatSocket(io);
  await new Promise((resolve) => server.listen(0, resolve));
  const address = server.address();
  const client = connectSocket(`http://127.0.0.1:${address.port}`, {
    auth: { token: jwt.sign({ id: userId.toString() }, secret) },
    transports: ["websocket"],
  });

  t.after(async () => {
    client.disconnect();
    await new Promise((resolve) => io.close(resolve));
    User.findById = originalFindById;
    chatService.getProjectChatOverview = originalOverview;
    chatService.getAuthorizedConversation = originalConversation;
    chatService.saveMessage = originalSaveMessage;
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  await waitForConnect(client);
  const joined = await emitWithAck(client, "chat:join-project", {
    projectId: projectId.toString(),
  });
  assert.equal(joined.success, true);

  const nextMessage = new Promise((resolve) =>
    client.once("chat:new-message", resolve)
  );
  const sent = await emitWithAck(client, "chat:send-message", {
    conversationId: conversationId.toString(),
    content: "Hello team",
  });
  assert.equal(sent.success, true);
  assert.equal((await nextMessage).content, "Hello team");
  assert.equal(savedMessageCount, 1);

  const accessRevoked = new Promise((resolve) =>
    client.once("chat:access-revoked", resolve)
  );
  await revokeProjectChatAccess(projectId, userId);
  assert.equal((await accessRevoked).projectId, projectId.toString());

  canJoin = false;
  const rejoin = await emitWithAck(client, "chat:join-project", {
    projectId: projectId.toString(),
  });
  assert.equal(rejoin.success, false);

  const sendAfterRemoval = await emitWithAck(client, "chat:send-message", {
    conversationId: conversationId.toString(),
    content: "This must not be sent",
  });
  assert.equal(sendAfterRemoval.success, false);
  assert.equal(savedMessageCount, 1);
});
