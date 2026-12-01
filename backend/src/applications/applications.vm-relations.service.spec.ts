import { CredentialsService } from '../credentials/credentials.service';
import { PrismaService } from '../prisma/prisma.service';
import { ApplicationsService } from './applications.service';
import { installPrismaTransactionTestSupport } from '../../test/prisma-transaction-test-support';

type ComponentCreateArgs = {
  data: {
    vmLinks?: {
      create: Array<{ vmId: string; relationType: string }>;
    };
  };
};

type ApplicationCreateArgs = {
  data: {
    environments?: {
      create: Array<{
        components: {
          create: Array<{
            vmLinks?: {
              create: Array<{
                vm: { connect: { id: string } };
                relationType: string;
              }>;
            };
          }>;
        };
      }>;
    };
  };
};

type VmLookupArgs = { where: { id: { in: string[] } } };

const projectedApplication = {
  id: 'app-1',
  name: 'Example App',
  technicalOwner: null,
  businessUnit: null,
  description: null,
  status: 'ACTIVE',
  environments: [],
  access: [],
  documentLinks: [],
};

describe('ApplicationsService VM relationship classification', () => {
  it('rolls back application creation when audit persistence fails', async () => {
    const createdApplications: string[] = [];
    const applicationCreate = jest.fn().mockImplementation(() => {
      createdApplications.push('app-1');
      return Promise.resolve(projectedApplication);
    });
    const auditCreate = jest
      .fn()
      .mockRejectedValue(new Error('audit unavailable'));
    const tx = {
      application: { create: applicationCreate },
      auditLog: { create: auditCreate },
    };
    const prisma = {
      application: { create: applicationCreate },
      auditLog: { create: auditCreate },
      $transaction: jest.fn(
        (callback: (transaction: typeof tx) => Promise<unknown>) => {
          const before = createdApplications.length;
          return callback(tx).catch((error: unknown) => {
            createdApplications.length = before;
            throw error;
          });
        },
      ),
    } as unknown as PrismaService;
    const service = new ApplicationsService(prisma, {} as CredentialsService);

    await expect(
      service.create({ name: 'Example App' }, 'user-1'),
    ).rejects.toThrow('audit unavailable');

    expect(createdApplications).toHaveLength(0);
  });

  it('rolls back Application archive when audit persistence fails', async () => {
    let status = 'ACTIVE';
    const applicationUpdate = jest.fn().mockImplementation(() => {
      status = 'ARCHIVED';
      return Promise.resolve({ ...projectedApplication, status });
    });
    const auditCreate = jest
      .fn()
      .mockRejectedValue(new Error('audit unavailable'));
    const tx = {
      application: { update: applicationUpdate },
      auditLog: { create: auditCreate },
    };
    const prisma = {
      application: { update: applicationUpdate },
      auditLog: { create: auditCreate },
      $transaction: jest.fn(
        (callback: (transaction: typeof tx) => Promise<unknown>) => {
          const before = status;
          return callback(tx).catch((error: unknown) => {
            status = before;
            throw error;
          });
        },
      ),
    } as unknown as PrismaService;
    const service = new ApplicationsService(prisma, {} as CredentialsService);

    await expect(service.archive('app-1', 'user-1')).rejects.toThrow(
      'audit unavailable',
    );

    expect(status).toBe('ACTIVE');
  });

  it('rolls back environment creation when audit persistence fails', async () => {
    const environments: string[] = [];
    const environmentCreate = jest.fn().mockImplementation(() => {
      environments.push('PROD');
      return Promise.resolve({ id: 'env-1', name: 'PROD' });
    });
    const auditCreate = jest
      .fn()
      .mockRejectedValue(new Error('audit unavailable'));
    const tx = {
      applicationEnvironment: {
        count: jest.fn().mockResolvedValue(0),
        create: environmentCreate,
      },
      auditLog: { create: auditCreate },
    };
    const prisma = {
      applicationEnvironment: tx.applicationEnvironment,
      auditLog: tx.auditLog,
      $transaction: jest.fn(
        (callback: (transaction: typeof tx) => Promise<unknown>) => {
          const before = environments.length;
          return callback(tx).catch((error: unknown) => {
            environments.length = before;
            throw error;
          });
        },
      ),
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new ApplicationsService(prisma, {} as CredentialsService);
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue(projectedApplication as never);

    await expect(
      service.createEnvironment('app-1', { name: 'PROD' }, 'user-1'),
    ).rejects.toThrow('audit unavailable');

    expect(environments).toHaveLength(0);
  });

  it('rolls back environment deletion when audit persistence fails', async () => {
    const environments = [{ id: 'env-1', name: 'PROD' }];
    const environmentDelete = jest.fn().mockImplementation(() => {
      environments.splice(0, 1);
      return Promise.resolve({ id: 'env-1' });
    });
    const auditCreate = jest
      .fn()
      .mockRejectedValue(new Error('audit unavailable'));
    const tx = {
      applicationEnvironment: {
        findFirst: jest.fn().mockResolvedValue(environments[0]),
        delete: environmentDelete,
      },
      auditLog: { create: auditCreate },
    };
    const prisma = {
      applicationEnvironment: tx.applicationEnvironment,
      auditLog: tx.auditLog,
      $transaction: jest.fn(
        (callback: (transaction: typeof tx) => Promise<unknown>) => {
          const before = [...environments];
          return callback(tx).catch((error: unknown) => {
            environments.splice(0, environments.length, ...before);
            throw error;
          });
        },
      ),
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new ApplicationsService(prisma, {} as CredentialsService);

    await expect(
      service.deleteEnvironment('app-1', 'env-1', 'user-1'),
    ).rejects.toThrow('audit unavailable');

    expect(environments).toEqual([{ id: 'env-1', name: 'PROD' }]);
  });

  it('rolls back Access creation when audit persistence fails', async () => {
    const accessPoints: string[] = [];
    const accessCreate = jest.fn().mockImplementation(() => {
      accessPoints.push('SSH');
      return Promise.resolve({ id: 'access-1' });
    });
    const auditCreate = jest
      .fn()
      .mockRejectedValue(new Error('audit unavailable'));
    const tx = {
      applicationEnvironment: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'env-1',
          applicationId: 'app-1',
          name: 'PROD',
        }),
      },
      applicationAccess: {
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: accessCreate,
      },
      auditLog: { create: auditCreate },
    };
    const prisma = {
      applicationEnvironment: tx.applicationEnvironment,
      applicationAccess: tx.applicationAccess,
      auditLog: tx.auditLog,
      $transaction: jest.fn(
        (callback: (transaction: typeof tx) => Promise<unknown>) => {
          const before = accessPoints.length;
          return callback(tx).catch((error: unknown) => {
            accessPoints.length = before;
            throw error;
          });
        },
      ),
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new ApplicationsService(prisma, {} as CredentialsService);
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue(projectedApplication as never);

    await expect(
      service.createAccess(
        'app-1',
        {
          environmentId: 'env-1',
          label: 'SSH',
          address: '10.0.0.1',
          method: 'SSH',
          isPrimary: false,
        },
        'user-1',
      ),
    ).rejects.toThrow('audit unavailable');

    expect(accessPoints).toHaveLength(0);
  });

  it('rejects a logical database link in a No Database environment', async () => {
    const applicationComponentCreate = jest.fn().mockResolvedValue({
      id: 'component-new',
    });
    const prisma = {
      applicationEnvironment: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'env-1',
          name: 'PROD',
          noDatabase: true,
        }),
      },
      logicalDatabase: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'logical-db-1',
            status: 'ACTIVE',
            databaseInventory: {
              id: 'database-1',
              environment: 'PROD',
              status: 'ACTIVE',
            },
          },
        ]),
      },
      applicationComponent: {
        count: jest.fn().mockResolvedValue(0),
        create: applicationComponentCreate,
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new ApplicationsService(prisma, {} as CredentialsService);
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue(projectedApplication as never);

    await expect(
      service.createComponent(
        'app-1',
        'env-1',
        { name: 'API', logicalDatabaseIds: ['logical-db-1'] },
        'user-1',
      ),
    ).rejects.toThrow('No Database');

    expect(applicationComponentCreate.mock.calls).toHaveLength(0);
  });

  it('marks a newly linked VM SHARED when it already has a PRIMARY relationship', async () => {
    let capturedCreate: ComponentCreateArgs | undefined;
    const applicationComponentCreate = jest.fn((args: ComponentCreateArgs) => {
      capturedCreate = args;
      return Promise.resolve({ id: 'component-new' });
    });
    const prisma = {
      applicationEnvironment: {
        findFirst: jest.fn().mockResolvedValue({ id: 'env-1', name: 'PROD' }),
      },
      vmInventory: {
        findMany: jest.fn().mockImplementation(({ where }: VmLookupArgs) =>
          Promise.resolve(
            where.id.in.map((id: string) => ({
              id,
              environment: 'PROD',
              lifecycleState: 'ACTIVE',
            })),
          ),
        ),
      },
      applicationComponent: {
        count: jest.fn().mockResolvedValue(0),
        create: applicationComponentCreate,
      },
      applicationComponentAsset: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      applicationComponentVm: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ vmId: 'vm-existing-primary' }]),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new ApplicationsService(prisma, {} as CredentialsService);
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue(projectedApplication as never);

    await service.createComponent(
      'app-1',
      'env-1',
      {
        name: 'API',
        vmIds: ['vm-new', 'vm-existing-primary'],
      },
      'user-1',
    );

    expect(capturedCreate?.data.vmLinks?.create).toEqual([
      { vmId: 'vm-new', relationType: 'PRIMARY' },
      { vmId: 'vm-existing-primary', relationType: 'SHARED' },
    ]);
  });

  it('assigns only the first VM occurrence PRIMARY within a newly created Application', async () => {
    let capturedCreate: ApplicationCreateArgs | undefined;
    const applicationCreate = jest.fn((args: ApplicationCreateArgs) => {
      capturedCreate = args;
      return Promise.resolve(projectedApplication);
    });
    const prisma = {
      application: { create: applicationCreate },
      applicationComponent: { findMany: jest.fn().mockResolvedValue([]) },
      applicationComponentAsset: { findMany: jest.fn().mockResolvedValue([]) },
      applicationComponentVm: { findMany: jest.fn().mockResolvedValue([]) },
      vmInventory: {
        findMany: jest.fn().mockImplementation(({ where }: VmLookupArgs) =>
          Promise.resolve(
            where.id.in.map((id: string) => ({
              id,
              environment: 'PROD',
              lifecycleState: 'ACTIVE',
            })),
          ),
        ),
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new ApplicationsService(prisma, {} as CredentialsService);
    await service.create(
      {
        name: 'Example App',
        environments: [
          {
            name: 'PROD',
            components: [
              { name: 'Web', vmIds: ['vm-shared-within-app'] },
              { name: 'API', vmIds: ['vm-shared-within-app'] },
            ],
          },
        ],
      },
      'user-1',
    );

    const components =
      capturedCreate?.data.environments?.create[0].components.create;
    expect(components?.[0].vmLinks?.create[0]).toMatchObject({
      vm: { connect: { id: 'vm-shared-within-app' } },
      relationType: 'PRIMARY',
    });
    expect(components?.[1].vmLinks?.create[0]).toMatchObject({
      vm: { connect: { id: 'vm-shared-within-app' } },
      relationType: 'SHARED',
    });
  });
});
