const assert = require("node:assert/strict");
const { test } = require("node:test");
const mongoose = require("mongoose");

const Project = require("../src/models/Project");
const Student = require("../src/models/Student");
const GitHubSyncJob = require("../src/models/GitHubSyncJob");
const githubApi = require("../src/services/githubApi.service");
const githubOAuth = require("../src/services/githubOAuth.service");
const githubIntegration = require("../src/services/githubIntegration.service");
const githubController = require("../src/controllers/github.controller");
const chatService = require("../src/services/projectChat.service");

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

const query = (value) => ({
  select() {
    return this;
  },
  session() {
    return this;
  },
  then(resolve, reject) {
    return Promise.resolve(value).then(resolve, reject);
  },
});

test("GitHub repository creation always requests a private user repository", async (t) => {
  const originalFetch = global.fetch;
  let requestUrl;
  let requestOptions;
  global.fetch = async (url, options) => {
    requestUrl = url;
    requestOptions = options;
    return {
      ok: true,
      status: 201,
      json: async () => ({ id: 8, private: true }),
    };
  };
  t.after(() => {
    global.fetch = originalFetch;
  });

  const repository = await githubApi.createPrivateUserRepository("token", {
    name: "campus-project-12345678",
    description: "Campus Talent Platform project 123",
  });

  assert.equal(requestUrl, "https://api.github.com/user/repos");
  assert.equal(requestOptions.method, "POST");
  assert.equal(requestOptions.headers.Authorization, "Bearer token");
  assert.equal(JSON.parse(requestOptions.body).private, true);
  assert.equal(repository.private, true);
});

test("repository provisioning persists only a verified private repository owned by the creator", async (t) => {
  const projectId = new mongoose.Types.ObjectId();
  const creatorId = new mongoose.Types.ObjectId();
  const project = {
    _id: projectId,
    title: "Campus Research",
    isActive: true,
    members: [],
  };
  const provisioningKey = "lock-key";
  const savedProject = { ...project };
  let projectUpdateCalls = 0;
  let repositoryDescription;
  let persistedUpdate;

  stubMethods(t, [
    [mongoose, {
      startSession: async () => ({
        withTransaction: async (callback) => callback(),
        endSession: async () => {},
      }),
    }],
    [Project, {
      findById: () => query(project),
      findOneAndUpdate: (filter, update) => {
        projectUpdateCalls += 1;
        if (projectUpdateCalls === 1) {
          assert.equal(filter.githubRepositoryId, null);
          return query({ ...project, githubRepositoryProvisioningKey: provisioningKey });
        }
        persistedUpdate = update.$set;
        Object.assign(savedProject, update.$set);
        return query(savedProject);
      },
    }],
    [Project, {
      updateOne: async () => ({ modifiedCount: 1 }),
    }],
    [Student, {
      find: () => query([]),
    }],
    [GitHubSyncJob, {
      countDocuments: async () => 0,
    }],
    [githubOAuth, {
      getAccessToken: async () => ({
        accessToken: "access-token",
        account: { githubUserId: 456, login: "creator" },
      }),
    }],
    [githubApi, {
      createPrivateUserRepository: async (_token, options) => {
        repositoryDescription = options.description;
        return {
          id: 789,
          name: options.name,
          owner: { id: 456, login: "creator" },
          private: true,
          default_branch: "main",
          html_url: `https://github.com/creator/${options.name}`,
        };
      },
    }],
  ]);

  const result = await githubIntegration.createProjectGitHubRepository(
    projectId,
    creatorId
  );

  assert.equal(result.private, true);
  assert.equal(result.ownerLogin, "creator");
  assert.equal(result.repositoryId, 789);
  assert.equal(savedProject.githubRepositoryId, 789);
  assert.equal(savedProject.githubRepositoryPrivate, true);
  assert.equal(savedProject.githubRepositoryOwnerId, 456);
  assert.equal(savedProject.githubRepositoryProvisioningKey, null);
  assert.match(repositoryDescription, new RegExp(projectId.toString()));
  assert.equal(persistedUpdate.githubRepositoryId, 789);
});

test("non-creators cannot create a project's GitHub repository", async (t) => {
  const creatorId = new mongoose.Types.ObjectId();
  let serviceCalled = false;
  const res = {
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
  };

  stubMethods(t, [
    [chatService, {
      resolveProjectCreatorUserId: async () => creatorId,
    }],
    [githubIntegration, {
      createProjectGitHubRepository: async () => {
        serviceCalled = true;
      },
    }],
  ]);

  await githubController.createProjectRepository(
    {
      project: { _id: new mongoose.Types.ObjectId() },
      user: { _id: new mongoose.Types.ObjectId() },
    },
    res
  );

  assert.equal(res.statusCode, 403);
  assert.equal(serviceCalled, false);
});
