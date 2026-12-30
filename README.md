# UniCollab – Smart Student Collaboration Platform

UniCollab is a MERN-based student collaboration platform for project management,
team invitations, task tracking, real-time communication, and GitHub
integration. Its product focus is **Complementary Skill-Based Team Formation**.

**Product focus:** Complementary Skill-Based Team Formation.

> **Feature status:** Student profiles store skills and projects store required
> skills. In the current code, project owners select invitation candidates
> manually; there is not yet an implemented complementary-skill scoring or
> automatic team-formation algorithm. The product focus describes the intended
> direction, not a feature currently available in the application.

[![React](https://img.shields.io/badge/React-19-149ECA?logo=react)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite)](https://vite.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-Express-339933?logo=nodedotjs)](https://nodejs.org/)
[![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose-47A248?logo=mongodb)](https://www.mongodb.com/)
[![Socket.IO](https://img.shields.io/badge/Realtime-Socket.IO-010101?logo=socketdotio)](https://socket.io/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

## Features

- **Role-based access:** separate admin, teacher, and student experiences using
  the existing JWT authentication.
- **Student and teacher management:** maintain accounts, profile details, and
  student/teacher skills.
- **Project workflow:** create and manage projects, mentors, required skills,
  dates, status, and team size.
- **Invitations and membership:** invite students, accept or reject invitations,
  and manage active project membership.
- **Project team management:** project creators can view their teams and remove
  accepted members; protected project resources enforce current membership.
- **Tasks and progress:** assign and track project tasks, with project and
  personal task views.
- **Real-time team chat:** project group conversations and private
  member-to-member conversations, with persisted messages and membership-aware
  access.
- **Project files and folders:** organize project files; Cloudinary is optional
  for uploads.
- **Optional GitHub App integration:** connect a GitHub account, create a
  private project repository, and synchronize active project members as
  repository collaborators.
- **Project discovery:** browse, search, and filter projects by title, category,
  skills, and status.

### Complementary Skill-Based Team Formation

The platform already captures skills on student profiles and required skills on
projects, providing a foundation for skill-aware collaboration. At present,
these fields are available to users, but candidate invitations are not ranked
or automatically composed by skill complementarity. An automatic matching
algorithm should be described as a future enhancement until it is implemented
and tested.

## Architecture

```text
React 19 + Vite browser client
    ├── REST API requests (Axios + JWT)
    └── Real-time chat (Socket.IO client)
                 │
                 ▼
Node.js + Express 5 API and Socket.IO server
    ├── Routes → controllers → services
    ├── JWT authentication and authorization middleware
    ├── Mongoose models and MongoDB transactions
    └── Optional Cloudinary and GitHub API integrations
                 │
                 ▼
MongoDB
```

### Repository layout

```text
Unicollab/
├── client/                 # React + Vite application
│   └── src/                # Views, chat UI, and styles
├── server/
│   ├── src/
│   │   ├── config/         # MongoDB and Cloudinary configuration
│   │   ├── controllers/    # HTTP request handlers
│   │   ├── middleware/     # Authentication and authorization
│   │   ├── models/         # Mongoose schemas
│   │   ├── routes/         # REST API routes
│   │   ├── services/       # Project, chat, and GitHub business logic
│   │   └── socket/         # Authenticated Socket.IO events
│   ├── scripts/            # Development/demo data utilities
│   └── test/               # Node.js test suite
├── docs/                   # Existing project documentation
├── read.md                 # Detailed user and local setup guide
└── LICENSE                 # MIT License
```

## Technology

| Area | Technologies |
|---|---|
| Frontend | React 19, Vite, React Router, Axios |
| Backend | Node.js, Express 5 |
| Database | MongoDB, Mongoose |
| Authentication | JWT, role and membership authorization |
| Real-time communication | Socket.IO |
| File uploads | Cloudinary (optional) |
| GitHub collaboration | GitHub App OAuth and GitHub REST API (optional) |
| Testing | Node.js built-in test runner |

## User roles

| Role | Typical capabilities |
|---|---|
| **Admin** | Manage student and teacher accounts, platform projects, and platform-wide records |
| **Teacher** | Mentor projects and manage project tasks |
| **Student** | Create projects, invite collaborators, accept invitations, collaborate, and update assigned task status |

## Getting Started

### Prerequisites

- Node.js compatible with the installed Vite version (Node.js 20.19+ or
  22.12+ recommended)
- npm
- MongoDB Community Server or MongoDB Atlas
- MongoDB configured as a replica set: project invitation, membership, and chat
  workflows use transactions

### 1. Get the code

```sh
git clone https://github.com/TripathiOmkar/Unicollab.git
cd Unicollab
```

The repository URL above is the preferred publication destination. If it has
not yet been created, create an empty repository under the GitHub account first;
do not initialize it with another README, license, or `.gitignore` when pushing
this existing history.

### 2. Configure MongoDB

For local MongoDB, enable a replica set named `rs0` in the MongoDB server
configuration:

```yaml
replication:
  replSetName: rs0
```

Restart MongoDB, then initialize the replica set once:

```sh
mongosh --eval "rs.initiate()"
```

The local connection string is:

```text
mongodb://127.0.0.1:27017/campus?replicaSet=rs0
```

MongoDB Atlas deployments support transactions when configured as a replica
set; use the connection string provided by Atlas instead.

When setting `MONGO_URI`, include the database name before the query string.
For example, use `/campus` for the existing local database name or
`/unicollab_prod` for a new production database namespace. A URI ending only
in `.mongodb.net/` leaves the database selection ambiguous and may cause
Mongoose to use the `test` database.

The local database URI in `server/.env` and the Atlas URI in Render are
independent settings. No application startup script copies, resets, or drops
database records. To migrate local data, back it up first and restore it to a
new/empty Atlas database namespace; do not use `mongorestore --drop`:

```powershell
$LocalDb = "campus"
$AtlasDb = "unicollab_prod"
$BackupPath = ".\unicollab-backup"
$env:LOCAL_MONGO_URI = "mongodb://127.0.0.1:27017/?replicaSet=rs0"
$env:ATLAS_MONGO_URI = "<your Atlas connection string>"

mongodump --uri $env:LOCAL_MONGO_URI --db $LocalDb --out $BackupPath
mongorestore --uri $env:ATLAS_MONGO_URI --nsFrom "$LocalDb.*" --nsTo "$AtlasDb.*" "$BackupPath\$LocalDb"
```

Verify collection counts and indexes in Atlas before changing Render's
`MONGO_URI` to the Atlas URI with the `$AtlasDb` database name. Keep the local
database and backup until production data has been verified.

### 3. Configure environment variables

Copy the templates and replace placeholders with your own values. In
PowerShell:

```powershell
Copy-Item server\.env.example server\.env
Copy-Item client\.env.example client\.env
```

In `server/.env`, set at minimum:

```dotenv
PORT=3000
MONGO_URI=mongodb://127.0.0.1:27017/campus?replicaSet=rs0
JWT_SECRET=<a-long-random-secret>
JWT_EXPIRES_IN=1d
CLIENT_ORIGIN=http://localhost:5173
```

In `client/.env`, configure the API origin:

```dotenv
VITE_API_URL=http://localhost:3000
```

Cloudinary and GitHub App settings are optional. See
[`server/.env.example`](server/.env.example) and the
[backend integration guide](server/README.md) for all settings. Never put
secrets in frontend `VITE_` variables; those are exposed to the browser.

### 4. Install and run

Install backend and frontend dependencies:

```sh
cd server
npm install
cd ../client
npm install
```

Start the backend in one terminal:

```sh
cd server
npm run dev
```

Start the frontend in another terminal:

```sh
cd client
npm run dev
```

By default, the frontend is at `http://localhost:5173` and the API is at
`http://localhost:3000`.

### 5. Create the first account

Open the frontend and use **Setup admin** to create the initial administrator.
Sign in as the admin to create teacher and student accounts. Credentials
generated during account creation are displayed once; store and share them
securely.

For local demonstrations, the server includes `server/scripts/seed-demo.js`.
Run it only against a development database; it replaces records with demo
accounts. See [`read.md`](read.md) for the demo login details and the fuller
user guide. Do not use demo credentials in production.

## Testing and validation

Run the backend tests:

```sh
cd server
npm test
```

Build the frontend:

```sh
cd client
npm run build
```

Run the frontend linter:

```sh
npm run lint
```

## Production deployment on Render

The root `render.yaml` defines two independent services:

| Service | Root directory | Build command | Start / publish |
|---|---|---|---|
| `unicollab-api` (Node web service) | repository root | `npm install` (root postinstall installs backend runtime dependencies) | `node src/server.js`; health check `/health`; Node `26.15.1` |
| `unicollab-client` (static site) | `client` | `npm ci && npm run build` | Publish `dist`; SPA routes rewrite to `/index.html`; Node `26.15.1` |

Create the two services from the Blueprint (`New` → `Blueprint`), or configure
them manually with the table above. Set the following values in the Render
service environment settings:

**Backend (`unicollab-api`)**

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `MONGO_URI` | Atlas connection string from Atlas → **Connect** → **Drivers**. Use the database user credentials created under **Database Access**. |
| `JWT_SECRET` | Recommended: keep Render's generated persistent secret. If absent, the server creates an ephemeral runtime key and invalidates tokens on restart. |
| `JWT_EXPIRES_IN` | `1d` (optional; this is the application default) |
| `CLIENT_ORIGIN` | Static-site HTTPS origin, e.g. `https://unicollab-client.onrender.com`; comma-separated origins and a trailing slash are accepted. |
| `PORT` | Do not set manually; Render provides it. |

`MONGO_URI` is the only required database configuration value that blocks
server startup. `MONGODB_URI` and MongoDB-formatted `DATABASE_URL` are accepted
as aliases when `MONGO_URI` is absent. If `JWT_SECRET` is absent, the server
generates a secure ephemeral secret and warns that tokens will be invalidated
at restart; keep the generated Render value for stable sessions. `NODE_ENV`
defaults to `production` when unset. `CLIENT_ORIGIN` is optional for process
startup, but must be configured to the frontend's HTTPS origin for browser API
and Socket.IO access. The server does not log secret values.

**Frontend (`unicollab-client`)**

| Variable | Value |
|---|---|
| `VITE_API_URL` | Backend public origin, e.g. `https://unicollab-api.onrender.com` (no trailing slash). This is a public URL, not a secret. |

After both services are created, copy the actual frontend URL into backend
`CLIENT_ORIGIN`, and the actual backend URL into frontend `VITE_API_URL`, then
redeploy both. Never put database credentials, JWT secrets, or provider secrets
in frontend `VITE_` variables.

In MongoDB Atlas, create a database user and allow the Render service to reach
the cluster through **Network Access**. Prefer restricting access to known
egress IPs when the Render plan provides them. If using a plan without fixed
egress IPs, `0.0.0.0/0` may be required; use a strong database password and a
least-privilege database user. Percent-encode special characters in the
database username or password when inserting them into the URI. The app
requires Atlas transaction support for invitation and chat workflows. The
server will not listen until its MongoDB connection succeeds.

Optional backend-only integrations: Cloudinary uploads use
`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`.
GitHub OAuth uses `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`,
`GITHUB_APP_CALLBACK_URL` (the API URL plus `/api/github/oauth/callback`), and
`GITHUB_TOKEN_ENCRYPTION_KEY`. See [server/README.md](server/README.md) for
GitHub App setup. These integrations can remain unconfigured if unused.

`GET /api/health` (also available at `/health`) is the API health check.

## Screenshots

Screenshots are not included yet. Add genuine application screenshots here
after capturing them (for example: admin dashboard, project details/team,
real-time chat, and student workspace). Do not use mockups as screenshots of
the running application.

| Admin dashboard | Project team and chat |
|---|---|
| _Screenshot to be added_ | _Screenshot to be added_ |

## API and implementation notes

- REST endpoints are mounted under `/api`; authenticated calls use the JWT
  bearer token.
- `GET /api/health` and `GET /health` report API health.
- Project invitation acceptance and removal run with MongoDB transactions.
- Chat REST endpoints are under `/api/chat`; Socket.IO shares the API server.
- Optional GitHub OAuth, account status, repository creation, and repository
  status endpoints are documented in [`server/README.md`](server/README.md).
- See [`read.md`](read.md) for the existing detailed user guide and
  [`server/README.md`](server/README.md) for membership, chat, and GitHub API
  documentation.

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/auth/login` | Authenticate a user |
| `POST` | `/api/auth/setup-admin` | Create the initial admin account |
| `GET` | `/api/projects` | List projects available to the authenticated role |
| `GET` | `/api/projects/:id` | Read a project the caller may access |
| `DELETE` | `/api/projects/:projectId/members/:studentId` | Creator-only member removal |
| `POST` | `/api/invitations` | Send a project invitation |
| `GET` | `/api/invitations/my` | Read invitations received by the student |
| `PUT` | `/api/invitations/:id/accept` | Accept an invitation and activate membership |
| `GET` | `/api/tasks/my` | Read the caller's tasks |
| `GET` | `/api/chat/projects/:projectId` | Read project conversations and active members |
| `POST` | `/api/chat/projects/:projectId/direct` | Create or return a private project conversation |
| `GET` | `/api/chat/conversations/:conversationId/messages` | Read authorized conversation history |
| `GET` / `POST` | `/api/github/projects/:projectId/...` | Read repository status or create a private repository (optional) |

## Security

- Keep `server/.env`, `client/.env`, credentials, and private keys out of Git.
- Use a unique, high-entropy `JWT_SECRET` and restrict database network access.
- Keep GitHub App secrets and token-encryption keys on the backend only.
- Do not use seeded demo accounts or development secrets in production.
- MongoDB transaction support is required for transactional workflows.

## Attribution

The existing project README credits **Rauneet Singh** and links to the
[Rauneet11 GitHub profile](https://github.com/Rauneet11). The project is
prepared for publication at
[TripathiOmkar/Unicollab](https://github.com/TripathiOmkar/Unicollab);
repository ownership does not change author attribution.

## License

This project is distributed under the [MIT License](LICENSE).
