# ADR 0034: Keep Backup and Recovery Vendor Neutral

- Status: Accepted
- Date: 2026-11-15
- Supersedes: ADR 0024 (historical record; not operational guidance)

## Context

No backup provider or off-host destination has been selected or verified. The
application stores related recovery data in PostgreSQL, the
uploads volume, and an encryption key that must remain available with the
matching application release.

## Decision

- SysOps has no backup-provider dependency or vendor-specific integration.
- Backup and recovery remain operator responsibilities outside the application.
- The deployment owner selects and verifies an off-host method for a
  coordinated recovery set: PostgreSQL, uploads, the exact credential key
  version, and the matching application release/migration history.
- If the recovery must preserve the existing internal TLS trust root, include
  the `caddy_data` volume and protect its CA private key. Otherwise, generate a
  new root during recovery and distribute its public certificate to clients
  before reopening access.
- A restore is accepted only after an isolated recovery drill verifies data,
  attachment checksums, and credential decryptability without recording
  plaintext.

## Consequences

- `scripts/backup-db.sh` creates and validates a PostgreSQL dump only; it is not
  a complete system backup and does not protect uploads or the credential key.
- The local same-host restore evidence does not prove off-host recovery, RPO, or
  RTO. The deployment remains unverified for team data until the owner selects
  a method and records a successful isolated restore drill.
- Do not store backup credentials or encryption keys in this repository.
