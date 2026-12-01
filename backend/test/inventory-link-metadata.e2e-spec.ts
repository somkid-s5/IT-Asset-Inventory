import { randomUUID } from 'node:crypto';
import {
  ApplicationEnvironmentName,
  ApplicationStatus,
  AssetType,
  AuditAction,
  PrismaClient,
  Role,
  VmCriticality,
  VmDiscoveryState,
  VmEnvironment,
  VmLifecycleState,
  VmPowerState,
} from '../src/generated/prisma/client';
import { createPrismaAdapter } from '../src/prisma/prisma-adapter';
import { AssetsService } from '../src/assets/assets.service';
import { CredentialsService } from '../src/credentials/credentials.service';
import { DatabasesService } from '../src/databases/databases.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { VmService } from '../src/vm/vm.service';

describe('Inventory relationship metadata and lifecycle audit (PostgreSQL)', () => {
  const prisma = new PrismaClient({ adapter: createPrismaAdapter() });
  const servicePrisma = prisma as unknown as PrismaService;
  const assetsService = new AssetsService(
    servicePrisma,
    {} as CredentialsService,
  );
  const databasesService = new DatabasesService(
    servicePrisma,
    {} as CredentialsService,
  );
  const vmService = new VmService(servicePrisma, {} as CredentialsService);
  let fixtureUserId: string | undefined;
  let fixtureApplicationId: string | undefined;
  let fixtureAssetId: string | undefined;
  let fixtureDatabaseId: string | undefined;
  let fixtureVmId: string | undefined;

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterEach(async () => {
    const targetIds = [fixtureAssetId, fixtureDatabaseId, fixtureVmId].filter(
      (id): id is string => Boolean(id),
    );
    if (targetIds.length) {
      await prisma.auditLog.deleteMany({
        where: { targetId: { in: targetIds } },
      });
    }
    if (fixtureAssetId) {
      await prisma.asset.deleteMany({ where: { id: fixtureAssetId } });
      fixtureAssetId = undefined;
    }
    if (fixtureDatabaseId) {
      await prisma.databaseInventory.deleteMany({
        where: { id: fixtureDatabaseId },
      });
      fixtureDatabaseId = undefined;
    }
    if (fixtureVmId) {
      await prisma.vmInventory.deleteMany({ where: { id: fixtureVmId } });
      fixtureVmId = undefined;
    }
    if (fixtureApplicationId) {
      await prisma.application.deleteMany({
        where: { id: fixtureApplicationId },
      });
      fixtureApplicationId = undefined;
    }
    if (fixtureUserId) {
      await prisma.user.deleteMany({ where: { id: fixtureUserId } });
      fixtureUserId = undefined;
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('preserves Asset and VM relationship rows and metadata through edits, then audits archive and restore', async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({
      data: {
        username: `link-metadata-${suffix}`,
        displayName: 'Relationship Metadata Fixture',
        avatarSeed: `link-metadata-${suffix}`,
        passwordHash: 'test-only-not-a-real-password-hash',
        role: Role.ADMIN,
      },
      select: { id: true },
    });
    fixtureUserId = user.id;

    const application = await prisma.application.create({
      data: {
        name: `Relationship Metadata ${suffix}`,
        status: ApplicationStatus.ACTIVE,
        createdByUserId: user.id,
        environments: {
          create: {
            name: ApplicationEnvironmentName.PROD,
            components: { create: { name: 'API' } },
          },
        },
      },
      select: {
        id: true,
        environments: { select: { components: { select: { id: true } } } },
      },
    });
    fixtureApplicationId = application.id;
    const componentId = application.environments[0].components[0].id;

    const asset = await prisma.asset.create({
      data: {
        name: `Linked Asset ${suffix}`,
        type: AssetType.SERVER,
        createdByUserId: user.id,
      },
      select: { id: true },
    });
    fixtureAssetId = asset.id;
    const assetLink = await prisma.applicationComponentAsset.create({
      data: {
        componentId,
        assetId: asset.id,
        relationType: 'PRIMARY',
        responsibleParty: 'Platform Operations',
      },
      select: { id: true, createdAt: true },
    });

    const updatedAsset = await assetsService.update(
      asset.id,
      {
        name: `Renamed Linked Asset ${suffix}`,
        componentLinks: [{ componentId, relationType: 'PRIMARY' }],
      },
      user.id,
    );
    const persistedAssetLink = updatedAsset.componentLinks[0];
    expect(persistedAssetLink).toMatchObject({
      id: assetLink.id,
      componentId,
      relationType: 'PRIMARY',
      responsibleParty: 'Platform Operations',
      createdAt: assetLink.createdAt,
    });

    const vm = await prisma.vmInventory.create({
      data: {
        name: `Linked VM ${suffix}`,
        systemName: `linked-vm-${suffix}`,
        moid: `moid-${suffix}`,
        environment: VmEnvironment.PROD,
        cluster: 'acceptance-cluster',
        clusterResolution: 'RESOLVED',
        host: 'acceptance-esxi.local',
        hostResolution: 'RESOLVED',
        guestOs: 'Ubuntu Linux 64-bit',
        primaryIp: '10.40.0.5',
        cpuCores: 4,
        memoryGb: 16,
        storageGb: 100,
        networkLabel: 'PROD',
        powerState: VmPowerState.RUNNING,
        lifecycleState: VmLifecycleState.ACTIVE,
        discoveryState: VmDiscoveryState.READY_TO_PROMOTE,
        syncState: 'Synced',
        owner: 'Platform Operations',
        businessUnit: 'Infrastructure',
        slaTier: 'Gold',
        serviceRole: 'Application Server',
        criticality: VmCriticality.STANDARD,
        description: 'PostgreSQL-backed relationship fixture',
        tags: [],
        lastSyncAt: new Date('2026-11-01T00:00:00Z'),
        syncedFields: [],
        managedFields: [],
        notes: '',
        createdByUserId: user.id,
      },
      select: { id: true },
    });
    fixtureVmId = vm.id;
    const vmLink = await prisma.applicationComponentVm.create({
      data: {
        componentId,
        vmId: vm.id,
        relationType: 'PRIMARY',
        responsibleParty: 'Virtualization Operations',
      },
      select: { id: true, createdAt: true },
    });

    await vmService.updateInventory(
      vm.id,
      {
        owner: 'Compute Operations',
        componentLinks: [{ componentId, relationType: 'PRIMARY' }],
      },
      user.id,
    );
    await expect(vmService.findInventoryById(vm.id)).resolves.toMatchObject({
      owner: 'Compute Operations',
      components: [
        {
          id: componentId,
          relationType: 'PRIMARY',
          responsibleParty: 'Virtualization Operations',
        },
      ],
    });
    await expect(
      prisma.applicationComponentVm.findUniqueOrThrow({
        where: { componentId_vmId: { componentId, vmId: vm.id } },
        select: { id: true, createdAt: true, responsibleParty: true },
      }),
    ).resolves.toEqual({
      ...vmLink,
      responsibleParty: 'Virtualization Operations',
    });

    const database = await prisma.databaseInventory.create({
      data: {
        name: `Lifecycle Database ${suffix}`,
        engine: 'PostgreSQL',
        createdByUserId: user.id,
      },
      select: { id: true },
    });
    fixtureDatabaseId = database.id;

    await assetsService.remove(asset.id, user.id);
    await assetsService.restore(asset.id, user.id);
    await databasesService.remove(database.id, user.id);
    await databasesService.restore(database.id, user.id);
    await vmService.archiveInventory(vm.id, user.id);
    await vmService.restoreInventory(vm.id, user.id);

    const lifecycleEvents = await prisma.auditLog.findMany({
      where: { targetId: { in: [asset.id, database.id, vm.id] } },
      select: { targetId: true, action: true },
    });
    expect(lifecycleEvents).toEqual(
      expect.arrayContaining([
        { targetId: asset.id, action: AuditAction.ARCHIVE_ASSET },
        { targetId: asset.id, action: AuditAction.RESTORE_ASSET },
        { targetId: database.id, action: AuditAction.ARCHIVE_DATABASE },
        { targetId: database.id, action: AuditAction.RESTORE_DATABASE },
        { targetId: vm.id, action: AuditAction.ARCHIVE_VM },
        { targetId: vm.id, action: AuditAction.RESTORE_VM },
      ]),
    );
  }, 30_000);
});
