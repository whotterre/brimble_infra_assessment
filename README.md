# Brimble Infrastructure Assessment

Containerized deployment orchestrator with:

- Fastify API (TypeScript, ESM)
- PostgreSQL + Prisma
- JWT auth (signup, login, me)
- Deployment pipeline for `git` and `zip` sources
- Railpack build integration
- Docker runtime launch
- SSE deployment log streaming
- Caddy reverse proxy

## System Architecture

![System architecture diagram](image.png)

## Project Layout

```text
.
├── Caddyfile
├── docker-compose.yml
├── setup.sh
├── image.png
└── backend/
		├── package.json
		├── prisma.config.ts
		├── prisma/
		│   └── schema.prisma
		└── api/src/
				├── main.ts
				├── handlers/
				├── services/
				├── repositories/
				├── routes/
				├── dto/
				├── infra/
				└── utils/
```

## Core Components

- `backend/api/src/main.ts`: Fastify bootstrap, multipart config, route registration.
- `backend/api/src/routes/auth.routes.ts`: auth endpoints.
- `backend/api/src/routes/depl.routes.ts`: deployment create + log stream endpoints.
- `backend/api/src/services/depl.service.ts`: deployment pipeline orchestration.
- `backend/api/src/repositories/depl.repository.ts`: deployment persistence + state updates.
- `backend/prisma/schema.prisma`: database schema (users, deployments, deployment logs).
- `docker-compose.yml`: local stack (BuildKit, Postgres, backend, Caddy).
- `setup.sh`: installs runtime tooling inside backend container (`git`, `docker`, `railpack`, `unzip`).

## Prerequisites

- Docker Desktop (Linux containers mode)
- Docker Compose v2
- Ports available:
	- `80` (Caddy)
	- `4000` (backend direct)
	- `5432` (Postgres)

## Quick Start (Docker)

1. Start the stack:

```bash
docker compose up --build
```

2. Verify health:

```bash
curl http://localhost/health
# or direct backend
curl http://localhost:4000/health
```

3. Follow backend logs:

```bash
docker compose logs -f backend
```

## Environment Variables

Reference: `backend/.env.example`

- `PORT` (default `4000`)
- `DATABASE_URL`
- `JWT_SECRET`
- `JWT_EXPIRES_IN` (default `1d`)
- `BCRYPT_SALT_ROUNDS` (default `12`)

## API Endpoints

Base URL via Caddy: `http://localhost`

### Health

- `GET /health`

### Auth

- `POST /auth/signup`
- `POST /auth/login`
- `GET /auth/me` (Bearer token)

### Deployments

- `POST /deployments` (Bearer token, `multipart/form-data`)
- `GET /deployments/:deploymentId/logs` (Bearer token, SSE stream)

## Deployment Request Format

`POST /deployments` expects multipart form data:

- `name`: deployment name
- `sourceType`: `git` or `zip`
- `sourceUrl`: git URL (for `git` source)
- `sourceZip`: zip file (for `zip` source)

Provide exactly one source:

- `sourceUrl`
- or `sourceZip`

## Example Workflow

### 1) Sign up

```bash
curl -X POST http://localhost/auth/signup \
	-H "Content-Type: application/json" \
	-d '{"email":"demo@example.com","password":"password123"}'
```

### 2) Login

```bash
curl -X POST http://localhost/auth/login \
	-H "Content-Type: application/json" \
	-d '{"email":"demo@example.com","password":"password123"}'
```

Save `token` from the login response.

### 3) Create deployment (git)

```bash
curl -X POST http://localhost/deployments \
	-H "Authorization: Bearer <TOKEN>" \
	-F "name=my-service" \
	-F "sourceType=git" \
	-F "sourceUrl=https://github.com/vercel/next.js.git"
```

### 4) Stream logs

```bash
curl -N http://localhost/deployments/<DEPLOYMENT_ID>/logs \
	-H "Authorization: Bearer <TOKEN>"
```

## Build and Type Check

From `backend/`:

```bash
npm run build
```

## Data Model (Summary)

- `User`
	- email/password auth
- `Deployment`
	- creator FK
	- status lifecycle (`PENDING`, `BUILDING`, `DEPLOYING`, `RUNNING`, `FAILED`, `CANCELLED`)
	- infra metadata (`imageTag`, `containerId`, ports/URL)
- `DeploymentLog`
	- per-deployment log entries

## Operational Notes

- Backend currently returns `201` quickly and runs deployment pipeline asynchronously.
- SSE is intended for live deployment progress.
- Build/runtime execution depends on host Docker availability and tool installation in container.

## Troubleshooting

### `The table public.User does not exist`

Migrations were not applied. Recreate/boot stack and ensure migrate step runs:

```bash
docker compose up --build
```

### `Deployment_creatorId_fkey` violation

Token user does not exist in DB anymore (stale token after reset). Login again and retry.

### Pipeline appears stalled during image export

Inspect backend logs and SSE stream together:

```bash
docker compose logs -f backend
curl -N http://localhost/deployments/<DEPLOYMENT_ID>/logs -H "Authorization: Bearer <TOKEN>"
```

### Port collisions

If `80`, `4000`, or `5432` are already in use, stop conflicting services or remap ports in `docker-compose.yml`.

## Security Notes

- Replace default `JWT_SECRET` before real usage.
- Default DB credentials in compose are for local development only.
- Do not expose this stack directly to public internet without hardening.