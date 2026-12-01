import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const UAT_ENTITY_TARGET = 100;
export const UAT_ENVIRONMENTS = Object.freeze(['PROD', 'UAT', 'TEST']);
export const UAT_USERNAMES = Object.freeze({
  ADMIN: 'admin',
  EDITOR: 'soc_analyst',
  VIEWER: 'test_viewer',
});

export function uatEntityNames(index) {
  if (!Number.isInteger(index) || index < 1 || index > UAT_ENTITY_TARGET) {
    throw new RangeError('UAT fixture index must be between 1 and 100.');
  }
  const suffix = String(index).padStart(3, '0');
  return {
    suffix,
    app: `FIN-${UAT_ENVIRONMENTS[(index - 1) % UAT_ENVIRONMENTS.length]}-SERVICE-${suffix}`,
    asset: `FIN-PLATFORM-ASSET-${suffix}`,
    database: `FIN-ORDER-DB-${suffix}`,
    document: `FIN-RECOVERY-RUNBOOK-${suffix}`,
    environment: UAT_ENVIRONMENTS[(index - 1) % UAT_ENVIRONMENTS.length],
    vmMoid: `vm-${suffix}`,
    vmSystemName: `FIN-ORDER-SERVICE-${suffix}`,
  };
}

export function buildUatAsset(index) {
  const names = uatEntityNames(index);
  const type = ['SERVER', 'STORAGE', 'SWITCH', 'NETWORK', 'SP'][(index - 1) % 5];
  return {
    name: names.asset,
    assetId: `UAT-${names.suffix}`,
    type,
    location: index % 9 === 0 ? undefined : `Bangkok DC / Zone ${((index - 1) % 4) + 1}`,
    rack: `R${String(((index - 1) % 16) + 1).padStart(2, '0')}-U${((index - 1) % 32) + 1}`,
    brandModel: ['HPE ProLiant DL380 Gen11', 'Dell PowerEdge R760', 'NetApp AFF A250'][(index - 1) % 3],
    sn: index % 10 === 0 ? undefined : `UAT-SN-${names.suffix}`,
    osVersion: `Synthetic platform firmware ${8 + (index % 4)}.${index % 10}`,
    owner: index % 8 === 0 ? undefined : `Platform Operations ${((index - 1) % 5) + 1}`,
    responsibleParty: `infra-owner-${((index - 1) % 12) + 1}@uat.example.invalid`,
    department: ['Finance IT', 'Shared Services', 'Risk Technology', 'Operations'][
      (index - 1) % 4
    ],
    vendor: ['Example Systems', 'Synthetic Compute Co.', 'Test Storage Ltd.'][
      (index - 1) % 3
    ],
    dependencies: `Supports ${names.app} and ${names.database}`,
    ips: index % 4 === 0 ? [] : [{ address: `10.43.${Math.floor((index - 1) / 250)}.${(index % 240) + 10}`, type: 'Management' }],
    customMetadata: { fixture: 'vcenter-manual-pull-uat', environment: names.environment },
  };
}

export function buildUatApplication(index, assetId) {
  const names = uatEntityNames(index);
  const component = {
    name: `${names.vmSystemName} ${names.environment} Runtime`,
    description: `Synthetic ${names.environment} runtime component for ${names.app}.`,
    sortOrder: 0,
    assetIds: [assetId],
  };
  return {
    name: names.app,
    technicalOwner: index % 11 === 0 ? undefined : `Finance Platform Team ${((index - 1) % 6) + 1}`,
    businessUnit: index % 13 === 0 ? undefined : ['Corporate Finance', 'Treasury', 'Financial Controls'][
      (index - 1) % 3
    ],
    description: index % 17 === 0
      ? undefined
      : `Synthetic order-processing service ${names.suffix}, covering production, UAT, and test operations.`,
    environments: [{
      name: names.environment,
      noDatabase: false,
      components: [component],
    }],
  };
}

export function buildUatVmCuration(index, sourceComponents) {
  const names = uatEntityNames(index);
  const componentId = sourceComponents?.[names.environment];
  if (typeof componentId !== 'string' || !componentId) {
    throw new Error(`Missing ${names.environment} application component for UAT VM ${names.suffix}.`);
  }
  return {
    systemName: names.vmSystemName,
    environment: names.environment,
    owner: `Finance Platform Owner ${((index - 1) % 9) + 1}`,
    businessUnit: 'Corporate Finance',
    slaTier: index % 4 === 0 ? 'Silver' : 'Gold',
    serviceRole: ['Order processing', 'Ledger integration', 'Reconciliation', 'Reporting'][
      (index - 1) % 4
    ],
    criticality: index % 10 === 0 ? 'MISSION_CRITICAL' : 'BUSINESS_CRITICAL',
    description: `Synthetic vCenter managed VM for ${names.app}.`,
    notes: 'Synthetic test-only inventory. vCenter facts remain source-managed; owner and topology are operator-managed.',
    tags: 'UAT,finance,synthetic',
    componentLinks: [{ componentId, relationType: 'PRIMARY', responsibleParty: `platform-owner-${names.suffix}@uat.example.invalid` }],
  };
}

export function buildUatDatabase(index, vmId) {
  const names = uatEntityNames(index);
  return {
    name: names.database,
    engine: ['PostgreSQL', 'Microsoft SQL Server', 'Oracle Database', 'MySQL'][
      (index - 1) % 4
    ],
    version: `Synthetic ${12 + (index % 4)}.${index % 10}`,
    environment: names.environment,
    hostVmId: vmId,
    ipAddress: `10.44.${Math.floor((index - 1) / 250)}.${(index % 240) + 10}`,
    port: ['5432', '1433', '1521', '3306'][(index - 1) % 4],
    serviceName: `${names.database.toLowerCase().replaceAll('-', '_')}_svc`,
    owner: index % 9 === 0 ? undefined : `Finance Data Services ${((index - 1) % 5) + 1}`,
    backupPolicy: index % 10 === 0 ? undefined : 'Synthetic daily full / 15 minute log backup',
    replication: index % 3 === 0 ? 'Synchronous standby in secondary zone' : 'Daily verified replica',
    maintenanceWindow: 'Sunday 01:00-03:00 ICT',
    status: 'ACTIVE',
    note: `Synthetic database associated with ${names.app}.`,
    responsibleParty: `db-owner-${names.suffix}@uat.example.invalid`,
    logicalDatabases: [`${names.database}-PRIMARY`],
    accounts: [{
      username: `svc_finance_${names.suffix.toLowerCase()}`,
      role: 'Application runtime',
      password: `Uat-${randomUUID()}-Aa7!`,
      privileges: ['CONNECT', 'SELECT', 'INSERT', 'UPDATE'],
      scope: 'INSTANCE',
      note: 'Synthetic UAT credential; no external system accepts this account.',
    }],
  };
}

export function buildUatKnowledgeDocument(index, links) {
  const names = uatEntityNames(index);
  return {
    title: `${names.document}: recovery and validation`,
    content: [
      `# ${names.app} recovery runbook`,
      '',
      `This synthetic UAT procedure covers ${names.vmSystemName} and ${names.database}.`,
      '',
      '1. Confirm the approved change record and application owner.',
      '2. Check VM power, host, cluster, and latest vCenter pull outcome in the inventory.',
      '3. Confirm the database host and the most recent verified backup before recovery.',
      '4. Restore into the matching environment and validate application health checks.',
      '5. Record the operator, timestamp, result, and any follow-up work in the change record.',
      '',
      'All names, addresses, identities, and procedures in this document are synthetic UAT data.',
    ].join('\n'),
    categoryId: links.categoryId,
    applicationIds: [links.applicationId],
    assetIds: [links.assetId],
    vmIds: [links.vmId],
    databaseIds: [links.databaseId],
  };
}

export function assertUatEntityCounts(counts) {
  for (const name of ['assets', 'applications', 'vmInventory', 'databases', 'knowledgeDocuments']) {
    if (counts[name] !== UAT_ENTITY_TARGET) {
      throw new Error(`UAT ${name} count must be exactly ${UAT_ENTITY_TARGET}; found ${counts[name]}.`);
    }
  }
  if (counts.discoveries !== UAT_ENTITY_TARGET) {
    throw new Error(`UAT source discovery count must be exactly ${UAT_ENTITY_TARGET}; found ${counts.discoveries}.`);
  }
  if (counts.pendingDiscoveries !== 0) {
    throw new Error(`UAT must have zero unpromoted Discovery rows after seeding; found ${counts.pendingDiscoveries}.`);
  }
  if (counts.sources !== 1) {
    throw new Error(`UAT vCenter source count must be exactly one; found ${counts.sources}.`);
  }
  return true;
}

export function assertUatBatchSourceResult(response, sourceId) {
  if (!Array.isArray(response.sourceResults) || response.sourceResults.length !== 1) {
    throw new Error('UAT batch sync is missing its additive per-source results.');
  }
  if (!response?.success || response.successCount !== 1 || response.failedCount !== 0 || response.staleCount !== 0) {
    throw new Error('UAT batch sync did not report one successful vCenter source.');
  }
  const [sourceResult] = response.sourceResults;
  if (sourceResult.sourceId !== sourceId || !sourceResult.success || sourceResult.outcomes?.unchanged !== UAT_ENTITY_TARGET) {
    throw new Error('UAT batch sync did not report 100 unchanged VMs for the expected source.');
  }
  return sourceResult;
}

export function assertUatUserSet(users) {
  if (!Array.isArray(users) || users.length !== 3) {
    throw new Error(`UAT must have exactly 3 fixture users; found ${Array.isArray(users) ? users.length : 'an invalid response'}.`);
  }
  for (const [role, username] of Object.entries(UAT_USERNAMES)) {
    if (!users.some((user) => user.username === username && user.role === role)) {
      throw new Error(`UAT fixture user ${username} with role ${role} is missing.`);
    }
  }
  return true;
}

class UatApi {
  constructor(baseUrl) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.cookie = '';
  }

  async request(method, route, body, { allowFailure = false, headers: additionalHeaders = {} } = {}) {
    const headers = { accept: 'application/json' };
    Object.assign(headers, additionalHeaders);
    if (this.cookie) headers.cookie = this.cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(`${this.baseUrl}${route}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(60_000),
    });
    const setCookies = response.headers.getSetCookie?.() ?? [];
    const authCookie = setCookies.find((value) => value.startsWith('access_token='));
    if (authCookie) this.cookie = authCookie.split(';', 1)[0];
    const text = await response.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = null; }
    }
    if (!response.ok && !allowFailure) {
      throw new Error(`UAT API request failed: ${method} ${route} returned HTTP ${response.status}.`);
    }
    return { status: response.status, data };
  }

  async call(method, route, body) {
    return (await this.request(method, route, body)).data;
  }
}

function requiredEnvironment(name) {
  const value = process.env[name];
  if (!value?.trim()) throw new Error(`Required UAT environment variable ${name} is missing.`);
  return value;
}

function pageTotal(value, label) {
  if (!Number.isInteger(value?.total) || !Array.isArray(value?.data)) {
    throw new Error(`UAT ${label} endpoint did not return its expected paginated response.`);
  }
  return value.total;
}

async function loginAdmin(api, password, bootstrapSecret) {
  const bootstrap = await api.request('POST', '/api/auth/bootstrap', {
    username: UAT_USERNAMES.ADMIN,
    displayName: 'UAT Platform Administrator',
    password,
  }, { allowFailure: true, headers: { 'x-bootstrap-key': bootstrapSecret } });
  if (bootstrap.status === 201) {
    const changed = await api.request('PATCH', '/api/auth/change-password', {
      currentPassword: password,
      newPassword: password,
    });
    if (!changed.data?.success) throw new Error('UAT bootstrap administrator password initialization failed.');
    return;
  }
  if (bootstrap.status !== 409) {
    if (bootstrap.status === 401) throw new Error('UAT bootstrap rejected BOOTSTRAP_SECRET.');
    throw new Error(`UAT administrator bootstrap returned unexpected HTTP ${bootstrap.status}.`);
  }
  const login = await api.request('POST', '/api/auth/login', {
    username: UAT_USERNAMES.ADMIN,
    password,
  });
  if (login.data?.user?.mustChangePassword) {
    const changed = await api.request('PATCH', '/api/auth/change-password', {
      currentPassword: password,
      newPassword: password,
    });
    if (!changed.data?.success) throw new Error('UAT administrator password initialization failed.');
  }
}

async function ensureUatUsers(api, passwords) {
  const initialPage = await api.call('GET', '/api/users?page=1&limit=100');
  const users = initialPage.data;
  const expected = [
    { username: UAT_USERNAMES.ADMIN, displayName: 'UAT Platform Administrator', role: 'ADMIN' },
    { username: UAT_USERNAMES.EDITOR, displayName: 'UAT Service Operations Analyst', role: 'EDITOR' },
    { username: UAT_USERNAMES.VIEWER, displayName: 'UAT Read Only Reviewer', role: 'VIEWER' },
  ];
  for (const user of expected) {
    const existing = users.find((entry) => entry.username === user.username);
    if (existing && existing.role !== user.role) {
      throw new Error(`UAT account ${user.username} has the wrong role; reset the UAT project to rebuild accounts safely.`);
    }
    if (!existing && user.username !== UAT_USERNAMES.ADMIN) {
      await api.call('POST', '/api/users', { ...user, password: passwords[user.role] });
    }
  }
  const finalPage = await api.call('GET', '/api/users?page=1&limit=100');
  if (finalPage.total !== finalPage.data.length) {
    throw new Error('The UAT user listing page does not contain its full count.');
  }
  assertUatUserSet(finalPage.data);
}

async function getFixtureCounts(api, sourceId) {
  const [assets, applications, vmInventory, databases, knowledgeDocuments, sources, discoveries, pendingDiscoveries] = await Promise.all([
    api.call('GET', '/api/assets?page=1&limit=200'),
    api.call('GET', '/api/applications?page=1&limit=100'),
    api.call('GET', '/api/vm/inventory?page=1&limit=200&sourceId=' + encodeURIComponent(sourceId ?? 'uat-fixture-source')),
    api.call('GET', '/api/databases?page=1&limit=200'),
    api.call('GET', '/api/knowledge-base/documents?page=1&limit=100'),
    api.call('GET', '/api/vm/sources'),
    sourceId
      ? api.call('GET', `/api/vm/discoveries?page=1&limit=200&view=archived&sourceId=${encodeURIComponent(sourceId)}`)
      : Promise.resolve({ total: 0, data: [] }),
    sourceId
      ? api.call('GET', `/api/vm/discoveries?page=1&limit=200&sourceId=${encodeURIComponent(sourceId)}`)
      : Promise.resolve({ total: 0, data: [] }),
  ]);
  return {
    assets: pageTotal(assets, 'assets'),
    applications: pageTotal(applications, 'applications'),
    vmInventory: pageTotal(vmInventory, 'VM inventory'),
    databases: pageTotal(databases, 'databases'),
    knowledgeDocuments: pageTotal(knowledgeDocuments, 'knowledge documents'),
    sources: sources.length,
    discoveries: pageTotal(discoveries, 'archived discoveries'),
    pendingDiscoveries: pageTotal(pendingDiscoveries, 'unpromoted discoveries'),
  };
}

function expectCount(actual, expected, message) {
  if (actual !== expected) throw new Error(`${message}: expected ${expected}, found ${actual}.`);
}

function assertTopology(applications, documents, databases) {
  const databaseIds = new Set(databases.data.map((database) => database.id));
  for (const application of applications.data) {
    const index = Number(/(\d{3})$/.exec(application.name)?.[1]);
    const names = uatEntityNames(index);
    const environment = application.environments?.find((entry) => entry.name === names.environment);
    const component = environment?.components?.[0];
    if (!component) throw new Error(`${application.name} is missing its ${names.environment} runtime component.`);
    expectCount(environment.components.length, 1, `${application.name} component count`);
    expectCount(component.virtualMachines?.length, 1, `${application.name}/${environment.name} VM links`);
    expectCount(component.assets?.length, 1, `${application.name}/${environment.name} asset links`);
    expectCount(component.logicalDatabases?.length, 1, `${application.name}/${environment.name} logical database links`);
    const vm = component.virtualMachines[0];
    const asset = component.assets[0];
    const logical = component.logicalDatabases[0];
    expectCount(vm.environment, environment.name, `${application.name} linked VM environment`);
    expectCount(logical.databaseInventory.environment, environment.name, `${application.name} linked database environment`);
    if (!databaseIds.has(logical.databaseInventory.id)) {
      throw new Error(`${application.name} has a logical database outside the UAT database fixture.`);
    }
    expectCount(asset.name, names.asset, `${application.name} asset relationship`);
    expectCount(vm.systemName, names.vmSystemName, `${application.name} VM relationship`);
    expectCount(logical.databaseInventory.name, names.database, `${application.name} database relationship`);
  }
  expectCount(applications.data.length, UAT_ENTITY_TARGET, 'UAT application topology count');
  for (const document of documents.data) {
    for (const key of ['applicationLinks', 'assetLinks', 'vmLinks', 'databaseLinks']) {
      expectCount(document[key]?.length, 1, `${document.title} ${key}`);
    }
  }
}

export async function verifyUatFixture(api) {
  const sourceList = await api.call('GET', '/api/vm/sources');
  const source = sourceList.find((entry) => entry.name === 'UAT Synthetic vCenter');
  if (!source) throw new Error('The UAT synthetic vCenter source is missing.');
  if (source.endpoint !== 'https://vcenter-uat.test:8443') {
    throw new Error('UAT vCenter source points outside the dedicated mock service.');
  }
  const counts = await getFixtureCounts(api, source.id);
  assertUatEntityCounts(counts);
  const [applications, documents, databases] = await Promise.all([
    api.call('GET', '/api/applications?page=1&limit=100'),
    api.call('GET', '/api/knowledge-base/documents?page=1&limit=100'),
    api.call('GET', '/api/databases?page=1&limit=200'),
  ]);
  assertTopology(applications, documents, databases);
  const [assetQuality, applicationQuality, databaseQuality] = await Promise.all([
    api.call('GET', '/api/assets/data-quality/summary'),
    api.call('GET', '/api/applications/data-quality/summary'),
    api.call('GET', '/api/databases/data-quality/summary'),
  ]);
  if (!(assetQuality.issueCount > 0 || applicationQuality.issueCount > 0 || databaseQuality.issueCount > 0)) {
    throw new Error('UAT fixture is missing its intentional data-quality gaps.');
  }
  return { counts, qualityIssueCounts: {
    assets: assetQuality.issueCount,
    applications: applicationQuality.issueCount,
    databases: databaseQuality.issueCount,
  } };
}

async function seedUatFixture(api) {
  const emptyCounts = await getFixtureCounts(api, null);
  const hasAnyData = Object.values(emptyCounts).some((count) => count > 0);
  if (hasAnyData) {
    const sources = await api.call('GET', '/api/vm/sources');
    const source = sources.find((entry) => entry.name === 'UAT Synthetic vCenter');
    if (source) {
      const completeCounts = await getFixtureCounts(api, source.id);
      try {
        assertUatEntityCounts(completeCounts);
        return { alreadySeeded: true, report: await verifyUatFixture(api) };
      } catch {
        // A partial fixture must never be silently duplicated. Reset the exact
        // UAT project, then start again from its blank dedicated volumes.
      }
    }
    throw new Error('A partial UAT fixture already exists. Reset only the sysops-vcenter-uat project, then run Start again.');
  }

  const categoryPage = await api.call('GET', '/api/knowledge-base/categories');
  let category = categoryPage.find((entry) => entry.name === 'UAT Recovery Procedures');
  if (!category) category = await api.call('POST', '/api/knowledge-base/categories', { name: 'UAT Recovery Procedures', icon: 'shield' });

  const assets = new Map();
  const applications = new Map();
  const components = new Map();
  const databases = new Map();
  const inventory = new Map();
  for (let index = 1; index <= UAT_ENTITY_TARGET; index += 1) {
    const asset = await api.call('POST', '/api/assets', buildUatAsset(index));
    assets.set(index, asset);
  }
  for (let index = 1; index <= UAT_ENTITY_TARGET; index += 1) {
    const application = await api.call('POST', '/api/applications', buildUatApplication(index, assets.get(index).id));
    applications.set(index, application);
    const byEnvironment = Object.fromEntries((application.environments ?? []).map((environment) => [
      environment.name,
      environment.components?.[0]?.id,
    ]));
    components.set(index, byEnvironment);
  }

  const endpoint = requiredEnvironment('UAT_VCENTER_ENDPOINT');
  const username = requiredEnvironment('UAT_VCENTER_USERNAME');
  const password = requiredEnvironment('UAT_VCENTER_PASSWORD');
  if (endpoint !== 'https://vcenter-uat.test:8443') throw new Error('Refusing to create a UAT source outside the dedicated HTTPS mock endpoint.');
  const source = await api.call('POST', '/api/vm/sources', {
    name: 'UAT Synthetic vCenter',
    endpoint,
    username,
    password,
    syncInterval: '15 min',
    notes: 'Synthetic HTTPS vCenter fixture. Manual pulls only; no background sync is configured.',
  });
  const sync = await api.call('POST', `/api/vm/sources/${encodeURIComponent(source.id)}/sync`);
  if (!sync.success || sync.discoveredCount !== UAT_ENTITY_TARGET || sync.outcomes?.new !== UAT_ENTITY_TARGET) {
    throw new Error(`UAT baseline pull did not create exactly ${UAT_ENTITY_TARGET} new Discovery rows.`);
  }
  const discoveryPage = await api.call('GET', `/api/vm/discoveries?page=1&limit=200&sourceId=${encodeURIComponent(source.id)}`);
  if (discoveryPage.total !== UAT_ENTITY_TARGET) throw new Error(`UAT vCenter API pull returned ${discoveryPage.total} discovery rows instead of 100.`);
  const discoveryByMoid = new Map(discoveryPage.data.map((entry) => [entry.moid, entry]));

  for (let index = 1; index <= UAT_ENTITY_TARGET; index += 1) {
    const names = uatEntityNames(index);
    const discovery = discoveryByMoid.get(names.vmMoid);
    if (!discovery) throw new Error(`The baseline API pull did not return synthetic MoID ${names.vmMoid}.`);
    const promoted = await api.call('POST', `/api/vm/discoveries/${encodeURIComponent(discovery.id)}/promote`, buildUatVmCuration(index, components.get(index)));
    inventory.set(index, promoted);
  }

  for (let index = 1; index <= UAT_ENTITY_TARGET; index += 1) {
    const database = await api.call('POST', '/api/databases', buildUatDatabase(index, inventory.get(index).id));
    databases.set(index, database);
  }

  for (let index = 1; index <= UAT_ENTITY_TARGET; index += 1) {
    const names = uatEntityNames(index);
    const application = applications.get(index);
    const environment = application.environments.find((entry) => entry.name === names.environment);
    const component = environment?.components?.[0];
    const logicalDatabase = databases.get(index).logicalDatabases?.[0];
    if (!component?.id || !logicalDatabase?.id) throw new Error(`Could not resolve topology for UAT record ${names.suffix}.`);
    await api.call('PATCH', `/api/applications/${encodeURIComponent(application.id)}/environments/${encodeURIComponent(environment.id)}/components/${encodeURIComponent(component.id)}`, {
      name: component.name,
      description: component.description,
      sortOrder: component.sortOrder,
      vmIds: [inventory.get(index).id],
      logicalDatabaseIds: [logicalDatabase.id],
    });
  }

  for (let index = 1; index <= UAT_ENTITY_TARGET; index += 1) {
    const names = uatEntityNames(index);
    await api.call('POST', '/api/knowledge-base/documents', buildUatKnowledgeDocument(index, {
      categoryId: category.id,
      applicationId: applications.get(index).id,
      assetId: assets.get(index).id,
      vmId: inventory.get(index).id,
      databaseId: databases.get(index).id,
    }));
  }

  assertUatBatchSourceResult(
    await api.call('POST', '/api/vm/sources/sync-all'),
    source.id,
  );

  const report = await verifyUatFixture(api);
  return { alreadySeeded: false, report };
}

async function main() {
  const action = process.argv[2];
  if (!['setup', 'verify'].includes(action)) throw new Error('Usage: node prisma/vcenter-manual-pull-uat.mjs <setup|verify>');
  const baseUrl = process.env.UAT_API_BASE_URL ?? 'http://127.0.0.1:3001';
  const api = new UatApi(baseUrl);
  const adminPassword = requiredEnvironment('DEFAULT_ADMIN_PASSWORD');
  await loginAdmin(api, adminPassword, requiredEnvironment('BOOTSTRAP_SECRET'));
  const userPasswords = {
    ADMIN: adminPassword,
    EDITOR: requiredEnvironment('DEFAULT_EDITOR_PASSWORD'),
    VIEWER: requiredEnvironment('DEFAULT_VIEWER_PASSWORD'),
  };
  await ensureUatUsers(api, userPasswords);
  const result = action === 'setup'
    ? await seedUatFixture(api)
    : { alreadySeeded: true, report: await verifyUatFixture(api) };
  process.stdout.write(`${JSON.stringify({ status: 'verified', alreadySeeded: result.alreadySeeded, ...result.report }, null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : 'UAT fixture failed.'}\n`);
    process.exitCode = 1;
  });
}
