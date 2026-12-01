import assert from 'node:assert/strict';
import test from 'node:test';
import {
  UAT_ENTITY_TARGET,
  UAT_ENVIRONMENTS,
  UAT_USERNAMES,
  assertUatBatchSourceResult,
  assertUatEntityCounts,
  assertUatUserSet,
  buildUatApplication,
  buildUatAsset,
  buildUatDatabase,
  buildUatKnowledgeDocument,
  buildUatVmCuration,
  uatEntityNames,
} from './vcenter-manual-pull-uat.mjs';

test('fixture builders describe exactly 100 cross-linked synthetic entities across PROD, UAT, and TEST', () => {
  const names = Array.from({ length: UAT_ENTITY_TARGET }, (_, offset) => uatEntityNames(offset + 1));

  assert.equal(new Set(names.map(({ app }) => app)).size, UAT_ENTITY_TARGET);
  assert.equal(new Set(names.map(({ asset }) => asset)).size, UAT_ENTITY_TARGET);
  assert.equal(new Set(names.map(({ database }) => database)).size, UAT_ENTITY_TARGET);
  assert.deepEqual(new Set(names.map(({ environment }) => environment)), new Set(UAT_ENVIRONMENTS));

  for (let index = 1; index <= UAT_ENTITY_TARGET; index += 1) {
    const entity = uatEntityNames(index);
    const asset = buildUatAsset(index);
    const application = buildUatApplication(index, `asset-id-${index}`);
    const componentId = `component-id-${index}`;
    const curation = buildUatVmCuration(index, { [entity.environment]: componentId });
    const database = buildUatDatabase(index, `vm-id-${index}`);
    const document = buildUatKnowledgeDocument(index, {
      categoryId: 'category-id',
      applicationId: `application-id-${index}`,
      assetId: `asset-id-${index}`,
      vmId: `vm-id-${index}`,
      databaseId: `database-id-${index}`,
    });

    assert.equal(asset.assetId, `UAT-${entity.suffix}`);
    assert.equal(application.environments[0].name, entity.environment);
    assert.deepEqual(application.environments[0].components[0].assetIds, [asset.id ?? `asset-id-${index}`]);
    assert.deepEqual(curation.componentLinks.map(({ componentId: linkedId }) => linkedId), [componentId]);
    assert.equal(curation.environment, entity.environment);
    assert.equal(database.hostVmId, `vm-id-${index}`);
    assert.equal(database.environment, entity.environment);
    assert.equal(database.logicalDatabases.length, 1);
    assert.deepEqual(document.applicationIds, [`application-id-${index}`]);
    assert.deepEqual(document.assetIds, [`asset-id-${index}`]);
    assert.deepEqual(document.vmIds, [`vm-id-${index}`]);
    assert.deepEqual(document.databaseIds, [`database-id-${index}`]);
  }
});

test('fixture intentionally includes missing ownership and operational context', () => {
  const incompleteAsset = buildUatAsset(8);
  const incompleteApplication = buildUatApplication(11, 'asset-id-11');
  const incompleteDatabase = buildUatDatabase(10, 'vm-id-10');

  assert.equal(incompleteAsset.owner, undefined);
  assert.equal(incompleteApplication.technicalOwner, undefined);
  assert.equal(incompleteDatabase.backupPolicy, undefined);
  assert.equal(incompleteDatabase.accounts.length, 1);
});

test('verifier enforces exact totals including persisted promoted Discovery rows', () => {
  const counts = {
    assets: 100,
    applications: 100,
    vmInventory: 100,
    databases: 100,
    knowledgeDocuments: 100,
    discoveries: 100,
    pendingDiscoveries: 0,
    sources: 1,
  };

  assert.equal(assertUatEntityCounts(counts), true);
  assert.throws(() => assertUatEntityCounts({ ...counts, discoveries: 0 }), /source discovery count/);
  assert.throws(() => assertUatEntityCounts({ ...counts, pendingDiscoveries: 1 }), /zero unpromoted Discovery/);
  assert.throws(() => assertUatEntityCounts({ ...counts, vmInventory: 99 }), /exactly 100/);
});

test('batch result check uses additive per-source results alongside direct outcomes', () => {
  const result = assertUatBatchSourceResult({
    success: true,
    successCount: 1,
    failedCount: 0,
    staleCount: 0,
    sourceResults: [{
      sourceId: 'source-uat',
      success: true,
      outcomes: { new: 0, changed: 0, unchanged: 100, missing: 0, returned: 0, incompleteDetails: 0 },
    }],
  }, 'source-uat');

  assert.equal(result.outcomes.unchanged, 100);
  assert.throws(() => assertUatBatchSourceResult({ success: true }, 'source-uat'), /per-source results/);
});

test('user verifier requires exactly one Admin, Editor, and Viewer account', () => {
  const users = Object.entries(UAT_USERNAMES).map(([role, username]) => ({ role, username }));
  assert.equal(assertUatUserSet(users), true);
  assert.throws(() => assertUatUserSet(users.slice(0, 2)), /exactly 3/);
  assert.throws(() => assertUatUserSet(users.map((user) => ({ ...user, role: 'VIEWER' }))), /role ADMIN is missing/);
});

test('fixture builders reject invalid row indices and missing VM topology targets', () => {
  assert.throws(() => uatEntityNames(0), /between 1 and 100/);
  assert.throws(() => buildUatVmCuration(1, {}), /Missing PROD application component/);
});
