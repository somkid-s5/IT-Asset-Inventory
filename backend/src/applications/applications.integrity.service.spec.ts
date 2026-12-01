import {
  ApplicationStatus,
  ApplicationEnvironmentName,
  DatabaseStatus,
  Role,
  VmLifecycleState,
} from '../generated/prisma/client';
import { CredentialsService } from '../credentials/credentials.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateApplicationDto } from './dto/create-application.dto';
import { ApplicationsService } from './applications.service';
import { installPrismaTransactionTestSupport } from '../../test/prisma-transaction-test-support';

const credentials = {
  encrypt: jest.fn((value: string) => `encrypted:${value}`),
} as unknown as CredentialsService;

type AccessInput = {
  label: string;
  address: string;
  method: string;
  environmentId?: string;
  isPrimary?: boolean;
  sortOrder?: number;
};

type IntegrityInternals = {
  buildAccess: (items: AccessInput[] | undefined) => Array<{
    environment: { connect: { id: string } };
    isPrimary: boolean;
  }>;
  nested: (
    dto: CreateApplicationDto,
    applicationId: string,
  ) => Promise<{
    environments?: Array<{
      id: string;
      access: {
        create: Array<{
          application: { connect: { id: string } };
        }>;
      };
    }>;
  }>;
  validateComponentRelations: (
    environmentName: string,
    vmIds: string[] | undefined,
    logicalDatabaseIds: string[] | undefined,
    retained?: { vmIds?: Set<string>; logicalDatabaseIds?: Set<string> },
    assetIds?: string[],
  ) => Promise<void>;
  buildComponentAssetLinks: (
    assetIds: string[] | undefined,
    options: { excludeComponentId?: string; preserveComponentId?: string },
  ) => Promise<
    Array<{
      assetId: string;
      relationType: string;
      responsibleParty?: string | null;
    }>
  >;
  project: (
    app: unknown,
    role: Role,
  ) => {
    access: Array<ProjectedAccess>;
    environments: Array<{ access: Array<ProjectedAccess> }>;
  };
};

type ProjectedAccess = {
  environment: { id: string; name: string } | null;
  isPrimary: boolean;
  sortOrder: number;
  credentials: Array<{ username: string; hasPassword: boolean }>;
};

describe('ApplicationsService Ticket 04 integrity contracts', () => {
  it('nests environment access under its owning environment and application', async () => {
    const prisma = {
      applicationEnvironment: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'env-prod',
          applicationId: 'app-1',
          name: ApplicationEnvironmentName.PROD,
        }),
      },
    } as unknown as PrismaService;
    const service = new ApplicationsService(prisma, credentials);
    const internals = service as unknown as IntegrityInternals;

    const result = await internals.nested(
      {
        name: 'Inventory App',
        environments: [
          {
            name: ApplicationEnvironmentName.PROD,
            access: [
              {
                label: 'Console',
                address: 'https://prod.example.test',
                method: 'HTTPS',
                isPrimary: true,
              },
            ],
          },
        ],
      },
      'app-1',
    );

    const environment = result.environments?.[0];
    if (!environment) throw new Error('Expected nested environment data');
    expect(environment.access.create).toHaveLength(1);
    expect(environment.access.create[0]).toMatchObject({
      application: { connect: { id: 'app-1' } },
    });
    expect(environment.access.create[0]).not.toHaveProperty('environment');
  });

  it('enforces primary access uniqueness per environment, not across the application', () => {
    const service = new ApplicationsService({} as PrismaService, credentials);
    const internals = service as unknown as IntegrityInternals;
    const access = [
      {
        label: 'PROD console',
        address: 'https://prod.example.test',
        method: 'HTTPS',
        environmentId: 'env-prod',
        isPrimary: true,
      },
      {
        label: 'UAT console',
        address: 'https://uat.example.test',
        method: 'HTTPS',
        environmentId: 'env-uat',
        isPrimary: true,
      },
    ];

    expect(internals.buildAccess(access)).toHaveLength(2);
    expect(() =>
      internals.buildAccess([
        access[0],
        { ...access[0], label: 'Second PROD console' },
      ]),
    ).toThrow('Only one Primary Access may be assigned to an environment.');
  });

  it('rejects an access environment owned by another application', async () => {
    const applicationEnvironment = {
      findUnique: jest.fn().mockResolvedValue({
        id: 'env-uat',
        applicationId: 'other-app',
        name: 'UAT',
      }),
    };
    const tx = { applicationEnvironment };
    const prisma = {
      applicationEnvironment,
      $transaction: jest.fn((callback: (transaction: typeof tx) => unknown) =>
        callback(tx),
      ),
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new ApplicationsService(prisma, credentials);
    jest.spyOn(service, 'findOne').mockResolvedValue({} as never);

    await expect(
      service.createAccess(
        'app-prod',
        {
          label: 'UAT console',
          address: 'https://uat.example.test',
          method: 'HTTPS',
          environmentId: 'env-uat',
          isPrimary: true,
        },
        'user-1',
      ),
    ).rejects.toThrow(
      'Application access must belong to an environment owned by the application.',
    );
  });

  it('makes primary access explicit and clears the prior primary atomically', async () => {
    const rawQueries: string[] = [];
    const executeQueries: string[] = [];
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const create = jest.fn().mockResolvedValue({ id: 'access-2' });
    const applicationEnvironment = {
      findUnique: jest.fn().mockResolvedValue({
          id: 'env-prod',
          applicationId: 'app-1',
          name: 'PROD',
        }),
    };
    const applicationAccess = {
      findFirst: jest.fn().mockResolvedValue({ sortOrder: 4 }),
      updateMany,
      create,
    };
    const auditLog = { create: jest.fn().mockResolvedValue({}) };
    const tx = {
      $executeRaw: jest.fn((strings: TemplateStringsArray) => {
        executeQueries.push(strings.join('?'));
        return Promise.resolve(1);
      }),
      $queryRaw: jest.fn((strings: TemplateStringsArray) => {
        rawQueries.push(strings.join('?'));
        return Promise.resolve([]);
      }),
      applicationEnvironment,
      applicationAccess,
      auditLog,
    };
    const prisma = {
      applicationEnvironment,
      applicationAccess,
      auditLog,
      $transaction: jest.fn(
        (callback: (transaction: typeof tx) => unknown) => callback(tx),
      ),
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new ApplicationsService(prisma, credentials);
    jest.spyOn(service, 'findOne').mockResolvedValue({} as never);

    await service.createAccess(
      'app-1',
      {
        label: 'Primary console',
        address: 'https://prod.example.test',
        method: 'HTTPS',
        environmentId: 'env-prod',
        isPrimary: true,
      },
      'user-1',
    );

    expect(executeQueries[0]).toContain('pg_advisory_xact_lock');
    expect(rawQueries[0]).toContain('"ApplicationEnvironment"');
    expect(updateMany).toHaveBeenCalledWith({
      where: { environmentId: 'env-prod', isPrimary: true },
      data: { isPrimary: false },
    });
    type CreateAccessCall = {
      data: {
        environmentId: string;
        sortOrder: number;
        isPrimary: boolean;
      };
    };
    const calls = create.mock.calls as unknown as Array<[CreateAccessCall]>;
    const createCall = calls.at(-1)?.[0];
    expect(createCall?.data).toMatchObject({
      environmentId: 'env-prod',
      sortOrder: 5,
      isPrimary: true,
    });
  });

  it('serializes access moves with environment deletion before locking rows', async () => {
    const rawQueries: string[] = [];
    const executeQueries: string[] = [];
    const queryRaw = jest.fn((strings: TemplateStringsArray) => {
      rawQueries.push(strings.join('?'));
      return Promise.resolve([]);
    });
    const accessRecord = {
      id: 'access-1',
      label: 'Console',
      environmentId: 'env-prod',
      isPrimary: false,
      sortOrder: 0,
    };
    const applicationAccess = {
      findFirst: jest.fn().mockResolvedValue(accessRecord),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      update: jest.fn().mockResolvedValue(accessRecord),
    };
    const applicationEnvironment = {
      findUnique: jest.fn().mockResolvedValue({
        id: 'env-uat',
        applicationId: 'app-1',
        name: 'UAT',
      }),
    };
    const tx = {
      $executeRaw: jest.fn((strings: TemplateStringsArray) => {
        executeQueries.push(strings.join('?'));
        return Promise.resolve(1);
      }),
      $queryRaw: queryRaw,
      applicationAccess,
      applicationEnvironment,
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      applicationAccess,
      applicationEnvironment,
      $transaction: jest.fn(
        (callback: (transaction: typeof tx) => unknown) => callback(tx),
      ),
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new ApplicationsService(prisma, credentials);
    jest.spyOn(service, 'findOne').mockResolvedValue({} as never);

    await service.updateAccess(
      'app-1',
      'access-1',
      { environmentId: 'env-uat', isPrimary: true },
      'user-1',
    );

    expect(executeQueries[0]).toContain('pg_advisory_xact_lock');
    expect(rawQueries[0]).toContain('"ApplicationAccess"');
    expect(rawQueries[1]).toContain('"ApplicationEnvironment"');
    expect(applicationEnvironment.findUnique).toHaveBeenCalledWith({
      where: { id: 'env-uat' },
      select: { id: true, applicationId: true, name: true },
    });
  });

  it('rejects mismatched, archived, and cross-environment topology links', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      vmInventory: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'vm-uat',
            environment: 'UAT',
            lifecycleState: VmLifecycleState.ACTIVE,
          },
        ]),
      },
      logicalDatabase: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'logical-prod',
            status: DatabaseStatus.ACTIVE,
            databaseInventory: {
              id: 'db-prod',
              environment: 'PROD',
              status: DatabaseStatus.ACTIVE,
            },
          },
        ]),
      },
    } as unknown as PrismaService;
    const internals = new ApplicationsService(
      prisma,
      credentials,
    ) as unknown as IntegrityInternals;

    await expect(
      internals.validateComponentRelations('PROD', ['vm-uat'], undefined),
    ).rejects.toThrow('environment must match component environment PROD');
    await expect(
      internals.validateComponentRelations('UAT', undefined, ['logical-prod']),
    ).rejects.toThrow(
      'parent Database environment must match component environment UAT',
    );
  });

  it('rejects archived links unless they are retained historical links', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      vmInventory: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'vm-archived',
            environment: 'PROD',
            lifecycleState: VmLifecycleState.ARCHIVED,
          },
        ]),
      },
    } as unknown as PrismaService;
    const internals = new ApplicationsService(
      prisma,
      credentials,
    ) as unknown as IntegrityInternals;

    await expect(
      internals.validateComponentRelations('PROD', ['vm-archived'], undefined),
    ).rejects.toThrow('cannot be newly linked');
    await expect(
      internals.validateComponentRelations('PROD', ['vm-archived'], undefined, {
        vmIds: new Set(['vm-archived']),
      }),
    ).resolves.toBeUndefined();
  });

  it('rechecks an Asset status after locking it before creating a component link', async () => {
    let assetStatus: string = 'ACTIVE';
    const prisma = {
      $queryRaw: jest.fn(() => {
        assetStatus = 'ARCHIVED';
        return Promise.resolve([]);
      }),
      asset: {
        findMany: jest.fn(() =>
          Promise.resolve([
            {
              id: 'asset-1',
              status: assetStatus,
              environment: 'PROD',
            },
          ]),
        ),
      },
    } as unknown as PrismaService;
    const internals = new ApplicationsService(
      prisma,
      credentials,
    ) as unknown as IntegrityInternals;

    await expect(
      internals.validateComponentRelations(
        'PROD',
        undefined,
        undefined,
        {},
        ['asset-1'],
      ),
    ).rejects.toThrow('cannot be newly linked');
  });

  it('rechecks a Logical Database and its parent after locking them before linking', async () => {
    let logicalStatus: DatabaseStatus = DatabaseStatus.ACTIVE;
    let rawQueryCount = 0;
    const prisma = {
      $queryRaw: jest.fn(() => {
        rawQueryCount += 1;
        if (rawQueryCount === 1) logicalStatus = DatabaseStatus.ARCHIVED;
        return Promise.resolve([]);
      }),
      logicalDatabase: {
        findMany: jest.fn((args: { select?: { databaseInventoryId?: boolean } }) => {
          if (args.select?.databaseInventoryId) {
            return Promise.resolve([
              { id: 'logical-db-1', databaseInventoryId: 'database-1' },
            ]);
          }
          return Promise.resolve([
            {
              id: 'logical-db-1',
              status: logicalStatus,
              databaseInventory: {
                id: 'database-1',
                environment: 'PROD',
                status: DatabaseStatus.ACTIVE,
              },
            },
          ]);
        }),
      },
    } as unknown as PrismaService;
    const internals = new ApplicationsService(
      prisma,
      credentials,
    ) as unknown as IntegrityInternals;

    await expect(
      internals.validateComponentRelations(
        'PROD',
        undefined,
        ['logical-db-1'],
      ),
    ).rejects.toThrow('cannot be newly linked');
  });

  it('preserves retained relation metadata during component link updates', async () => {
    const prisma = {
      applicationComponentAsset: {
        findMany: jest.fn(({ where }: { where: Record<string, unknown> }) =>
          where.relationType
            ? Promise.resolve([])
            : Promise.resolve([
                {
                  assetId: 'asset-1',
                  relationType: 'SHARED',
                  responsibleParty: 'Platform Team',
                },
              ]),
        ),
      },
      applicationComponent: { findMany: jest.fn().mockResolvedValue([]) },
    } as unknown as PrismaService;
    const internals = new ApplicationsService(
      prisma,
      credentials,
    ) as unknown as IntegrityInternals;

    await expect(
      internals.buildComponentAssetLinks(['asset-1'], {
        excludeComponentId: 'component-1',
        preserveComponentId: 'component-1',
      }),
    ).resolves.toEqual([
      {
        assetId: 'asset-1',
        relationType: 'SHARED',
        responsibleParty: 'Platform Team',
      },
    ]);
  });

  it('projects nested environment access with credentials safely', () => {
    const service = new ApplicationsService({} as PrismaService, credentials);
    const internals = service as unknown as IntegrityInternals;
    const projected = internals.project(
      {
        id: 'app-1',
        name: 'Inventory App',
        technicalOwner: null,
        businessUnit: null,
        description: 'Application',
        status: ApplicationStatus.ACTIVE,
        createdAt: new Date(),
        updatedAt: new Date(),
        createdByUser: null,
        environments: [
          {
            id: 'env-prod',
            name: ApplicationEnvironmentName.PROD,
            noDatabase: false,
            components: [],
            access: [
              {
                id: 'access-env-1',
                applicationId: 'app-1',
                environmentId: 'env-prod',
                environment: { id: 'env-prod', name: 'PROD' },
                label: 'Console',
                address: 'https://prod.example.test',
                method: 'HTTPS',
                sortOrder: 0,
                isPrimary: true,
                credentials: [
                  {
                    id: 'credential-1',
                    username: 'operator',
                    role: 'Admin',
                    encryptedPassword: 'nested-ciphertext-must-not-leak',
                    lastChangedDate: null,
                  },
                ],
                createdAt: new Date(),
                updatedAt: new Date(),
              },
            ],
          },
        ],
        access: [],
        documentLinks: [],
      },
      Role.EDITOR,
    );

    expect(projected.environments[0]?.access[0]).toMatchObject({
      environment: { id: 'env-prod', name: 'PROD' },
      isPrimary: true,
      credentials: [{ username: 'operator', hasPassword: true }],
    });
    expect(JSON.stringify(projected)).not.toContain(
      'nested-ciphertext-must-not-leak',
    );
  });

  it('projects explicit primary/order metadata without encrypted secrets', () => {
    const prisma = {} as PrismaService;
    const internals = new ApplicationsService(
      prisma,
      credentials,
    ) as unknown as IntegrityInternals;
    const projected = internals.project(
      {
        id: 'app-1',
        name: 'Inventory App',
        technicalOwner: null,
        businessUnit: null,
        description: 'Application',
        status: ApplicationStatus.ACTIVE,
        createdAt: new Date(),
        updatedAt: new Date(),
        createdByUser: {
          id: 'user-1',
          displayName: 'Admin',
          username: 'admin',
        },
        environments: [],
        access: [
          {
            id: 'access-1',
            applicationId: 'app-1',
            environmentId: 'env-1',
            environment: { id: 'env-1', name: 'PROD' },
            label: 'Console',
            address: 'https://prod.example.test',
            method: 'HTTPS',
            sortOrder: 2,
            isPrimary: true,
            credentials: [
              {
                id: 'credential-1',
                username: 'operator',
                role: 'Admin',
                encryptedPassword: 'ciphertext-must-not-leak',
                lastChangedDate: null,
              },
            ],
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
        documentLinks: [],
      },
      Role.EDITOR,
    );

    expect(projected.access[0]).toMatchObject({
      isPrimary: true,
      sortOrder: 2,
    });
    expect(JSON.stringify(projected)).not.toContain('ciphertext-must-not-leak');
    expect(JSON.stringify(projected)).not.toContain('encryptedPassword');
  });
});
