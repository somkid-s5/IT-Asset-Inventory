import { BadRequestException } from '@nestjs/common';
import { CredentialsService } from '../credentials/credentials.service';
import { PrismaService } from '../prisma/prisma.service';
import { AssetsService } from './assets.service';
import { installPrismaTransactionTestSupport } from '../../test/prisma-transaction-test-support';

type ComponentLinkWrite = {
  assetId: string;
  componentId: string;
  relationType: string;
  responsibleParty: string | null;
};

type ComponentLinkCreateArgs = { data: ComponentLinkWrite };
type ComponentLinkUpdateArgs = {
  where: { componentId_assetId: { componentId: string; assetId: string } };
  data: Omit<ComponentLinkWrite, 'assetId' | 'componentId'> & {
    relationType: string;
  };
};

type AssetUpdateArgs = {
  data: {
    componentLinks?: {
      deleteMany: Record<string, never>;
      create: ComponentLinkWrite[];
    };
  };
};

type AssetCreateArgs = {
  data: Record<string, unknown>;
};

type ExistingComponentLink = {
  componentId: string;
  relationType: string;
  responsibleParty: string | null;
};

describe('AssetsService application component links', () => {
  const baseAsset = {
    id: 'asset-1',
    name: 'Asset One',
    type: 'SERVER',
    assetId: 'ASSET-1',
    credentials: [],
    ipAllocations: [],
    documentLinks: [],
    notes: [],
    attachments: [],
    children: [],
    parent: null,
    componentLinks: [],
    patchInfo: null,
  };

  function makeHarness(
    componentCount: number,
    archivedComponentIds: string[] = [],
    existingLinks: ExistingComponentLink[] = [],
  ) {
    let capturedUpdate: AssetUpdateArgs | undefined;
    let capturedCreate: AssetCreateArgs | undefined;
    const update = jest.fn((args: AssetUpdateArgs) => {
      capturedUpdate = args;
      return Promise.resolve(baseAsset);
    });
    const create = jest.fn((args: AssetCreateArgs) => {
      capturedCreate = args;
      return Promise.resolve(baseAsset);
    });
    const findComponents = jest.fn(
      ({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(
          where.id.in.slice(0, componentCount).map((id) => ({
            id,
            environment: {
              application: {
                status: archivedComponentIds.includes(id)
                  ? 'ARCHIVED'
                  : 'ACTIVE',
              },
            },
          })),
        ),
    );
    const componentLinkFindMany = jest.fn().mockResolvedValue(existingLinks);
    const componentLinkDeleteMany = jest.fn().mockResolvedValue({ count: 0 });
    const componentLinkCreate = jest.fn((args: ComponentLinkCreateArgs) => {
      void args;
      return Promise.resolve({});
    });
    const componentLinkUpdate = jest.fn((args: ComponentLinkUpdateArgs) => {
      void args;
      return Promise.resolve({});
    });
    const tx = {
      asset: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ ...baseAsset, status: 'ACTIVE' }),
        update,
        create,
      },
      applicationComponent: { findMany: findComponents },
      applicationComponentAsset: {
        findMany: componentLinkFindMany,
        deleteMany: componentLinkDeleteMany,
        create: componentLinkCreate,
        update: componentLinkUpdate,
      },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      asset: { findUnique: jest.fn() },
      credential: { findMany: jest.fn() },
      applicationComponentAsset: { findMany: jest.fn().mockResolvedValue([]) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      $transaction: jest.fn((callback: (transaction: typeof tx) => unknown) =>
        Promise.resolve(callback(tx)),
      ),
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);

    const service = new AssetsService(prisma, {} as CredentialsService);
    jest.spyOn(service, 'findOne').mockResolvedValue(baseAsset as never);
    jest
      .spyOn(
        service as unknown as { toDetail: (value: unknown) => unknown },
        'toDetail',
      )
      .mockReturnValue(baseAsset);
    return {
      service,
      findComponents,
      getCapturedCreate: () => capturedCreate,
      getCapturedUpdate: () => capturedUpdate,
      componentLinkDeleteMany,
      componentLinkCreate,
      componentLinkUpdate,
    };
  }

  it('persists one PRIMARY relationship plus SHARED relationships', async () => {
    const harness = makeHarness(2);

    await harness.service.update(
      'asset-1',
      {
        componentLinks: [
          {
            componentId: 'component-primary',
            relationType: 'PRIMARY',
            responsibleParty: 'Primary Ops',
          },
          {
            componentId: 'component-shared',
            relationType: 'SHARED',
          },
        ],
      },
      'user-1',
    );

    expect(
      harness.componentLinkCreate.mock.calls.map(([args]) => args.data),
    ).toEqual([
      {
        assetId: 'asset-1',
        componentId: 'component-primary',
        relationType: 'PRIMARY',
        responsibleParty: 'Primary Ops',
      },
      {
        assetId: 'asset-1',
        componentId: 'component-shared',
        relationType: 'SHARED',
        responsibleParty: null,
      },
    ]);
  });

  it('rejects duplicate component relationships', async () => {
    const harness = makeHarness(1);

    await expect(
      harness.service.update(
        'asset-1',
        {
          componentLinks: [
            { componentId: 'component-1', relationType: 'PRIMARY' },
            { componentId: 'component-1', relationType: 'SHARED' },
          ],
        },
        'user-1',
      ),
    ).rejects.toThrow(
      new BadRequestException('Asset component links must be unique.'),
    );
  });

  it('rejects more than one PRIMARY relationship', async () => {
    const harness = makeHarness(2);

    await expect(
      harness.service.update(
        'asset-1',
        {
          componentLinks: [
            { componentId: 'component-1', relationType: 'PRIMARY' },
            { componentId: 'component-2', relationType: 'PRIMARY' },
          ],
        },
        'user-1',
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'An asset can have at most one PRIMARY application component relationship.',
      ),
    );
  });

  it('rejects unknown component IDs', async () => {
    const harness = makeHarness(1);

    await expect(
      harness.service.update(
        'asset-1',
        {
          componentLinks: [
            { componentId: 'component-1', relationType: 'PRIMARY' },
            { componentId: 'missing-component', relationType: 'SHARED' },
          ],
        },
        'user-1',
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'Asset component links must reference existing application components',
      ),
    );
    expect(harness.findComponents).toHaveBeenCalled();
  });

  it('rejects creating an asset linked to an archived Application', async () => {
    const harness = makeHarness(1, ['component-archived']);

    await expect(
      harness.service.create(
        {
          name: 'New asset',
          type: 'SERVER',
          componentLinks: [
            { componentId: 'component-archived', relationType: 'SHARED' },
          ],
        },
        'user-1',
      ),
    ).rejects.toThrow(
      'Asset component links must reference active Applications.',
    );

    expect(harness.getCapturedCreate()).toBeUndefined();
  });

  it('rejects updating an asset to link an archived Application', async () => {
    const harness = makeHarness(1, ['component-archived']);

    await expect(
      harness.service.update(
        'asset-1',
        {
          componentLinks: [
            { componentId: 'component-archived', relationType: 'SHARED' },
          ],
        },
        'user-1',
      ),
    ).rejects.toThrow(
      'Asset component links must reference active Applications.',
    );

    expect(harness.getCapturedUpdate()).toBeUndefined();
  });

  it('maps legacy componentIds to one PRIMARY then SHARED links', async () => {
    const harness = makeHarness(2);

    await harness.service.update(
      'asset-1',
      { componentIds: ['component-1', 'component-2'] },
      'user-1',
    );

    expect(
      harness.componentLinkCreate.mock.calls.map(([args]) => args.data),
    ).toEqual([
      {
        assetId: 'asset-1',
        componentId: 'component-1',
        relationType: 'PRIMARY',
        responsibleParty: null,
      },
      {
        assetId: 'asset-1',
        componentId: 'component-2',
        relationType: 'SHARED',
        responsibleParty: null,
      },
    ]);
  });

  it('retains existing relationship metadata when an Asset edit resubmits the link', async () => {
    const harness = makeHarness(
      1,
      [],
      [
        {
          componentId: 'component-1',
          relationType: 'PRIMARY',
          responsibleParty: 'Platform Operations',
        },
      ],
    );

    await harness.service.update(
      'asset-1',
      {
        name: 'Renamed Asset',
        componentLinks: [
          { componentId: 'component-1', relationType: 'PRIMARY' },
        ],
      },
      'user-1',
    );

    expect(harness.componentLinkUpdate).toHaveBeenCalledWith({
      where: {
        componentId_assetId: {
          componentId: 'component-1',
          assetId: 'asset-1',
        },
      },
      data: {
        relationType: 'PRIMARY',
        responsibleParty: 'Platform Operations',
      },
    });
    expect(harness.componentLinkCreate).not.toHaveBeenCalled();
    expect(harness.componentLinkDeleteMany).toHaveBeenCalledWith({
      where: { assetId: 'asset-1', componentId: { notIn: ['component-1'] } },
    });
    expect(harness.getCapturedUpdate()?.data.componentLinks).toBeUndefined();
  });
});
