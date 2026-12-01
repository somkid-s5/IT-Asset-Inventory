# Dependency risk register

Reviewed: 2026-11-17

## Accepted development-tooling advisory

| Advisory | Locked dependency path | Scope and evidence | Owner | Expires |
|---|---|---|---|---|
| [GHSA-gcqx-w48m-w2h4](https://github.com/advisories/GHSA-gcqx-w48m-w2h4) | `deepmerge@4.3.1`, reached from Nest CLI's `fork-ts-checker-webpack-plugin` and Jest configuration | Low severity; the advisory lists no patched release. The dependency is development-only. `npm audit --omit=dev` reports zero production findings in both lockfiles. | IT Asset Inventory maintainers | 2026-12-14 |

The same deepmerge advisory accounts for the eight low-severity package entries
reported by the backend collector; they are duplicate paths to one advisory.
Do not force a major toolchain downgrade to clear the count. Recheck the
advisory before expiry, move to a supported patched toolchain if one is
available, and renew this entry only with a fresh path and production-scope
review.

## Lockfile changes

- Backend pins transitive `glob` to `14.0.2` and `minimatch` to `11.0.1` to
  address their advisories without changing the direct build/test tool versions.
- Frontend pins transitive `minimatch` to `11.0.1`.
- Both production dependency trees are gated at low severity in CI. Full audit
  gates reject moderate or higher findings; the one accepted low advisory is
  tracked above.

## Runtime compatibility follow-up

The tested runtime uses Prisma, `@prisma/client`, and `@prisma/adapter-pg`
7.10.1 with `pg` 8.23.1. Fresh PostgreSQL 15 acceptance runs reproduced one
`pg` deprecation warning from `PgTransaction.performIO` when Prisma loads
multiple included relations inside a transaction. The stack trace points into
the driver adapter and Prisma query interpreter, not a direct `client.query()`
call in application code. The latest historical upgrade rehearsal passed all
6 suites / 11 tests, including persisted relationship and audit checks after
five competing Asset reparent races; see [the current E2E log](../audit-2026-11-17/evidence/historical-upgrade-8ff3702a0b/backend-e2e.log).

Prisma's upstream [issue #29407](https://github.com/prisma/orm/issues/29407)
and [serialization PR #29979](https://github.com/prisma/orm/pull/29979)
describe this single-connection query overlap; PR #29979 was still open on
2026-11-15. The current tested lock remains on `pg` 8.x; do not move to `pg` 9
until Prisma publishes an adapter release that serializes queries on a
transaction client. Re-run relation-heavy write, failed-transaction recovery,
and concurrency acceptance when that release is available. This is a
forward-compatibility follow-up, separate from the clean production
vulnerability audit.
