const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { Client } = require('pg');

const client = new Client({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 5000,
  query_timeout: 5000,
});
const expectedDatabaseOnlyIndexes = new Map([
  ['ApplicationAccess_one_primary_per_environment_idx', /"isPrimary" = true/i],
  ['ApplicationComponentAsset_one_primary_per_asset_idx', /"relationType" = 'PRIMARY'/i],
  ['ApplicationComponentVm_one_primary_per_vm_idx', /"relationType" = 'PRIMARY'/i],
]);

async function main() {
  const diff = spawnSync(
    process.execPath,
    [
      path.resolve(__dirname, '../node_modules/prisma/build/index.js'),
      'migrate',
      'diff',
      '--from-config-datasource',
      '--to-schema',
      'prisma/schema.prisma',
      '--script',
    ],
    { encoding: 'utf8' },
  );
  if (diff.status !== 0) {
    throw new Error(`Prisma schema diff failed: ${diff.stderr || diff.stdout}`);
  }

  const statements = diff.stdout
    .split(';')
    .map((statement) => statement.replace(/^\s*--.*$/gm, '').trim())
    .filter(Boolean);
  const normalized = statements
    .map((statement) => statement.replace(/\s+/g, ' '))
    .sort();
  if (normalized.length > 0) {
    throw new Error(
      `Unexpected Prisma-managed schema drift: ${normalized.join('; ')}`,
    );
  }

  await client.connect();
  const { rows: indexes } = await client.query(`
    SELECT indexname, indexdef
    FROM pg_indexes
    WHERE schemaname = current_schema()
      AND indexname IN (
        'ApplicationAccess_one_primary_per_environment_idx',
        'ApplicationComponentAsset_one_primary_per_asset_idx',
        'ApplicationComponentVm_one_primary_per_vm_idx'
      )
  `);
  if (indexes.length !== expectedDatabaseOnlyIndexes.size) {
    throw new Error(
      `Expected ${expectedDatabaseOnlyIndexes.size} approved database-only indexes, found ${indexes.length}.`,
    );
  }
  for (const index of indexes) {
    const predicate = expectedDatabaseOnlyIndexes.get(index.indexname);
    if (!predicate || !/CREATE UNIQUE INDEX/i.test(index.indexdef) || !predicate.test(index.indexdef)) {
      throw new Error(`Database-only index does not match the canonical contract: ${index.indexname}`);
    }
  }
  process.stdout.write('Prisma schema matches the migrated database. Three approved partial uniqueness indexes are present.\n');
}

main()
  .catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  })
  .finally(async () => client.end());
