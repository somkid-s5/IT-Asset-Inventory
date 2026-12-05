<div align="center">

# SysOps — IT Inventory Registry

**An internal infrastructure inventory and documentation workspace**

![SysOps product cover](assets/readme/cover.svg)

[![Live Full-Stack Demo](https://img.shields.io/badge/Live_Demo-demo--sysops.smart--th.com-0F766E?style=for-the-badge)](https://demo-sysops.smart-th.com)

![Next.js](https://img.shields.io/badge/Next.js-Frontend-black?logo=next.js)
![NestJS](https://img.shields.io/badge/NestJS-Backend-e0234e?logo=nestjs)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Database-4169e1?logo=postgresql)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ed?logo=docker)

</div>

## Overview

SysOps is an internal IT inventory registry for applications, hardware assets, virtual machines, databases, credentials, and technical documentation. The product is intentionally focused on trustworthy inventory data; ticketing and SLA management are not included.

For team workflows, roles, secret handling and system administration, read the [Thai user and administrator guide](docs/คู่มือผู้ใช้และผู้ดูแล.md) before deployment.

## Interactive Demo

- **Live URL:** [https://demo-sysops.smart-th.com](https://demo-sysops.smart-th.com)
- **Architecture:** Next.js frontend + NestJS serverless API on Vercel backed by Neon PostgreSQL (seeded with assets, VMs, databases, applications, and KB docs).
- **Features:** 1-Click Role Login & instant top-banner role switcher (`ADMIN`, `EDITOR`, `VIEWER`) to test RBAC live, Demo Sign-Up (`EDITOR` role), protected seed accounts, and daily 03:00 UTC+7 automatic reset (`.github/workflows/demo-reset.yml`).
- **Isolation:** All demo routes and banner UI are gated behind `DEMO_MODE=true` / `NEXT_PUBLIC_DEMO_MODE=true` (disabled by default).

## Features

- Asset, VM, application, and database inventory with controlled access
- Application records linking related infrastructure and documentation
- vCenter source management and VM discovery
- Knowledge Base for internal technical documentation
- Dashboard and data-quality review for inventory records
- Detailed encrypted inventory workbook export for team hand-off
- Audit logging, encrypted credentials, JWT authentication, and role-based access control

## Product screenshots

| Operations Dashboard | Asset Inventory |
|:---:|:---:|
| ![SysOps Dashboard](docs/images/dashboard.png) | ![Asset Inventory](docs/images/assets.png) |

| Virtual Machines & vCenter Discovery | Application Registry |
|:---:|:---:|
| ![Virtual Machines](docs/images/virtual-machines.png) | ![Application registry](docs/agents/ux-audit-2026-11-18/evidence/desktop-applications.png) |

| Database Inventory | Data Quality |
|:---:|:---:|
| ![Database inventory](docs/agents/ux-audit-2026-11-18/evidence/desktop-databases.png) | ![Data quality](docs/agents/ux-audit-2026-11-18/evidence/desktop-data-quality.png) |

| Knowledge Base |
|:---:|
| ![Knowledge base](docs/agents/ux-audit-2026-11-18/evidence/desktop-docs.png) |

*The three original screenshots show seeded local development data. Application, database, data-quality and knowledge-base captures are from the November 18, 2026 local UX audit; they illustrate test-environment workflows, not production inventory.*

## Tech stack

- Frontend: Next.js 16.2, React 19, Tailwind CSS 4, TanStack Query/Table
- Backend: NestJS 11, Prisma 7.10.1, PostgreSQL
- Infrastructure: Docker Compose and VMware vCenter integration

## Local development

### Prerequisites

- Node.js 24.22.3 LTS
- Docker Desktop with Docker Compose

Confirm `node --version` reports `v24.22.3` before running project npm or Prisma commands.

### Configuration

Generate an ignored root `.env` with local-only random secrets. The script does not print secret values.

```powershell
node scripts/setup.js
```

Install dependencies from the lockfiles in both applications.

```powershell
Set-Location backend
npm ci
Set-Location ..\frontend
npm ci
Set-Location ..
```

Important settings include `DATABASE_URL`, `JWT_SECRET`, `CREDENTIAL_ENCRYPTION_KEY`, `BOOTSTRAP_SECRET`, `APP_HOST`, `FRONTEND_URL`, and the three `DEFAULT_*_PASSWORD` values. Keep the generated `.env` local and never commit it. `REGISTRATION_SECRET` remains a deprecated compatibility alias only.

vCenter sync uses real HTTPS connections by default. The built-in sample adapter is development-only and opt-in: set `VCENTER_MOCK_ENABLED=true` only when intentionally testing against a known mock hostname such as `infrapilot.local`. It is rejected in production; leave it `false` or unset for real vCenter connections.

### Start the development stack

Run PostgreSQL 15 in Docker while keeping the backend and frontend native for fast development feedback.

```powershell
docker compose --env-file .env -f docker-compose.db.yml up -d

Set-Location backend
npx prisma generate
npx prisma migrate deploy
npx prisma db seed
npm run start:dev
```

In a second terminal:

```powershell
Set-Location frontend
npm run dev -- --port 3000
```

The seed command is development-only, requires `ALLOW_DEVELOPMENT_SEED=true`, preserves existing records, and upserts repeatable fixtures. It refuses to run with `NODE_ENV=production`.

Open `http://localhost:3000`; the API is available at `http://localhost:3001/api` and PostgreSQL is bound to `127.0.0.1:5435`. Use `/api/health/live` for process liveness and `/api/health/ready` for PostgreSQL readiness; readiness returns HTTP 503 when the database is unavailable.

### Internal HTTPS deployment

For a team deployment, follow the [production deployment guide](docs/DEPLOYMENT_GUIDE.md). It uses `deploy/.env.production.example`, requires fresh production secrets, and does not enable development seed accounts. Do not reuse the local development `.env` for a team server.

Caddy issues a certificate from its persisted internal CA. Install the public root certificate on managed client devices using the deployment guide before users connect; do not bypass certificate warnings or distribute the CA private key.

The first administrator is created once through `POST /api/auth/bootstrap` with the `x-bootstrap-key` header set to `BOOTSTRAP_SECRET`. Subsequent self-registration is rejected; create additional users from the Admin Users screen.

### Stop without deleting data

Stop the two native development processes with `Ctrl+C`, then stop only the database container:

```powershell
docker compose --env-file .env -f docker-compose.db.yml stop
```

Do not use `docker compose down -v`; the `postgres_test_data` named volume contains the local database.

## Verification

```powershell
Set-Location backend
npm run build
npm run lint
npm run test:ci
npm run test:e2e  # Requires an isolated database and API configuration

Set-Location ..\frontend
npm run lint
npm run test:unit
npm run build
npm run test:e2e  # Requires the API, PostgreSQL, and frontend test configuration
```

See [current CI runs](https://github.com/somkid-s5/IT-Asset-Inventory/actions) for build and browser acceptance results. The latest CI configuration explicitly pins the frontend to port 3000 to avoid the backend environment port conflict.

For the documented acceptance baseline and remaining team-deployment gates, see [release readiness checked through 2026-11-17](docs/release-readiness-2026-11-17.md). For install/upgrade/HTTPS steps, see the [deployment guide](docs/DEPLOYMENT_GUIDE.md); for recovery, see the [backup and recovery contract](docs/backup-recovery.md).
