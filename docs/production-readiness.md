# Production deployment runbook

## Release gate

- Run `npm run build`, read-only `npm run lint`, and `npm run test:ci` in `backend`.
- Run `npm run lint`, `npm run build`, and `npm run test:unit` in `frontend`.
- Run the authenticated Playwright acceptance suite against a disposable database and record its fixture reset and post-run integrity results.
- Review both lockfiles with `npm audit`; production dependency counts must be zero, and any remaining development-tooling advisories must have an owner and expiry in the dependency risk register.
- Verify all three roles, record create/edit/archive/restore, search and filtered pagination, cross-page relationships, attachment and direct Document access, audit history, and VM discovery/promotion on the intended deployment target.
- Confirm Database and VM lists expose no ordinary CSV export. Verify their standard API responses do not expose credential values. Verify the separate Admin-only Sensitive Inventory workbook is encrypted and covers the agreed inventory scope using synthetic credentials.
- Confirm that `FRONTEND_URL`, `JWT_SECRET`, `CREDENTIAL_ENCRYPTION_KEY`, `BOOTSTRAP_SECRET`, and `VCENTER_ALLOWED_HOSTS` are explicit production values. Do not use placeholders. `REGISTRATION_SECRET`, default seed passwords, and development seed accounts are not part of the production contract. Confirm `COOKIE_SECURE=true` and `VCENTER_MOCK_ENABLED=false`.

## Database backup and migration

1. Put the application in maintenance mode and take coordinated PostgreSQL, uploads-volume, and credential-key recovery points. Include `caddy_data` when preserving the existing TLS trust root; otherwise plan client trust distribution for the replacement root. Follow [Backup and recovery](./backup-recovery.md).
2. Restore the complete set to an isolated recovery target and record the observed RPO/RTO before running migrations.
3. Restore the backup into a disposable database and run `npx prisma migrate deploy` there first. CI verifies a clean install; it does not replace this data-bearing upgrade rehearsal.
4. Review the two intentional historical migration effects:
   - `20260524110719_rename_article_to_doc` was historically destructive. The Backend migration preflight now blocks before any migration if `KnowledgeArticle` has rows. Preserve/export that data and rehearse a copy/rename migration before deciding how to upgrade; preflight does not migrate those rows.
   - `20260712150000_remove_ticketing` intentionally removes Ticket, TicketComment, and Client data and related audit rows because ticketing is no longer part of the product.
5. Rehearse every baseline declared as supported in the release record. If no representative rehearsal exists for a baseline, do not upgrade production from it.
6. After target verification, run `npx prisma migrate deploy` once in production and retain the coordinated recovery set until post-release checks pass.

## Post-release checks

- Open the Dashboard and confirm the Needs Review count for Assets, Databases, and VMs matches the expected inventory.
- Confirm Database and VM list pages have no ordinary CSV download path and their API projections do not expose credential values. Confirm the Sensitive Inventory workbook remains encrypted and Admin-only.
- Confirm an unauthenticated attachment URL is rejected and a signed-in download works.
- Confirm vCenter endpoints are HTTPS and match `VCENTER_ALLOWED_HOSTS`.
- Verify `/api/health/live` returns 200 and `/api/health/ready` returns 200 with database status `ok`.
- Review Audit Logs for the release window.
