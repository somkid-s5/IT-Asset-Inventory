import {
  VmCriticality,
  VmDiscoveryState,
  VmEnvironment,
  VmLifecycleState,
  VmPowerState,
  VmSourceStatus,
  type VmVCenterSource,
} from '../generated/prisma/client';
import { CredentialsService } from '../credentials/credentials.service';
import { PrismaService } from '../prisma/prisma.service';
import { VmService } from './vm.service';
import { installPrismaTransactionTestSupport } from '../../test/prisma-transaction-test-support';

type SyncInternals = {
  syncSourceData(sourceId: string): Promise<{
    success: boolean;
    outcomes: { returned: number };
  }>;
  fetchSourceInventory(source: VmVCenterSource): Promise<{
    records: Array<Record<string, unknown>>;
    version: string;
  }>;
};

type UpdateManyArgs = {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
};

type UpdateArgs = {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
};

const source: VmVCenterSource = {
  id: 'source-identity',
  name: 'vcenter-identity',
  endpoint: 'https://vcenter.identity.local',
  version: '8.0',
  username: null,
  encryptedPassword: null,
  syncInterval: 15,
  status: VmSourceStatus.HEALTHY,
  syncGeneration: 0,
  lastSyncError: null,
  lastSyncAt: new Date('2026-09-01T00:00:00Z'),
  notes: null,
  createdByUserId: null,
  createdAt: new Date('2026-09-01T00:00:00Z'),
  updatedAt: new Date('2026-09-01T00:00:00Z'),
};

function syncedRecord() {
  return {
    name: 'vm-stable',
    moid: 'vm-stable-moid',
    cluster: 'cluster-1',
    clusterResolution: 'RESOLVED',
    host: 'esxi-1.local',
    hostResolution: 'RESOLVED',
    computerName: 'VM-STABLE',
    guestOs: 'Ubuntu Linux 64-bit',
    primaryIp: '10.10.10.10',
    cpuCores: 4,
    memoryGb: 16,
    storageGb: 100,
    disks: [{ label: 'Hard disk 1', sizeGb: 100 }],
    networkLabel: 'PROD',
    powerState: VmPowerState.RUNNING,
    environment: VmEnvironment.PROD,
    criticality: VmCriticality.STANDARD,
  };
}

describe('VmService identity and lifecycle preservation', () => {
  it('uses sourceId + MoID as stable discovery identity on repeated sync', async () => {
    const upsertCalls: Array<{ where: unknown }> = [];
    const tx = {
      vmDiscovery: {
        findFirst: jest.fn().mockResolvedValue({
          systemName: 'VM-STABLE',
          environment: VmEnvironment.PROD,
          serviceRole: 'Application Server',
          description: 'Stable VM',
          guestAccountsCount: 1,
          guestAccounts: [{ id: 'account-1' }],
          state: VmDiscoveryState.READY_TO_PROMOTE,
        }),
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn((args: { where: unknown }) => {
          upsertCalls.push(args);
          return Promise.resolve({});
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      vmInventory: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      vmVCenterSource: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue(source),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const prisma = {
      $transaction: jest.fn(
        (callback: (transaction: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new VmService(prisma, {} as CredentialsService);
    const internals = service as unknown as SyncInternals;
    internals.fetchSourceInventory = jest
      .fn()
      .mockResolvedValue({ version: '8.0', records: [syncedRecord()] });

    await internals.syncSourceData(source.id);
    await internals.syncSourceData(source.id);

    expect(upsertCalls).toHaveLength(2);
    for (const call of upsertCalls) {
      expect(call.where).toEqual({
        sourceId_moid: { sourceId: source.id, moid: 'vm-stable-moid' },
      });
    }
  });

  it('marks a missing VM DELETED_IN_VCENTER without overwriting curated fields or relationships', async () => {
    const inventoryCalls: UpdateManyArgs[] = [];
    const tx = {
      vmDiscovery: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      vmInventory: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'inventory-1',
            moid: 'vm-stable-moid',
            lifecycleState: VmLifecycleState.ACTIVE,
            lifecycleStateBeforeMissing: null,
            lifecycleStateBeforeArchive: null,
            syncState: 'Synced',
          },
          {
            id: 'inventory-archived',
            moid: 'vm-archived-moid',
            lifecycleState: VmLifecycleState.ARCHIVED,
            lifecycleStateBeforeMissing: null,
            lifecycleStateBeforeArchive: VmLifecycleState.ACTIVE,
            syncState: 'Synced',
          },
        ]),
        update: jest.fn((args: UpdateManyArgs) => {
          inventoryCalls.push(args);
          return Promise.resolve({ count: 1 });
        }),
      },
      vmVCenterSource: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue(source),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const prisma = {
      $transaction: jest.fn(
        (callback: (transaction: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new VmService(prisma, {} as CredentialsService);
    const internals = service as unknown as SyncInternals;
    internals.fetchSourceInventory = jest
      .fn()
      .mockResolvedValue({ version: '8.0', records: [] });

    const result = await internals.syncSourceData(source.id);

    expect(inventoryCalls).toHaveLength(2);
    expect(result).toMatchObject({ outcomes: { missing: 2 } });
    const activeMissing = inventoryCalls.find(
      (call) => call.where.id === 'inventory-1',
    );
    const archivedMissing = inventoryCalls.find(
      (call) => call.where.id === 'inventory-archived',
    );
    expect(activeMissing?.data).toMatchObject({
      lifecycleState: VmLifecycleState.DELETED_IN_VCENTER,
      lifecycleStateBeforeMissing: VmLifecycleState.ACTIVE,
      syncOutcome: 'MISSING',
      syncState: 'Missing from source',
    });
    expect(archivedMissing?.data).toMatchObject({
      lifecycleStateBeforeMissing: VmLifecycleState.ACTIVE,
      syncOutcome: 'MISSING',
      syncState: 'Missing from source',
    });
    expect(archivedMissing?.data).not.toHaveProperty('lifecycleState');
    expect(activeMissing?.data).not.toHaveProperty('lastSyncAt');
    expect(archivedMissing?.data).not.toHaveProperty('lastSyncAt');
    for (const preservedField of [
      'systemName',
      'environment',
      'owner',
      'businessUnit',
      'criticality',
      'notes',
      'guestAccounts',
      'componentLinks',
      'documentLinks',
    ]) {
      expect(activeMissing?.data).not.toHaveProperty(preservedField);
      expect(archivedMissing?.data).not.toHaveProperty(preservedField);
    }
  });

  it('restores the lifecycle saved when a VM returns and clears the missing marker', async () => {
    const inventoryUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    const inventoryUpdate = jest.fn().mockResolvedValue({ count: 1 });
    const discoveryUpsert = jest.fn().mockResolvedValue({});
    const tx = {
      vmVCenterSource: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue(source),
      },
      vmDiscovery: {
        findFirst: jest.fn().mockResolvedValue({
          ...syncedRecord(),
          id: 'discovery-1',
          state: VmDiscoveryState.DRIFTED,
          syncOutcome: 'MISSING',
          guestAccountsCount: 0,
          guestAccounts: [],
          systemName: 'VM-STABLE',
          serviceRole: 'Application Server',
          description: 'Stable VM',
        }),
        upsert: discoveryUpsert,
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      vmInventory: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'inventory-1',
          lifecycleState: VmLifecycleState.DELETED_IN_VCENTER,
          lifecycleStateBeforeMissing: VmLifecycleState.DRAFT,
          lifecycleStateBeforeArchive: null,
          syncState: 'Missing from source',
        }),
        updateMany: inventoryUpdateMany,
        update: inventoryUpdate,
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const prisma = {
      $transaction: jest.fn(
        (callback: (transaction: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new VmService(prisma, {} as CredentialsService);
    const internals = service as unknown as SyncInternals;
    internals.fetchSourceInventory = jest
      .fn()
      .mockResolvedValue({ version: '8.0', records: [syncedRecord()] });

    const result = await internals.syncSourceData(source.id);

    expect(result).toMatchObject({ outcomes: { returned: 1 } });
    expect(inventoryUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'inventory-1' },
        data: expect.objectContaining({
          lifecycleState: VmLifecycleState.DRAFT,
          lifecycleStateBeforeMissing: null,
          syncOutcome: 'RETURNED',
          syncState: 'Synced',
        }) as Record<string, unknown>,
      }),
    );
    expect(discoveryUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          syncOutcome: 'RETURNED',
        }) as Record<string, unknown>,
      }),
    );
    expect(inventoryUpdateMany).not.toHaveBeenCalled();
  });

  it('restores legacy missing rows with no saved lifecycle to ACTIVE', async () => {
    const inventoryUpdate = jest.fn().mockResolvedValue({});
    const tx = {
      vmVCenterSource: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue(source),
      },
      vmDiscovery: {
        findFirst: jest.fn().mockResolvedValue({
          ...syncedRecord(),
          state: VmDiscoveryState.READY_TO_PROMOTE,
          syncOutcome: 'UNCHANGED',
          guestAccountsCount: 1,
          guestAccounts: [{ id: 'account-1' }],
          systemName: 'VM-STABLE',
          serviceRole: 'Application Server',
          description: 'Stable VM',
        }),
        upsert: jest.fn().mockResolvedValue({}),
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      vmInventory: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'inventory-legacy',
          lifecycleState: VmLifecycleState.DELETED_IN_VCENTER,
          lifecycleStateBeforeMissing: null,
          lifecycleStateBeforeArchive: null,
          syncState: 'Missing from source',
        }),
        findMany: jest.fn().mockResolvedValue([]),
        update: inventoryUpdate,
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prisma = {
      $transaction: jest.fn(
        (callback: (transaction: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new VmService(prisma, {} as CredentialsService);
    const internals = service as unknown as SyncInternals;
    internals.fetchSourceInventory = jest
      .fn()
      .mockResolvedValue({ version: '8.0', records: [syncedRecord()] });

    const result = await internals.syncSourceData(source.id);

    expect(result.outcomes.returned).toBe(1);
    expect(inventoryUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'inventory-legacy' },
        data: expect.objectContaining({
          lifecycleState: VmLifecycleState.ACTIVE,
          lifecycleStateBeforeMissing: null,
        }) as Record<string, unknown>,
      }),
    );
  });

  it('archives by lifecycle flag only and does not delete nested relationships', async () => {
    const updateCalls: UpdateArgs[] = [];
    const auditActions: string[] = [];
    const auditCreate = jest.fn((args: { data: { action: string } }) => {
      auditActions.push(args.data.action);
      return Promise.resolve({});
    });
    const prisma = {
      vmInventory: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'vm-1',
          lifecycleState: VmLifecycleState.ACTIVE,
        }),
        update: jest.fn((args: UpdateArgs) => {
          updateCalls.push(args);
          return Promise.resolve({ id: 'vm-1' });
        }),
      },
      auditLog: { create: auditCreate },
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new VmService(prisma, {} as CredentialsService);

    await service.archiveInventory('vm-1', 'admin-1');

    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0]?.data).toEqual({
      lifecycleState: VmLifecycleState.ARCHIVED,
      lifecycleStateBeforeArchive: VmLifecycleState.ACTIVE,
    });
    expect(updateCalls[0]?.data).not.toHaveProperty('guestAccounts');
    expect(updateCalls[0]?.data).not.toHaveProperty('componentLinks');
    expect(updateCalls[0]?.data).not.toHaveProperty('documentLinks');
    expect(auditActions).toEqual(['ARCHIVE_VM']);
  });

  it('records VM restore as a distinct lifecycle audit action', async () => {
    const inventory = {
      id: 'vm-restore',
      lifecycleState: VmLifecycleState.ARCHIVED,
      lifecycleStateBeforeArchive: VmLifecycleState.ACTIVE,
      syncState: 'Synced',
    };
    const auditActions: string[] = [];
    const auditCreate = jest.fn((args: { data: { action: string } }) => {
      auditActions.push(args.data.action);
      return Promise.resolve({});
    });
    const prisma = {
      vmInventory: {
        findUnique: jest.fn().mockResolvedValue(inventory),
        update: jest.fn(({ data }: UpdateArgs) => {
          Object.assign(inventory, data);
          return Promise.resolve(inventory);
        }),
      },
      auditLog: { create: auditCreate },
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new VmService(prisma, {} as CredentialsService);
    jest
      .spyOn(
        service as unknown as { mapInventory: (value: unknown) => unknown },
        'mapInventory',
      )
      .mockReturnValue({});

    await service.restoreInventory('vm-restore', 'admin-1');

    expect(auditActions).toEqual(['RESTORE_VM']);
  });
});
