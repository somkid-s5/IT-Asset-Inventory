# Deploy SysOps V1 on an Internal IP with HTTPS

This runbook deploys the V1 stack on one internal VM using Docker Compose. The production application uses PostgreSQL, Backend, Frontend, and Caddy, with a one-shot upload-volume permission initializer. SysOps has no backup-vendor integration; the deployment owner must choose and verify a recovery method for PostgreSQL, the uploads volume, and the credential-encryption key as one restore set. Include `caddy_data` to preserve the existing client-trusted TLS root, or plan to distribute a new public root certificate after recovery. See [the recovery procedure](./backup-recovery.md). DNS, Kubernetes, and pgAdmin are outside this workflow.

## 1. Prerequisites

Prepare a deployment VM with:

- Docker Engine and Docker Compose v2;
- Bash when using the supplemental `scripts/backup-db.sh` utility (the normal Compose runtime does not depend on it);
- a stable internal IP or internal DNS name;
- TCP 80 and 443 reachable from approved client machines;
- the repository checked out locally;
- a production `.env` that is never committed.

The production Compose stack does not publish PostgreSQL to the LAN.

## 2. Create the production environment file

From the repository root:

```bash
cp deploy/.env.production.example .env
```

Replace every placeholder. Required values are:

```dotenv
POSTGRES_USER=infrapilot
POSTGRES_PASSWORD=<64-character-hex-value>
POSTGRES_DB=infrapilot_db
JWT_SECRET=<long-random-secret>
CREDENTIAL_ENCRYPTION_KEY=<exactly-64-hex-characters>
BOOTSTRAP_SECRET=<long-random-one-time-bootstrap-secret>
APP_HOST=192.168.1.50
APP_BIND_ADDRESS=192.168.1.50
FRONTEND_URL=https://192.168.1.50
NEXT_PUBLIC_API_URL=/api
VCENTER_ALLOWED_HOSTS=vcenter.example.internal
```

Production does **not** use `DEFAULT_ADMIN_PASSWORD`, `DEFAULT_EDITOR_PASSWORD`, `DEFAULT_VIEWER_PASSWORD`, development seed accounts, or vCenter mock mode.

Generate fresh secrets for the four values above with Node.js 24, then paste each line into `.env`:

```bash
node -e "const c=require('node:crypto'); for (const k of ['POSTGRES_PASSWORD','JWT_SECRET','CREDENTIAL_ENCRYPTION_KEY','BOOTSTRAP_SECRET']) console.log(k+'='+c.randomBytes(32).toString('hex'))"
```

The Compose check rejects placeholder values, repeated keys, and PostgreSQL passwords that are not at least 24 URL-safe characters. Hex output from the command meets those requirements. Keep `.env` private and replace the bootstrap secret after first use.

The committed example file is a template only. The verification script intentionally rejects it until all secret placeholders are replaced.

`APP_HOST` must be the exact IP address or internal DNS name users will open. `NEXT_PUBLIC_API_URL=/api` keeps browser API, downloads, and image requests on the same HTTPS origin.

`APP_BIND_ADDRESS` must be the approved internal interface address on the deployment VM. Compose publishes ports 80 and 443 only on that address. Confirm the address is not reachable from unapproved networks through upstream routing, firewall, VPN, or NAT rules; the host bind alone does not configure those network controls.

Before deployment, run the static production check:

```powershell
pwsh -File scripts/verify-production-compose.ps1 -EnvFile .env
```

## 3. Build and start the stack

From the repository root:

```bash
docker compose --env-file .env up -d --build --remove-orphans
```

Startup is bounded by health dependencies:

1. PostgreSQL becomes healthy while the upload-volume initializer assigns existing files to the non-root `node` runtime user.
2. Backend waits for both dependencies, runs `prisma migrate deploy`, starts, and becomes database-ready.
3. Frontend starts and becomes healthy.
4. Caddy starts after Backend and Frontend are healthy.

Check status:

```bash
docker compose --env-file .env ps
```

The default Compose project contains these services; `uploads-permissions` exits successfully after it has prepared the persisted uploads volume. `acceptance-tool` is available only through the explicit `acceptance` profile and is not started with the production runtime:

- `postgres`
- `backend`
- `frontend`
- `gateway`
- `uploads-permissions`

On the first release that adds the initializer, it repairs file ownership in the existing volume without changing file contents. After restoring an upload archive into an existing project, run the same one-shot repair before starting the Backend:

```bash
docker compose --env-file .env run --rm --no-deps uploads-permissions
```

This operation preserves uploaded files. It does not remove or recreate the volume.

## 4. Liveness and readiness

These endpoints intentionally answer different questions:

```bash
curl --fail --silent --show-error https://192.168.1.50/api/health/live
curl --fail --silent --show-error https://192.168.1.50/api/health/ready
```

Install the Caddy public root certificate from Section 6 before using these
commands. Routine health checks must validate the certificate; do not add
`-k`. Section 5 allows `-k` only for the one-time bootstrap request before
client trust is configured.

- `/api/health/live` means the Backend process is alive.
- `/api/health/ready` means required dependencies, currently PostgreSQL, are ready.

A database outage can therefore make readiness return HTTP 503 while liveness still reports the process as alive.

## 5. Bootstrap the first Administrator exactly once

There is no production default account and no self-registration flow. The first Administrator is created through the bootstrap API.

Before the Caddy root CA is trusted, use `-k` only for this controlled setup request:

```bash
curl -k -X POST "https://192.168.1.50/api/auth/bootstrap" \
  -H "Content-Type: application/json" \
  -H "x-bootstrap-key: <BOOTSTRAP_SECRET>" \
  -d '{
    "username": "admin",
    "displayName": "Infrastructure Administrator",
    "password": "<strong-initial-password>"
  }'
```

After the first user exists, the same bootstrap endpoint rejects another bootstrap attempt. Normal user creation is then Administrator-managed through the Users workflow.

Do not put `BOOTSTRAP_SECRET`, user passwords, JWT material, or the credential-encryption key in tickets, screenshots, shell history shared with others, or committed files.

## 6. Trust the Caddy internal CA

Caddy uses `tls internal`. Its CA state is persisted in the `caddy_data` volume and server certificates are renewed automatically while that volume is preserved.

Copy **only the public root certificate** from the running gateway:

```bash
docker compose --env-file .env cp gateway:/data/caddy/pki/authorities/local/root.crt ./deploy/infrapilot-caddy-root.crt
```

Never copy, distribute, or commit:

```text
/data/caddy/pki/authorities/local/root.key
```

That file is the CA private key.

### Windows client trust

Run an elevated Command Prompt or PowerShell on each managed client:

```powershell
certutil -addstore -f Root .\infrapilot-caddy-root.crt
```

For centrally managed Windows endpoints, distribute the public root certificate through the organization's normal certificate-management mechanism instead of installing it manually on every machine.

### Debian/Ubuntu client trust

```bash
sudo cp infrapilot-caddy-root.crt /usr/local/share/ca-certificates/infrapilot-caddy-root.crt
sudo update-ca-certificates
```

### RHEL-compatible client trust

```bash
sudo cp infrapilot-caddy-root.crt /etc/pki/ca-trust/source/anchors/infrapilot-caddy-root.crt
sudo update-ca-trust
```

After trust is installed, reopen the browser and use only:

```text
https://<APP_HOST>
```

Do not delete `caddy_data` during normal upgrades. Deleting that volume creates a new internal CA and requires redistributing a new root certificate.

## 7. Verify HTTP redirects to HTTPS

```bash
curl -I http://192.168.1.50
```

Expected result is a permanent redirect, normally HTTP 301 or 308, to the same host over HTTPS.

After the root CA is trusted, verify without `-k`:

```bash
curl https://192.168.1.50/api/health/ready
```

## 8. Verify Secure authentication cookies and same-origin content

Log in through `https://<APP_HOST>`, then inspect the `access_token` cookie in browser developer tools. It must be:

- `HttpOnly`
- `Secure`
- `SameSite=Lax`
- scoped to `/`

The production frontend uses `/api`, so API calls, Sensitive Inventory downloads, and Knowledge Base images remain on the same HTTPS origin. Treat any browser mixed-content warning as a release blocker.

## 9. Restart and persistence acceptance

Normal restart operations preserve PostgreSQL, uploaded Asset/Knowledge Base files, and Caddy state through named volumes:

```bash
docker compose --env-file .env restart
```

A full container recreation without volume deletion must also preserve state:

```bash
docker compose --env-file .env down
docker compose --env-file .env up -d
```

After restart, verify that previously created users, Inventory records, relationships, Documents, archived states, and encrypted credentials still work.

**Never use this in production unless intentional data destruction is approved:**

```bash
docker compose down -v
```

`-v` deletes the PostgreSQL, Backend uploads, and Caddy named volumes.

## 10. Upgrade workflow

Before upgrading a database from a version that still has Client/Ticket/Comment
tables or ticket-related audit events, preserve those records outside this V1
release. Migration `20260712150000_remove_ticketing` removes them by design. The
Backend migration preflight checks for those rows and stops before applying any
migration when it finds them. It does not export or migrate legacy ticket data.
Use a clean V1 database for this rollout; do not point it at the shared dev
database. If a future team upgrade must retain old ticketing records, resolve
their archive and retention plan before changing the database.

The preflight also checks for rows in the older `KnowledgeArticle` table before
the historical `20260524110719_rename_article_to_doc` migration can drop it. If
articles exist, startup stops before migrations; preserve them and rehearse a
copy/rename or export/import path before deciding how to proceed. The preflight
does not migrate these articles automatically.

For an application update:

```bash
git pull --ff-only
pwsh -File scripts/verify-production-compose.ps1 -EnvFile .env
docker compose --env-file .env up -d --build --remove-orphans
```

Backend startup applies committed production migrations with `prisma migrate deploy`. Do not use `prisma db push` on the production stack.

## 11. Operational checks

Useful commands:

```bash
docker compose --env-file .env ps
docker compose --env-file .env logs --tail=200 backend
docker compose --env-file .env logs --tail=200 frontend
docker compose --env-file .env logs --tail=200 gateway
```

The release acceptance sequence must also verify Login, Application topology, Assets, VM lifecycle, Databases, Documents, Global Search, Data Quality, archive/restore, role restrictions, Audit Logs, and the encrypted Sensitive Inventory Export.

## 12. Roll back an application release

Treat application rollback and database recovery as separate decisions. Prisma
migrations run forward at startup; this project does not provide automatic
down-migrations.

Before each upgrade, record the deployed release tag, keep the previous release
available, and capture the coordinated PostgreSQL/uploads/key recovery point.
Use the application-only procedure below only if no schema/migration-ledger
change was applied, or an isolated rehearsal proved that the previous release's
migration command and code support this exact migrated database. Assume a
release is incompatible until that is verified. Stop incoming traffic while
changing the application release:

```bash
docker compose --env-file .env stop gateway
```

From the same deployment directory and Compose project, check out the recorded
previous release tag and recreate only the application services while the
gateway remains stopped:

```bash
git switch --detach <previous-release-tag>
docker compose --env-file .env up -d --build backend frontend
docker compose --env-file .env exec -T backend node -e "fetch('http://127.0.0.1:3001/api/health/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
```

After readiness succeeds, restore HTTPS traffic and verify it:

```bash
curl --fail --silent --show-error https://192.168.1.50/api/health/ready
docker compose --env-file .env start gateway
```

Replace the example address with the deployment's `APP_HOST` value.

If a migration has changed the schema and compatibility with the previous
release is not proven, do not start the old image against that database. Restore
the coordinated pre-upgrade recovery set to an isolated target, test it with
the matching previous release, and follow the infrastructure team's approved
recovery cutover procedure only after the owner accepts the recovery point and
any writes that would be lost. Preserve the current volumes until that decision
is made. Never use `prisma migrate reset`, `prisma db push`, or `docker compose
down -v` as a rollback procedure. Rehearse this process on an isolated recovery
target for every supported data-bearing baseline before production.

## 13. What this runbook intentionally does not provide

V1 does not add:

- application-managed database backup or restore;
- vendor-specific backup configuration or integration;
- DNS automation;
- Kubernetes deployment;
- public Internet exposure;
- production pgAdmin;
- production seed users.

The deployment owner must select and verify an off-host backup process for the deployment VM's PostgreSQL data, uploads, credential key, and matching application release. The database dump utility in this repository does not protect the complete recovery set.
