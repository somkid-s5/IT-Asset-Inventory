# Backup and recovery contract

This project has no backup vendor integration. The tracked
[`scripts/backup-db.sh`](../scripts/backup-db.sh) creates and validates a
PostgreSQL custom-format dump only. It is not a complete system backup.
For team data, the deployment owner must keep a protected recovery copy outside
this workstation and verify the complete recovery set described below.

## Recovery set

Recover these items from one coordinated point in time:

1. PostgreSQL data and the completed Prisma migration ledger.
2. The `backend_uploads` volume, including all Asset attachments and Knowledge
   Base images.
3. The exact `CREDENTIAL_ENCRYPTION_KEY` version held in the approved secrets
   manager. Keep this key outside the database dump and upload archive.
4. The application release version and migration history used by that release.
5. The `caddy_data` volume when the restore must preserve the current internal
   TLS root trusted by clients. It contains the Caddy CA private key and must
   receive the same restricted, encrypted handling as other production
   secrets. If it is not restored, Caddy creates a new root and clients must
   trust the replacement public root certificate before reconnecting. See the
   [TLS trust procedure](./DEPLOYMENT_GUIDE.md#6-trust-the-caddy-internal-ca).

Retrieve database credentials that match the restored PostgreSQL role and the
matching credential-encryption key from the secrets manager. Reusing the prior
`JWT_SECRET` preserves existing sessions; rotating it requires users to sign
in again. Do not put secret values in the backup manifest or repository.

Record the recovery point timestamp, artifact identifiers/checksums, application
version, and key version. Do not put plaintext keys, credential values, or
recovery secrets in this repository.

## Legacy ticketing migration boundary

The V1 cutover migration `20260712150000_remove_ticketing` removes legacy
Client, Ticket, TicketComment, and ticket-related AuditLog rows. The Backend
preflight stops an upgrade before migrations if it finds any of those records.
It does not migrate or archive them. Keep the previous database/release or
preserve the records under the team's approved retention process; a pre-upgrade
dump is a rollback artifact, not a searchable V1 archive. The local synthetic
upgrade and restore evidence is in the
[latest isolated PostgreSQL rehearsal](../audit-2026-11-17/evidence/historical-upgrade-8ff3702a0b/upgrade-rehearsal.md).

The earlier `20260524110719_rename_article_to_doc` migration also drops the
legacy `KnowledgeArticle` table. The Backend preflight now blocks before
migrations when that table contains rows; it does not move those records into
`KnowledgeDocument`. Preserve and rehearse those records separately before
upgrading a database from that earlier baseline.

## Isolated restore drill

1. Use the deployment team's selected off-host backup method to restore
   PostgreSQL and the uploads volume to an isolated recovery target with
   network access restricted to the drill team.
2. Before starting the Backend, repair restored upload ownership with
   `docker compose --env-file .env run --rm --no-deps uploads-permissions`.
   This changes file ownership to the non-root runtime account without deleting
   file contents.
3. Inject the matching database and credential-key values from the secrets
   manager, then start the matching application build. Do not rotate the
   credential key during validation. Restore `caddy_data` if keeping the same
   client trust root; otherwise distribute the replacement public root before
   opening the recovered service to users.
4. Confirm the migration ledger and inventory invariants. Select a restored
   attachment and compare its SHA-256 with the source artifact. Through the
   authorized application path, confirm that a designated test credential can
   be decrypted without recording its plaintext.
5. Record drill start/end, observed RPO and RTO, attachment checksum result,
   credential-decryption result, inventory verification result, failures, and
   operator sign-off.
6. Destroy the isolated target and temporary artifacts under the deployment
   team's retention procedure.

## Release evidence

The production release record must include:

| Field | Required value |
|---|---|
| Target and drill date | Actual isolated production-equivalent target and UTC timestamps |
| Recovery point | PostgreSQL, upload-volume, and key version identifiers |
| Observed RPO | Elapsed time from the last recoverable coordinated point |
| Observed RTO | Time until authorized inventory operations are ready |
| Integrity checks | Attachment checksum, credential decryptability, migration ledger, inventory invariants |
| Owner and disposition | Named operator and any follow-up with due date |

No release may claim restore acceptance until the target team supplies this
observed evidence.

## Operator-generated PostgreSQL dump

For a manual PostgreSQL-only dump, run this command from the repository root on
a host with Bash and Docker Compose:

```bash
bash scripts/backup-db.sh
```

The script streams a PostgreSQL custom-format dump to `./backups`, decodes it
with `pg_restore --exit-on-error --file=/dev/null` inside the Compose PostgreSQL
container, and publishes the file only after all archive data blocks have been
read successfully. It does not require host-installed PostgreSQL client
binaries. By default it removes only `backup_*.dump` files in that backup
directory older than seven days; set `BACKUP_DIR` and `RETENTION_DAYS`
deliberately if changing the destination or retention period.
This dump does not include uploads or the credential key. Combine it with the
deployment team's chosen off-host method and the exact application release to
form a recoverable set; do not treat this script alone as a system backup.
