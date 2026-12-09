import {
  AssetStatus,
  AssetType,
  Role,
  VmDiscoveryState,
} from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { resetAndSeedDemoDatabase } from './demo-seed';

type CapturedRow = Record<string, unknown>;
type CapturedStore = Record<string, CapturedRow[]>;

function createMockPrisma() {
  const store: CapturedStore = {};
  const record = (model: string, rows: CapturedRow[]) => {
    if (!store[model]) store[model] = [];
    store[model].push(...rows);
  };

  const makeModel = (model: string) => ({
    deleteMany: jest.fn().mockImplementation(() => {
      store[model] = [];
      return Promise.resolve({ count: 0 });
    }),
    create: jest.fn().mockImplementation(({ data }: { data: CapturedRow }) => {
      record(model, [data]);
      return Promise.resolve(data);
    }),
    createMany: jest.fn().mockImplementation(({ data }: { data: CapturedRow[] }) => {
      record(model, data);
      return Promise.resolve({ count: data.length });
    }),
  });

  const prisma = {
    tokenBlocklist: makeModel('tokenBlocklist'),
    auditLog: makeModel('auditLog'),
    knowledgeDocumentApplication: makeModel('knowledgeDocumentApplication'),
    knowledgeDocumentAsset: makeModel('knowledgeDocumentAsset'),
    knowledgeDocumentVm: makeModel('knowledgeDocumentVm'),
    knowledgeDocumentDatabase: makeModel('knowledgeDocumentDatabase'),
    knowledgeDocument: makeModel('knowledgeDocument'),
    knowledgeCategory: makeModel('knowledgeCategory'),
    assetAttachment: makeModel('assetAttachment'),
    assetNote: makeModel('assetNote'),
    iPAllocationCredential: makeModel('iPAllocationCredential'),
    credential: makeModel('credential'),
    patchInfo: makeModel('patchInfo'),
    databaseAccount: makeModel('databaseAccount'),
    logicalDatabase: makeModel('logicalDatabase'),
    databaseInventory: makeModel('databaseInventory'),
    vmGuestAccount: makeModel('vmGuestAccount'),
    vmDiscovery: makeModel('vmDiscovery'),
    vmInventory: makeModel('vmInventory'),
    vmVCenterSource: makeModel('vmVCenterSource'),
    applicationCredential: makeModel('applicationCredential'),
    applicationAccess: makeModel('applicationAccess'),
    applicationComponentAsset: makeModel('applicationComponentAsset'),
    applicationComponentVm: makeModel('applicationComponentVm'),
    applicationComponent: makeModel('applicationComponent'),
    applicationEnvironment: makeModel('applicationEnvironment'),
    application: makeModel('application'),
    iPAllocation: makeModel('iPAllocation'),
    asset: makeModel('asset'),
    user: makeModel('user'),
  };

  return {
    prisma: prisma as unknown as PrismaService,
    store,
  };
}

describe('resetAndSeedDemoDatabase', () => {
  it('seeds a complete, invariant-compliant enterprise dataset', async () => {
    const { prisma, store } = createMockPrisma();
    const encrypt = (plain: string) => `enc:${plain}`;

    const counts = await resetAndSeedDemoDatabase(prisma, encrypt);

    // 1. Protected 1-click demo accounts
    const users = store.user ?? [];
    expect(users).toHaveLength(counts.users);
    const admin = users.find((u) => u.username === 'admin');
    const editor = users.find((u) => u.username === 'soc_analyst');
    const viewer = users.find((u) => u.username === 'test_viewer');
    expect(admin).toMatchObject({ role: Role.ADMIN, mustChangePassword: false });
    expect(editor).toMatchObject({ role: Role.EDITOR, mustChangePassword: false });
    expect(viewer).toMatchObject({ role: Role.VIEWER, mustChangePassword: false });

    // 2. All AssetTypes & AssetStatuses represented, valid parentId references
    const assets = store.asset ?? [];
    expect(assets).toHaveLength(counts.assets);
    const assetIdSet = new Set(assets.map((a) => String(a.id)));
    for (const assetType of Object.values(AssetType)) {
      expect(assets.some((a) => a.type === assetType)).toBe(true);
    }
    for (const assetStatus of Object.values(AssetStatus)) {
      expect(assets.some((a) => a.status === assetStatus)).toBe(true);
    }
    const childAssets = assets.filter((a) => typeof a.parentId === 'string');
    expect(childAssets.length).toBeGreaterThan(0);
    for (const child of childAssets) {
      expect(assetIdSet.has(String(child.parentId))).toBe(true);
    }

    // 3. ApplicationComponentAsset / ApplicationComponentVm relationType & single-PRIMARY invariants
    const assetLinks = store.applicationComponentAsset ?? [];
    const vmLinks = store.applicationComponentVm ?? [];
    const primaryAssetCounts = new Map<string, number>();
    for (const link of assetLinks) {
      const relationType = String(link.relationType);
      const assetId = String(link.assetId);
      expect(['PRIMARY', 'SHARED']).toContain(relationType);
      if (relationType === 'PRIMARY') {
        primaryAssetCounts.set(assetId, (primaryAssetCounts.get(assetId) ?? 0) + 1);
      }
    }
    for (const count of primaryAssetCounts.values()) {
      expect(count).toBeLessThanOrEqual(1);
    }

    const primaryVmCounts = new Map<string, number>();
    for (const link of vmLinks) {
      const relationType = String(link.relationType);
      const vmId = String(link.vmId);
      expect(['PRIMARY', 'SHARED']).toContain(relationType);
      if (relationType === 'PRIMARY') {
        primaryVmCounts.set(vmId, (primaryVmCounts.get(vmId) ?? 0) + 1);
      }
    }
    for (const count of primaryVmCounts.values()) {
      expect(count).toBeLessThanOrEqual(1);
    }

    // 4. READY_TO_PROMOTE VM discoveries have 100% completeness and linked guest accounts
    const discoveries = store.vmDiscovery ?? [];
    const guestAccounts = store.vmGuestAccount ?? [];
    expect(discoveries).toHaveLength(counts.vmDiscoveries);
    const readyDiscoveries = discoveries.filter(
      (d) => d.state === VmDiscoveryState.READY_TO_PROMOTE,
    );
    expect(readyDiscoveries.length).toBeGreaterThanOrEqual(3);
    for (const disc of readyDiscoveries) {
      expect(disc.completeness).toBe(100);
      expect(disc.missingFields).toEqual([]);
      expect(disc.guestAccountsCount).toBeGreaterThanOrEqual(1);
      expect(guestAccounts.some((g) => g.discoveryId === disc.id)).toBe(true);
    }

    // 5. VmInventory disks sum to storageGb
    const vms = store.vmInventory ?? [];
    expect(vms).toHaveLength(counts.vms);
    for (const vm of vms) {
      if (Array.isArray(vm.disks) && vm.disks.length > 0) {
        const disks = vm.disks as Array<{ sizeGb: number }>;
        const sumGb = disks.reduce((acc, d) => acc + d.sizeGb, 0);
        expect(sumGb).toBe(vm.storageGb);
      }
    }

    // 6. KnowledgeCategory uses UI-supported icons
    const categories = store.knowledgeCategory ?? [];
    const supportedIcons = new Set([
      'cloud',
      'shield',
      'book',
      'wrench',
      'verified',
      'newspaper',
    ]);
    for (const cat of categories) {
      expect(supportedIcons.has(String(cat.icon))).toBe(true);
    }

    // 7. Audit logs include multiple actors, today's events, delete events, and valid JSON details
    const auditLogs = store.auditLog ?? [];
    expect(auditLogs).toHaveLength(counts.auditLogs);
    const uniqueActors = new Set(auditLogs.map((l) => String(l.userId)));
    expect(uniqueActors.size).toBeGreaterThanOrEqual(4);
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    expect(
      auditLogs.some(
        (l) => new Date(l.timestamp as string | number | Date).getTime() >= startOfToday.getTime(),
      ),
    ).toBe(true);
    expect(
      auditLogs.some((l) => String(l.action).includes('DELETE')),
    ).toBe(true);
    for (const log of auditLogs) {
      expect(() => JSON.parse(String(log.details)) as unknown).not.toThrow();
    }

    // 8. Remaining counts match inserted records
    expect(store.databaseInventory ?? []).toHaveLength(counts.databases);
    expect(store.application ?? []).toHaveLength(counts.applications);
    expect(store.knowledgeDocument ?? []).toHaveLength(counts.docs);
    expect(store.vmVCenterSource ?? []).toHaveLength(counts.vcenterSources);
    expect(store.logicalDatabase ?? []).toHaveLength(counts.logicalDatabases);
    expect(store.credential ?? []).toHaveLength(counts.credentials);
  });
});
