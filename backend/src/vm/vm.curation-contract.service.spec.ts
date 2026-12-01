import { BadRequestException } from '@nestjs/common';
import {
  VmCriticality,
  VmDiscoveryState,
  VmEnvironment,
  VmLifecycleState,
} from '../generated/prisma/client';
import { CredentialsService } from '../credentials/credentials.service';
import { PrismaService } from '../prisma/prisma.service';
import { VmService } from './vm.service';
import { installPrismaTransactionTestSupport } from '../../test/prisma-transaction-test-support';

type VmServiceInternals = {
  mapInventory(value: unknown): unknown;
};

type InventoryUpdateArgs = {
  data: Record<string, unknown>;
};

describe('VmService curated context and lifecycle contract', () => {
  it('rechecks component compatibility inside the transaction before changing VM environment', async () => {
    const current = {
      id: 'vm-1',
      name: 'vm-app-01',
      moid: 'moid-1',
      systemName: 'APP-01',
      environment: VmEnvironment.UAT,
      owner: 'Platform',
      businessUnit: 'Engineering',
      slaTier: 'Gold',
      serviceRole: 'Application Server',
      criticality: VmCriticality.STANDARD,
      description: 'Application VM',
      notes: '',
      tags: [],
      lifecycleState: VmLifecycleState.ACTIVE,
      discoveryState: VmDiscoveryState.READY_TO_PROMOTE,
      syncState: 'Present',
      guestAccounts: [],
      componentLinks: [],
    };
    const inventoryUpdate = jest.fn().mockResolvedValue(current);
    const prisma = {
      vmInventory: {
        findUnique: jest.fn().mockResolvedValue(current),
        update: inventoryUpdate,
      },
      applicationComponentVm: {
        findMany: jest.fn().mockResolvedValue([
          { componentId: 'component-uat', relationType: 'PRIMARY' },
        ]),
      },
      applicationComponent: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'component-uat',
            environment: {
              name: 'UAT',
              application: { status: 'ACTIVE' },
            },
          },
        ]),
      },
      databaseInventory: { findMany: jest.fn().mockResolvedValue([]) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new VmService(prisma, {} as CredentialsService);

    await expect(
      service.updateInventory(
        'vm-1',
        { environment: VmEnvironment.PROD },
        'user-1',
      ),
    ).rejects.toThrow('must match component environment UAT');

    expect(inventoryUpdate.mock.calls).toHaveLength(0);
  });

  it('allows unrelated VM edits when the submitted environment is unchanged', async () => {
    const current = {
      id: 'vm-1',
      name: 'vm-app-01',
      moid: 'moid-1',
      systemName: 'APP-01',
      environment: VmEnvironment.PROD,
      owner: 'Platform',
      businessUnit: 'Engineering',
      slaTier: 'Gold',
      serviceRole: 'Application Server',
      criticality: VmCriticality.STANDARD,
      description: 'Application VM',
      notes: '',
      tags: [],
      lifecycleState: VmLifecycleState.ACTIVE,
      discoveryState: VmDiscoveryState.READY_TO_PROMOTE,
      syncState: 'Present',
      guestAccounts: [],
      componentLinks: [],
    };
    const inventoryUpdate = jest.fn().mockResolvedValue(current);
    const databaseFindMany = jest.fn().mockResolvedValue([
      { id: 'db-uat', name: 'existing-uat-db', environment: 'UAT' },
    ]);
    const prisma = {
      vmInventory: {
        findUnique: jest.fn().mockResolvedValue(current),
        update: inventoryUpdate,
      },
      applicationComponentVm: { findMany: jest.fn().mockResolvedValue([]) },
      applicationComponent: { findMany: jest.fn().mockResolvedValue([]) },
      databaseInventory: { findMany: databaseFindMany },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new VmService(prisma, {} as CredentialsService);
    (service as unknown as VmServiceInternals).mapInventory = (value) => value;

    await service.updateInventory(
      'vm-1',
      {
        environment: VmEnvironment.PROD,
        description: 'Updated purpose only',
      },
      'user-1',
    );

    expect(databaseFindMany).not.toHaveBeenCalled();
    expect(inventoryUpdate).toHaveBeenCalledTimes(1);
  });

  it('rejects normal curated mutations for archived inventory records', async () => {
    const inventoryUpdate = jest.fn();
    const prisma = {
      vmInventory: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'vm-archived',
          lifecycleState: VmLifecycleState.ARCHIVED,
          guestAccounts: [],
          componentLinks: [],
        }),
        update: inventoryUpdate,
      },
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new VmService(prisma, {} as CredentialsService);
    (service as unknown as VmServiceInternals).mapInventory = (value) => value;

    await expect(
      service.updateInventory('vm-archived', { owner: 'new-owner' }, 'user-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(inventoryUpdate).not.toHaveBeenCalled();
  });

  it('updates curated context without changing vCenter facts, sync state, lifecycle, or nested relations', async () => {
    const current = {
      id: 'vm-1',
      name: 'vm-from-vcenter',
      moid: 'vm-101',
      systemName: 'APP-PROD-01',
      environment: VmEnvironment.PROD,
      owner: 'old-owner',
      businessUnit: 'Treasury',
      slaTier: 'Gold',
      serviceRole: 'Application Server',
      criticality: VmCriticality.BUSINESS_CRITICAL,
      description: 'Business workload',
      notes: 'keep this note',
      tags: ['prod', 'app'],
      discoveryState: VmDiscoveryState.READY_TO_PROMOTE,
      lifecycleState: VmLifecycleState.DELETED_IN_VCENTER,
      syncState: 'Missing from source',
      lastSyncAt: new Date('2026-09-01T00:00:00Z'),
      disks: [{ label: 'Hard disk 1', sizeGb: 100 }],
      guestAccounts: [{ id: 'account-1', username: 'svc-app' }],
      componentLinks: [{ componentId: 'component-1', relationType: 'PRIMARY' }],
      documentLinks: [{ documentId: 'doc-1' }],
    };
    let capturedUpdate: InventoryUpdateArgs | undefined;
    const inventoryUpdate = jest.fn((args: InventoryUpdateArgs) => {
      capturedUpdate = args;
      return Promise.resolve({
        ...current,
        owner: 'new-owner',
      });
    });
    const prisma = {
      vmInventory: {
        findUnique: jest.fn().mockResolvedValue(current),
        update: inventoryUpdate,
      },
      applicationComponent: {
        count: jest.fn(),
      },
      applicationComponentVm: {
        findMany: jest.fn().mockResolvedValue([
          {
            componentId: 'component-1',
            relationType: 'PRIMARY',
            responsibleParty: null,
          },
        ]),
      },
      auditLog: {
        create: jest.fn().mockResolvedValue({}),
      },
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new VmService(prisma, {} as CredentialsService);
    (service as unknown as VmServiceInternals).mapInventory = (value) => value;

    await service.updateInventory(
      'vm-1',
      {
        owner: 'new-owner',
        lifecycleState: VmLifecycleState.ACTIVE,
      },
      'user-1',
    );

    expect(capturedUpdate).toBeDefined();
    if (!capturedUpdate) throw new Error('Expected VM inventory update call');
    const updateArgs = capturedUpdate;
    expect(updateArgs.data.owner).toBe('new-owner');
    expect(updateArgs.data.notes).toBe('keep this note');
    expect(updateArgs.data.tags).toEqual(['prod', 'app']);
    expect(updateArgs.data).not.toHaveProperty('name');
    expect(updateArgs.data).not.toHaveProperty('moid');
    expect(updateArgs.data).not.toHaveProperty('cluster');
    expect(updateArgs.data).not.toHaveProperty('host');
    expect(updateArgs.data).not.toHaveProperty('guestOs');
    expect(updateArgs.data).not.toHaveProperty('primaryIp');
    expect(updateArgs.data).not.toHaveProperty('cpuCores');
    expect(updateArgs.data).not.toHaveProperty('memoryGb');
    expect(updateArgs.data).not.toHaveProperty('storageGb');
    expect(updateArgs.data).not.toHaveProperty('disks');
    expect(updateArgs.data).not.toHaveProperty('lastSyncAt');
    expect(updateArgs.data).not.toHaveProperty('syncState');
    expect(updateArgs.data).not.toHaveProperty('lifecycleState');
    expect(updateArgs.data).not.toHaveProperty('guestAccounts');
    expect(updateArgs.data).not.toHaveProperty('componentLinks');
    expect(updateArgs.data).not.toHaveProperty('documentLinks');
  });

  it('restores a still-missing VM to DELETED_IN_VCENTER instead of falsely marking it ACTIVE', async () => {
    let capturedRestore: InventoryUpdateArgs | undefined;
    const inventoryUpdate = jest.fn((args: InventoryUpdateArgs) => {
      capturedRestore = args;
      return Promise.resolve({ id: 'vm-1' });
    });
    const prisma = {
      vmInventory: {
        findUnique: jest
          .fn()
          .mockResolvedValue({
            id: 'vm-1',
            lifecycleState: VmLifecycleState.ARCHIVED,
            lifecycleStateBeforeArchive: null,
            syncState: 'Missing from source',
          }),
        update: inventoryUpdate,
      },
      auditLog: {
        create: jest.fn().mockResolvedValue({}),
      },
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new VmService(prisma, {} as CredentialsService);
    (service as unknown as VmServiceInternals).mapInventory = (value) => value;

    await service.restoreInventory('vm-1', 'user-1');

    expect(capturedRestore).toBeDefined();
    if (!capturedRestore) throw new Error('Expected VM restore update call');
    const updateArgs = capturedRestore;
    expect(updateArgs.data).toEqual({
      lifecycleState: VmLifecycleState.DELETED_IN_VCENTER,
      lifecycleStateBeforeArchive: null,
    });
  });

  it('restores a VM draft to DRAFT when it was archived', async () => {
    let capturedRestore: InventoryUpdateArgs | undefined;
    const inventoryUpdate = jest.fn((args: InventoryUpdateArgs) => {
      capturedRestore = args;
      return Promise.resolve({ id: 'vm-draft' });
    });
    const prisma = {
      vmInventory: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'vm-draft',
          lifecycleState: VmLifecycleState.ARCHIVED,
          lifecycleStateBeforeArchive: VmLifecycleState.DRAFT,
          syncState: 'Present',
        }),
        update: inventoryUpdate,
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new VmService(prisma, {} as CredentialsService);
    (service as unknown as VmServiceInternals).mapInventory = (value) => value;

    await service.restoreInventory('vm-draft', 'user-1');

    expect(capturedRestore?.data).toEqual({
      lifecycleState: VmLifecycleState.DRAFT,
      lifecycleStateBeforeArchive: null,
    });
  });

  it('stores the VM lifecycle state before archiving it', async () => {
    let capturedArchive: InventoryUpdateArgs | undefined;
    const inventoryUpdate = jest.fn((args: InventoryUpdateArgs) => {
      capturedArchive = args;
      return Promise.resolve({ id: 'vm-draft' });
    });
    const prisma = {
      vmInventory: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'vm-draft',
          lifecycleState: VmLifecycleState.DRAFT,
        }),
        update: inventoryUpdate,
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new VmService(prisma, {} as CredentialsService);

    await service.archiveInventory('vm-draft', 'admin-1');

    expect(capturedArchive?.data).toEqual({
      lifecycleState: VmLifecycleState.ARCHIVED,
      lifecycleStateBeforeArchive: VmLifecycleState.DRAFT,
    });
  });

  it('rejects restoring a VM that is not archived', async () => {
    const inventoryUpdate = jest.fn();
    const auditCreate = jest.fn();
    const prisma = {
      vmInventory: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'vm-active',
          lifecycleState: VmLifecycleState.ACTIVE,
          lifecycleStateBeforeArchive: null,
          syncState: 'Present',
        }),
        update: inventoryUpdate,
      },
      auditLog: { create: auditCreate },
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new VmService(prisma, {} as CredentialsService);
    (service as unknown as VmServiceInternals).mapInventory = (value) => value;

    await expect(
      service.restoreInventory('vm-active', 'admin-1'),
    ).rejects.toThrow(BadRequestException);

    expect(inventoryUpdate).not.toHaveBeenCalled();
    expect(auditCreate).not.toHaveBeenCalled();
  });
});
