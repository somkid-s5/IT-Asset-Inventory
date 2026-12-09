import * as fs from 'node:fs';
import {
  ApplicationStatus,
  AssetStatus,
  AssetType,
  Role,
  VmDiscoveryState,
  VmLifecycleState,
} from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { resetAndSeedDemoDatabase } from './demo-seed';
import {
  getDemoStaticFileMeta,
  resolveDemoStaticFile,
} from './demo-static-assets';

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
  it('seeds a complete, invariant-compliant enterprise dataset with attachments and illustrated docs', async () => {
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

    // 3. Asset attachments: >= 40 records, both photos (with [Album]) and PDF/TXT docs, matching bundled files
    const attachments = store.assetAttachment ?? [];
    expect(attachments).toHaveLength(counts.attachments);
    expect(attachments.length).toBeGreaterThanOrEqual(40);
    expect(
      attachments.some(
        (att) =>
          String(att.mimeType).startsWith('image/') &&
          /^\[[^\]]+\]\s+/.test(String(att.filename)),
      ),
    ).toBe(true);
    expect(
      attachments.some((att) => att.mimeType === 'application/pdf'),
    ).toBe(true);
    expect(
      attachments.some((att) => att.mimeType === 'text/plain'),
    ).toBe(true);

    for (const att of attachments) {
      const storedPath = String(att.storedPath);
      expect(storedPath.startsWith('uploads/assets/')).toBe(true);
      const bundledName = storedPath.slice('uploads/assets/'.length);
      const meta = getDemoStaticFileMeta('assets', bundledName);
      expect(att.sizeBytes).toBe(meta.sizeBytes);
      expect(att.sizeBytes).toBeGreaterThan(0);
      expect(att.contentSha256).toBe(meta.contentSha256);
    }

    // 4. ApplicationComponentAsset / ApplicationComponentVm relationType & single-PRIMARY invariants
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

    // 5. READY_TO_PROMOTE VM discoveries have 100% completeness and linked guest accounts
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

    // 6. VmInventory disks sum to storageGb
    const vms = store.vmInventory ?? [];
    expect(vms).toHaveLength(counts.vms);
    for (const vm of vms) {
      if (Array.isArray(vm.disks) && vm.disks.length > 0) {
        const disks = vm.disks as Array<{ sizeGb: number }>;
        const sumGb = disks.reduce((acc, d) => acc + d.sizeGb, 0);
        expect(sumGb).toBe(vm.storageGb);
      }
    }

    // 7. KnowledgeCategory uses all 6 UI-supported icons & all 14 docs embed real bundled KB images
    const categories = store.knowledgeCategory ?? [];
    const supportedIcons = ['cloud', 'shield', 'book', 'wrench', 'verified', 'newspaper'];
    expect(categories).toHaveLength(6);
    for (const icon of supportedIcons) {
      expect(categories.some((c) => c.icon === icon)).toBe(true);
    }

    const docs = store.knowledgeDocument ?? [];
    expect(docs).toHaveLength(14);
    expect(docs).toHaveLength(counts.docs);
    const imagePattern = /!\[[^\]]*\]\(\/api\/knowledge-base\/images\/([^)]+)\)/g;
    for (const doc of docs) {
      const content = String(doc.content);
      const matches = [...content.matchAll(imagePattern)];
      expect(matches.length).toBeGreaterThanOrEqual(1);
      for (const match of matches) {
        const meta = getDemoStaticFileMeta('kb', match[1]);
        expect(meta.sizeBytes).toBeGreaterThan(0);
      }
    }

    // 8. Every active non-archived Asset, VM, Database, and Application has >= 1 canonical document link
    const docAssetIds = new Set(
      (store.knowledgeDocumentAsset ?? []).map((l) => String(l.assetId)),
    );
    for (const asset of assets.filter((a) => a.status !== AssetStatus.ARCHIVED)) {
      expect(docAssetIds.has(String(asset.id))).toBe(true);
    }

    const docVmIds = new Set(
      (store.knowledgeDocumentVm ?? []).map((l) => String(l.vmId)),
    );
    for (const vm of vms.filter((v) => v.lifecycleState !== VmLifecycleState.ARCHIVED)) {
      expect(docVmIds.has(String(vm.id))).toBe(true);
    }

    const docDbIds = new Set(
      (store.knowledgeDocumentDatabase ?? []).map((l) => String(l.databaseId)),
    );
    for (const db of store.databaseInventory ?? []) {
      expect(docDbIds.has(String(db.id))).toBe(true);
    }

    const docAppIds = new Set(
      (store.knowledgeDocumentApplication ?? []).map((l) => String(l.applicationId)),
    );
    for (const app of (store.application ?? []).filter(
      (a) => a.status !== ApplicationStatus.ARCHIVED,
    )) {
      expect(docAppIds.has(String(app.id))).toBe(true);
    }

    // 9. Audit logs include multiple actors, today's events, delete events, and valid JSON details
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

    // 10. Remaining counts match inserted records
    expect(store.databaseInventory ?? []).toHaveLength(counts.databases);
    expect(store.application ?? []).toHaveLength(counts.applications);
    expect(store.vmVCenterSource ?? []).toHaveLength(counts.vcenterSources);
    expect(store.logicalDatabase ?? []).toHaveLength(counts.logicalDatabases);
    expect(store.credential ?? []).toHaveLength(counts.credentials);
  });
});

describe('resolveDemoStaticFile', () => {
  const originalDemoMode = process.env.DEMO_MODE;

  afterEach(() => {
    if (originalDemoMode === undefined) {
      delete process.env.DEMO_MODE;
    } else {
      process.env.DEMO_MODE = originalDemoMode;
    }
  });

  it('returns null when DEMO_MODE is not enabled', () => {
    process.env.DEMO_MODE = 'false';
    expect(resolveDemoStaticFile('kb', 'diagram-dc-topology.jpg')).toBeNull();
    expect(resolveDemoStaticFile('assets', 'rack-esxi-front.jpg')).toBeNull();
  });

  it('resolves valid bundled files when DEMO_MODE=true and blocks path traversal', () => {
    process.env.DEMO_MODE = 'true';
    const kbFile = resolveDemoStaticFile('kb', 'diagram-dc-topology.jpg');
    expect(kbFile).not.toBeNull();
    expect(fs.existsSync(kbFile!)).toBe(true);

    const pdfFile = resolveDemoStaticFile('assets', 'esxi-cluster-hardware-spec.pdf');
    expect(pdfFile).not.toBeNull();
    expect(fs.existsSync(pdfFile!)).toBe(true);

    expect(resolveDemoStaticFile('assets', '../package.json')).toBeNull();
    expect(resolveDemoStaticFile('kb', 'esxi-cluster-hardware-spec.pdf')).toBeNull();
  });
});
