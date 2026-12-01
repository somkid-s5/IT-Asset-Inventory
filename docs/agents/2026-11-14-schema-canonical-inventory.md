# Database schema canonical inventory

The Prisma schema and ordered migration history define all application tables,
columns, foreign keys, and ordinary indexes. CI applies the full migration
history to a blank PostgreSQL database, then compares the result with
`backend/prisma/schema.prisma`.

The following partial unique indexes are intentional database-only guards.
Prisma schema language cannot represent their predicates, so the CI drift check
allows only these three differences and verifies their exact catalog
definitions:

| Table | Index | Predicate | Invariant |
|---|---|---|---|
| `ApplicationAccess` | `ApplicationAccess_one_primary_per_environment_idx` | `"isPrimary" = TRUE` | At most one primary access point per environment |
| `ApplicationComponentAsset` | `ApplicationComponentAsset_one_primary_per_asset_idx` | `"relationType" = 'PRIMARY'` | At most one primary application component per asset |
| `ApplicationComponentVm` | `ApplicationComponentVm_one_primary_per_vm_idx` | `"relationType" = 'PRIMARY'` | At most one primary application component per VM |

Any additional schema drift fails CI. Migration `20261114120000_reconcile_schema_drift`
removes legacy redundant Application Access indexes and makes the two implicit
many-to-many relation constraints match the current Prisma representation.
