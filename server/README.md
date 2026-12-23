# Project member management API

All endpoints require the existing JWT bearer token.

## View project members

`GET /api/projects/:projectId` returns the project owner and the complete list
of currently active members in `data.members`. Access is checked against the
current project membership on every request.

## Remove a project member

`DELETE /api/projects/:projectId/members/:studentId`

Only the project creator can call this endpoint. The project creator cannot be
removed. A successful response removes the student from `Project.members`,
records their membership as `Removed`, rejects any pending invitation for that
student, and returns:

```json
{
  "success": true,
  "message": "Project member removed successfully.",
  "data": {
    "projectId": "…",
    "studentId": "…",
    "membershipStatus": "Removed",
    "removedAt": "…"
  }
}
```

Repeating a successful removal returns HTTP 200 with `alreadyRemoved: true`.
Malformed IDs return HTTP 400, an unauthorized caller receives HTTP 403, and
an unknown or inactive project/member returns HTTP 404. MongoDB must support
transactions (for example, run as a replica set); otherwise the endpoint
returns HTTP 503.

Accepting a later invitation restores the student to the active member list
and changes their membership status back to `Active`.

Project file and folder API routes check current project membership. Files are
currently delivered from Cloudinary using public URLs, however; a URL copied
before removal cannot be invalidated by this membership endpoint.

## Project chat

The project group conversation is created in the same MongoDB transaction as
project creation. Accepting an invitation adds the student to the group in the
invitation transaction; removing a member updates the group and invalidates
project direct-message access in the member-removal transaction. Pending and
rejected invitees are not chat members.

All chat HTTP endpoints require the existing JWT bearer token:

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/chat/projects/:projectId` | Project group, direct conversations, active members, unread counts |
| `POST` | `/api/chat/projects/:projectId/direct` | Create or return the direct conversation; JSON body: `{"participantId":"<user id>"}` |
| `GET` | `/api/chat/conversations/:conversationId/messages?limit=50&before=<message id>` | Read authorized message history; limit is capped at 100 |
| `POST` | `/api/chat/conversations/:conversationId/read` | Mark an authorized conversation as read |

Socket.IO uses the same server origin and authenticates with
`io(API_URL, { auth: { token } })`. Clients may emit `chat:join-project`,
`chat:join-conversation`, `chat:leave-project`,
`chat:leave-conversation`, `chat:send-message`, and `chat:mark-read`.
The server emits `chat:new-message`, `chat:presence`, `chat:member-added`,
`chat:member-removed`, `chat:access-revoked`, and `chat:error`. Join and send
events accept acknowledgement callbacks. The server validates current project
membership for REST and sensitive socket operations; client-provided IDs do
not grant room access. Messages are limited to 2,000 characters, and socket
sends are rate-limited per connection.

MongoDB transactions are required for project creation, invitation acceptance,
and member removal, so MongoDB must run as a replica set (including local
development). The existing `JWT_SECRET` and `CLIENT_ORIGIN` settings are used;
the frontend uses the existing `VITE_API_URL` setting. GitHub integration
requires the optional variables below.

## GitHub App integration

The GitHub integration is optional. Configure a GitHub App with the user
authorization flow enabled, expiring user access tokens enabled, and this
callback URL:

```text
https://<your-api-host>/api/github/oauth/callback
```

For local development, use
`http://localhost:3000/api/github/oauth/callback`. Configure the app's
repository `Administration: read and write` permission; GitHub requires it for
creating repositories and managing repository collaborators. The app does not
request the broad OAuth `repo` scope. OAuth state is one-time, PKCE-protected,
and callback return paths are restricted to `CLIENT_ORIGIN`.

Set these variables in `server/.env`:

```dotenv
GITHUB_APP_CLIENT_ID=<GitHub App client ID>
GITHUB_APP_CLIENT_SECRET=<GitHub App client secret>
GITHUB_APP_CALLBACK_URL=https://<your-api-host>/api/github/oauth/callback
GITHUB_TOKEN_ENCRYPTION_KEY=<base64-encoded 32-byte random key>
```

Generate the encryption key with:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

The encryption key must remain stable and secret; losing it makes stored GitHub
credentials unusable. Access/refresh tokens and OAuth PKCE verifiers are
encrypted at rest and are never returned by the API. The project creator
connects their GitHub account from the project dashboard, then creates the
private repository. Active members who have connected their own GitHub account
are queued as collaborators after repository creation or invitation acceptance.
Removing a member queues collaborator removal without undoing local membership
revocation. Sync failures are retried and visible in the project integration
status. If the creator disconnects while jobs are pending, collaborator
updates wait until the creator reconnects; manually remove the app's
authorization in GitHub settings if local disconnection cannot revoke it.

### GitHub API

All authenticated endpoints use the existing JWT bearer token.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `POST` | `/api/github/oauth/start` | Start OAuth; JSON body may include a same-origin `returnPath` |
| `GET` | `/api/github/oauth/callback` | GitHub callback; consumes state and redirects to the configured frontend origin |
| `GET` | `/api/github/account` | Return the caller's safe connection status, without tokens |
| `DELETE` | `/api/github/account` | Disconnect the caller's GitHub account and attempt provider revocation |
| `GET` | `/api/github/projects/:projectId/status` | Read repository and collaborator-sync status as an active project member |
| `POST` | `/api/github/projects/:projectId/repository` | Create the project's private repository; creator only |

Repository names are derived from the project title and a project-specific
suffix. If a matching repository already exists after an interrupted request,
the service verifies its owner, privacy, and project marker before reusing it.
The repository is always created private and its GitHub repository ID, owner,
name, default branch, and URL are stored on the project.

Install dependencies and run the existing scripts:

```sh
cd server
npm install
npm start

cd ../client
npm install
npm run dev
```