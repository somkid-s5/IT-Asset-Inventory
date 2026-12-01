import {
  VmDiscoveryState,
  VmEnvironment,
  VmLifecycleState,
  VmPowerState,
} from '../generated/prisma/client';
import { CredentialsService } from '../credentials/credentials.service';
import { PrismaService } from '../prisma/prisma.service';
import { VmService } from './vm.service';
import { installPrismaTransactionTestSupport } from '../../test/prisma-transaction-test-support';

describe('VmService component relationship preservation', () => {
  it('retains existing relationship metadata when a VM edit resubmits the link', async () => {
    const retainedLink = {
      componentId: 'component-1',
      relationType: 'PRIMARY',
      responsibleParty: 'Platform Operations',
    };
    const vm = {
      id: 'vm-1',
      name: 'vm-1',
      systemName: 'vm-1',
      moid: 'moid-1',
      source: null,
      environment: VmEnvironment.PROD,
      cluster: 'cluster-1',
      clusterResolution: 'RESOLVED',
      host: 'esxi-1.local',
      hostResolution: 'RESOLVED',
      computerName: null,
      guestOs: 'Linux',
      primaryIp: '10.10.10.10',
      cpuCores: 4,
      memoryGb: 8,
      storageGb: 100,
      disks: [],
      networkLabel: 'PROD',
      powerState: VmPowerState.RUNNING,
      lifecycleState: VmLifecycleState.ACTIVE,
      discoveryState: VmDiscoveryState.READY_TO_PROMOTE,
      syncState: 'Synced',
      owner: 'Existing Owner',
      businessUnit: 'Platform',
      slaTier: 'Gold',
      serviceRole: 'Application Server',
      criticality: 'STANDARD',
      description: 'Existing VM',
      tags: [],
      lastSyncAt: new Date('2026-09-01T00:00:00Z'),
      syncedFields: [],
      managedFields: [],
      notes: '',
      guestAccounts: [],
      componentLinks: [
        {
          ...retainedLink,
          component: {
            id: 'component-1',
            name: 'API',
            environment: {
              name: VmEnvironment.PROD,
              application: { id: 'application-1', name: 'Billing' },
            },
          },
        },
      ],
      hostedDatabases: [],
      documentLinks: [],
      _count: { hostedDatabases: 0 },
    };
    const componentLinkUpdate = jest.fn().mockResolvedValue({});
    const componentLinkCreate = jest.fn().mockResolvedValue({});
    const componentLinkDeleteMany = jest.fn().mockResolvedValue({ count: 0 });
    const vmUpdate = jest.fn((args: { data: Record<string, unknown> }) => {
      void args;
      return Promise.resolve(vm);
    });
    const tx = {
      vmInventory: {
        findUnique: jest.fn().mockResolvedValue({
          lifecycleState: VmLifecycleState.ACTIVE,
          environment: VmEnvironment.PROD,
        }),
        update: vmUpdate,
      },
      applicationComponentVm: {
        findMany: jest.fn().mockResolvedValue([retainedLink]),
        update: componentLinkUpdate,
        create: componentLinkCreate,
        deleteMany: componentLinkDeleteMany,
      },
      applicationComponent: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'component-1',
            environment: {
              name: VmEnvironment.PROD,
              application: { status: 'ACTIVE' },
            },
          },
        ]),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      vmInventory: { findUnique: jest.fn().mockResolvedValue(vm) },
      $transaction: jest.fn((callback: (transaction: typeof tx) => unknown) =>
        Promise.resolve(callback(tx)),
      ),
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new VmService(prisma, {} as CredentialsService);
    jest.spyOn(service as never, 'mapInventory').mockReturnValue({} as never);

    await service.updateInventory(
      'vm-1',
      {
        owner: 'New Owner',
        componentLinks: [
          { componentId: 'component-1', relationType: 'PRIMARY' },
        ],
      },
      'user-1',
    );

    expect(componentLinkUpdate).toHaveBeenCalledWith({
      where: {
        componentId_vmId: { componentId: 'component-1', vmId: 'vm-1' },
      },
      data: {
        relationType: 'PRIMARY',
        responsibleParty: 'Platform Operations',
      },
    });
    expect(componentLinkCreate).not.toHaveBeenCalled();
    expect(componentLinkDeleteMany).toHaveBeenCalledWith({
      where: { vmId: 'vm-1', componentId: { notIn: ['component-1'] } },
    });
    expect(vmUpdate.mock.calls[0]?.[0].data).not.toHaveProperty(
      'componentLinks',
    );
  });
});
