import { ConflictException } from '@nestjs/common';
import {
  VmCriticality,
  VmDiscoveryState,
  VmEnvironment,
  VmPowerState,
  VmSourceStatus,
  type VmVCenterSource,
} from '../generated/prisma/client';
import { CredentialsService } from '../credentials/credentials.service';
import { PrismaService } from '../prisma/prisma.service';
import { VmService } from './vm.service';
import { installPrismaTransactionTestSupport } from '../../test/prisma-transaction-test-support';

type SyncResult = {
  success: boolean;
  discoveredCount: number;
  outcomes: {
    new: number;
    changed: number;
    unchanged: number;
    missing: number;
    returned: number;
    incompleteDetails: number;
  };
};

type SyncInternals = {
  syncSourceData(sourceId: string): Promise<SyncResult>;
  fetchSourceInventory(source: VmVCenterSource): Promise<{
    records: Array<Record<string, unknown>>;
    version: string;
  }>;
};

type VcenterResponseInternals = {
  authenticateVcenter: jest.Mock;
  getVcenterVersion: jest.Mock;
  requestVcenterResource: jest.Mock;
  fetchSourceInventory(source: VmVCenterSource): Promise<{
    records: Array<{
      cluster?: string;
      host?: string;
      cpuCores?: number;
      memoryGb?: number;
      confirmedFields?: string[];
      missingFields?: string[];
    }>;
    version: string;
  }>;
  syncSourceData(sourceId: string): Promise<SyncResult>;
};

type UpdateManyArgs = {
  data: Record<string, unknown>;
  where: Record<string, unknown>;
};

const source: VmVCenterSource = {
  id: 'source-1',
  name: 'vcenter-prod',
  endpoint: 'https://vcenter.example.local',
  version: '7.0',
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

describe('VmService vCenter source-of-truth contract', () => {
  it('cancels a duplicate-MoID snapshot before details or VM writes', async () => {
    const discoveryUpsert = jest.fn();
    const discoveryUpdateMany = jest.fn();
    const inventoryUpdate = jest.fn();
    const inventoryUpdateMany = jest.fn();
    const tx = {
      vmVCenterSource: {
        findUnique: jest.fn().mockResolvedValue(source),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      vmDiscovery: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        upsert: discoveryUpsert,
        updateMany: discoveryUpdateMany,
      },
      vmInventory: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        update: inventoryUpdate,
        updateMany: inventoryUpdateMany,
      },
    };
    const sourceUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      $transaction: jest.fn(
        (callback: (transaction: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
      vmVCenterSource: { updateMany: sourceUpdateMany },
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);

    const service = new VmService(prisma, {} as CredentialsService);
    const internals = service as unknown as VcenterResponseInternals & {
      fetchSourceInventory(source: VmVCenterSource): Promise<unknown>;
    };
    internals.authenticateVcenter = jest.fn().mockResolvedValue({
      apiFamily: 'api',
      baseUrl: new URL(source.endpoint),
      sessionId: 'synthetic-session',
    });
    internals.getVcenterVersion = jest.fn().mockResolvedValue('8.0');
    internals.requestVcenterResource = jest
      .fn()
      .mockImplementation((_session: unknown, paths: string[]) => {
        if (paths.includes('/api/vcenter/vm')) {
          return Promise.resolve([
            { vm: 'vm-duplicate', name: 'vm-first' },
            { vm: 'vm-duplicate', name: 'vm-second' },
          ]);
        }
        return Promise.resolve([]);
      });

    await expect(internals.syncSourceData(source.id)).rejects.toThrow(
      'duplicate MoID',
    );

    expect(internals.requestVcenterResource).toHaveBeenCalledTimes(3);
    expect(discoveryUpsert).not.toHaveBeenCalled();
    expect(discoveryUpdateMany).not.toHaveBeenCalled();
    expect(inventoryUpdate).not.toHaveBeenCalled();
    expect(inventoryUpdateMany).not.toHaveBeenCalled();
  });

  it('marks missing detail facts without converting them into confirmed defaults', async () => {
    const service = new VmService(
      {} as PrismaService,
      {} as CredentialsService,
    );
    const internals = service as unknown as VcenterResponseInternals;
    internals.authenticateVcenter = jest.fn().mockResolvedValue({
      apiFamily: 'api',
      baseUrl: new URL(source.endpoint),
      sessionId: 'synthetic-session',
    });
    internals.getVcenterVersion = jest.fn().mockResolvedValue('8.0');
    internals.requestVcenterResource = jest
      .fn()
      .mockImplementation((_session: unknown, paths: string[]) => {
        if (paths.includes('/rest/vcenter/host')) {
          return Promise.resolve([{ host: 'host-1', name: 'esxi-01' }]);
        }
        if (paths.includes('/rest/vcenter/cluster')) {
          return Promise.resolve([{ cluster: 'cluster-1', name: 'prod' }]);
        }
        if (paths.includes('/api/vcenter/vm')) {
          return Promise.resolve([
            {
              vm: 'vm-101',
              name: 'vm-101',
              power_state: 'POWERED_ON',
              cpu_count: 2,
              memory_size_mib: 8192,
            },
          ]);
        }
        return Promise.resolve(null);
      });

    const snapshot = await internals.fetchSourceInventory(source);
    const record = snapshot.records[0];

    expect(record).toMatchObject({
      cluster: 'prod',
      host: 'esxi-01',
      cpuCores: 2,
      memoryGb: 8,
    });
    expect(record?.confirmedFields).toEqual(
      expect.arrayContaining([
        'name',
        'cluster',
        'host',
        'cpuCores',
        'memoryGb',
        'powerState',
      ]),
    );
    expect(record?.confirmedFields).not.toEqual(
      expect.arrayContaining(['computerName', 'guestOs', 'primaryIp']),
    );
    expect(record?.missingFields).toEqual(
      expect.arrayContaining([
        'computerName',
        'guestOs',
        'primaryIp',
        'storageGb',
        'disks',
        'networkLabel',
      ]),
    );
  });

  it('rejects a second pull while one pull for the same source is in flight', async () => {
    const tx = {
      vmVCenterSource: {
        findUnique: jest.fn().mockResolvedValue(source),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      vmDiscovery: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      vmInventory: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: jest.fn(
        (callback: (transaction: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
      vmVCenterSource: {
        findUnique: jest.fn().mockResolvedValue(source),
      },
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);

    const service = new VmService(prisma, {} as CredentialsService);
    const internals = service as unknown as SyncInternals;
    let signalStarted = () => {};
    let releaseFetch: (snapshot: {
      version: string;
      records: Array<Record<string, unknown>>;
    }) => void = () => {};
    const started = new Promise<void>((resolve) => {
      signalStarted = resolve;
    });
    const heldFetch = new Promise<{
      version: string;
      records: Array<Record<string, unknown>>;
    }>((resolve) => {
      releaseFetch = resolve;
    });
    const record = {
      name: 'vm-101',
      moid: 'vm-101',
      cluster: 'cluster-a',
      clusterResolution: 'DIRECT_VM',
      host: 'esxi-01',
      hostResolution: 'DIRECT_VM',
      computerName: 'vm-101',
      guestOs: 'Ubuntu',
      primaryIp: '10.0.0.101',
      cpuCores: 2,
      memoryGb: 8,
      storageGb: 20,
      disks: [],
      networkLabel: 'prod',
      powerState: VmPowerState.RUNNING,
      environment: VmEnvironment.PROD,
      criticality: VmCriticality.STANDARD,
    };
    const fetchSourceInventory = jest.fn(async () => {
      signalStarted();
      return heldFetch;
    });
    (internals as unknown as { fetchSourceInventory: typeof fetchSourceInventory })
      .fetchSourceInventory = fetchSourceInventory;

    const firstPull = service.syncSource(source.id, 'user-1');
    await started;
    const secondPull = service
      .syncSource(source.id, 'user-2')
      .then(() => null, (error: unknown) => error);
    await new Promise<void>((resolve) => setImmediate(resolve));
    releaseFetch({ version: '8.0', records: [record] });
    const firstResult = await firstPull;
    expect(firstResult.outcomes.new).toBe(1);
    expect(await secondPull).toBeInstanceOf(ConflictException);

    expect(fetchSourceInventory).toHaveBeenCalledTimes(1);
  });

  it('refreshes all vCenter-owned facts without touching curated context', async () => {
    const inventoryUpdateManyCalls: UpdateManyArgs[] = [];
    const inventoryUpdateMany = jest.fn((args: UpdateManyArgs) => {
      inventoryUpdateManyCalls.push(args);
      return Promise.resolve({ count: 1 });
    });
    const tx = {
      vmDiscovery: {
        findFirst: jest.fn().mockResolvedValue({
          systemName: 'curated-system-name',
          environment: VmEnvironment.PROD,
          serviceRole: 'Application Server',
          description: 'Business workload',
          guestAccountsCount: 1,
          guestAccounts: [{ id: 'account-1' }],
          state: VmDiscoveryState.READY_TO_PROMOTE,
        }),
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      vmInventory: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'inventory-101',
          lifecycleState: 'ACTIVE',
          lifecycleStateBeforeMissing: null,
          lifecycleStateBeforeArchive: null,
          syncState: 'Synced',
        }),
        findMany: jest.fn().mockResolvedValue([]),
        update: inventoryUpdateMany,
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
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
    internals.fetchSourceInventory = jest.fn().mockResolvedValue({
      version: '8.0',
      records: [
        {
          name: 'vm-renamed-in-vcenter',
          moid: 'vm-101',
          cluster: 'cluster-new',
          clusterResolution: 'RESOLVED',
          host: 'esxi-new.example.local',
          hostResolution: 'RESOLVED',
          computerName: 'VM-NEW',
          guestOs: 'Ubuntu Linux 64-bit',
          primaryIp: '10.20.30.40',
          cpuCores: 8,
          memoryGb: 32,
          storageGb: 500,
          disks: [{ label: 'Hard disk 1', sizeGb: 500 }],
          networkLabel: 'DVPG-PROD',
          powerState: VmPowerState.RUNNING,
          environment: VmEnvironment.PROD,
          criticality: VmCriticality.BUSINESS_CRITICAL,
        },
      ],
    });

    const result = await internals.syncSourceData(source.id);

    expect(result.success).toBe(true);
    expect(result.discoveredCount).toBe(1);
    expect(result.outcomes.changed).toBe(1);
    const refreshCall = inventoryUpdateManyCalls[0];
    expect(refreshCall).toBeDefined();
    if (!refreshCall) throw new Error('Expected inventory refresh call');
    expect(refreshCall.data).toMatchObject({
      name: 'vm-renamed-in-vcenter',
      cluster: 'cluster-new',
      host: 'esxi-new.example.local',
      computerName: 'VM-NEW',
      guestOs: 'Ubuntu Linux 64-bit',
      primaryIp: '10.20.30.40',
      cpuCores: 8,
      memoryGb: 32,
      storageGb: 500,
      networkLabel: 'DVPG-PROD',
      powerState: VmPowerState.RUNNING,
      syncState: 'Synced',
    });
    expect(refreshCall.data).toHaveProperty('disks');
    expect(refreshCall.data).toHaveProperty('lastSyncAt');
    for (const curatedField of [
      'systemName',
      'environment',
      'owner',
      'businessUnit',
      'slaTier',
      'serviceRole',
      'criticality',
      'description',
      'notes',
      'tags',
      'guestAccounts',
      'componentLinks',
      'documentLinks',
    ]) {
      expect(refreshCall.data).not.toHaveProperty(curatedField);
    }
  });

  it('keeps existing vCenter facts when a detail response only confirms name', async () => {
    const inventoryUpdate = jest.fn().mockResolvedValue({});
    const discoveryUpsert = jest.fn().mockResolvedValue({});
    const tx = {
      vmVCenterSource: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue(source),
      },
      vmDiscovery: {
        findFirst: jest.fn().mockResolvedValue({
          name: 'vm-101',
          cluster: 'cluster-a',
          clusterResolution: 'DIRECT_VM',
          host: 'esxi-01',
          hostResolution: 'DIRECT_VM',
          computerName: 'vm-101',
          guestOs: 'Ubuntu',
          primaryIp: '10.0.0.101',
          cpuCores: 2,
          memoryGb: 8,
          storageGb: 20,
          disks: [],
          networkLabel: 'prod',
          powerState: VmPowerState.RUNNING,
          systemName: 'APP-101',
          environment: VmEnvironment.PROD,
          serviceRole: 'Application Server',
          description: 'Workload',
          guestAccountsCount: 1,
          guestAccounts: [{ id: 'account-1' }],
          state: VmDiscoveryState.READY_TO_PROMOTE,
          syncOutcome: 'UNCHANGED',
        }),
        findMany: jest.fn().mockResolvedValue([]),
        upsert: discoveryUpsert,
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      vmInventory: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'inventory-101',
          lifecycleState: 'ACTIVE',
          lifecycleStateBeforeMissing: null,
          lifecycleStateBeforeArchive: null,
          syncState: 'Synced',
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
    internals.fetchSourceInventory = jest.fn().mockResolvedValue({
      version: '8.0',
      records: [
        {
          name: 'vm-101',
          moid: 'vm-101',
          cluster: '--',
          clusterResolution: 'UNKNOWN',
          host: '--',
          hostResolution: 'UNKNOWN',
          computerName: null,
          guestOs: '--',
          primaryIp: '--',
          cpuCores: 1,
          memoryGb: 1,
          storageGb: 0,
          disks: [],
          networkLabel: '--',
          powerState: VmPowerState.STOPPED,
          environment: undefined,
          criticality: VmCriticality.STANDARD,
          confirmedFields: ['name'],
          missingFields: ['guestOs', 'primaryIp'],
        },
      ],
    });

    const result = await internals.syncSourceData(source.id);

    expect(result.outcomes).toMatchObject({
      unchanged: 1,
      incompleteDetails: 1,
    });
    const discoveryCalls = (
      discoveryUpsert as jest.Mock<
        Promise<unknown>,
        [{ update: Record<string, unknown> }]
      >
    ).mock.calls;
    const inventoryCalls = (
      inventoryUpdate as jest.Mock<
        Promise<unknown>,
        [{ data: Record<string, unknown> }]
      >
    ).mock.calls;
    const discoveryUpdate = discoveryCalls[0]?.[0]?.update;
    const inventoryData = inventoryCalls[0]?.[0]?.data;
    expect(discoveryUpdate).toMatchObject({
      missingFields: ['guestOs', 'primaryIp'],
      syncOutcome: 'UNCHANGED',
    });
    expect(discoveryUpdate).not.toHaveProperty('guestOs');
    expect(inventoryData).not.toHaveProperty('guestOs');
    expect(inventoryData).not.toHaveProperty('primaryIp');
    expect(inventoryData).toHaveProperty('lastSyncAt');
  });

  it('preserves synced VMs when a successful vCenter response omits its inventory list', async () => {
    const inventoryUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    const discoveryUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    const discoveryUpsert = jest.fn().mockResolvedValue({});
    const tx = {
      vmVCenterSource: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue({
          ...source,
          syncGeneration: source.syncGeneration + 1,
        }),
      },
      vmDiscovery: {
        findFirst: jest.fn(),
        updateMany: discoveryUpdateMany,
        upsert: discoveryUpsert,
      },
      vmInventory: {
        updateMany: inventoryUpdateMany,
      },
    };
    const prisma = {
      $transaction: jest.fn(
        (callback: (transaction: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
      vmVCenterSource: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);

    const service = new VmService(prisma, {} as CredentialsService);
    const internals = service as unknown as VcenterResponseInternals;
    internals.authenticateVcenter = jest.fn().mockResolvedValue({
      apiFamily: 'api',
      baseUrl: 'https://vcenter.example.local',
      sessionId: 'synthetic-session',
    });
    internals.getVcenterVersion = jest.fn().mockResolvedValue('8.0');
    internals.requestVcenterResource = jest.fn().mockResolvedValue(null);

    await expect(internals.syncSourceData(source.id)).rejects.toThrow(
      'vCenter VM inventory response was invalid; synchronization was cancelled.',
    );

    expect(inventoryUpdateMany).not.toHaveBeenCalled();
    expect(discoveryUpdateMany).not.toHaveBeenCalled();
    expect(discoveryUpsert).not.toHaveBeenCalled();
  });
});
