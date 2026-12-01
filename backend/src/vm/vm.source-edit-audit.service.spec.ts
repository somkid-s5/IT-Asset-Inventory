/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/unbound-method */

import {
  AuditAction,
  VmSourceStatus,
  type VmVCenterSource,
} from '../generated/prisma/client';
import { CredentialsService } from '../credentials/credentials.service';
import { PrismaService } from '../prisma/prisma.service';
import { VmService } from './vm.service';
import { installPrismaTransactionTestSupport } from '../../test/prisma-transaction-test-support';

const source: VmVCenterSource = {
  id: 'source-1',
  name: 'production-vcenter',
  endpoint: 'https://vcenter.example.local',
  version: '8.0',
  username: 'svc-vcenter',
  encryptedPassword: 'encrypted-secret',
  syncInterval: 15,
  status: VmSourceStatus.HEALTHY,
  syncGeneration: 0,
  lastSyncError: null,
  lastSyncAt: new Date('2026-09-08T00:00:00Z'),
  notes: 'Production source',
  createdByUserId: 'admin-1',
  createdAt: new Date('2026-09-01T00:00:00Z'),
  updatedAt: new Date('2026-09-08T00:00:00Z'),
};
const sourceWithCounts = {
  ...source,
  _count: { discoveries: 3, inventories: 5 },
};

function createHarness() {
  const prisma = {
    vmVCenterSource: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      findUniqueOrThrow: jest.fn().mockResolvedValue(sourceWithCounts),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    auditLog: {
      create: jest.fn(),
    },
  } as unknown as PrismaService;
  installPrismaTransactionTestSupport(prisma);
  const credentials = {
    encrypt: jest.fn((value: string) => `encrypted:${value}`),
    decrypt: jest.fn(() => 'existing-password'),
  } as unknown as CredentialsService;

  return {
    prisma,
    credentials,
    service: new VmService(prisma, credentials),
  };
}

function stubConnection(service: VmService) {
  jest
    .spyOn(service as never, 'authenticateVcenter' as never)
    .mockResolvedValue({
      apiFamily: 'api',
      baseUrl: new URL('https://vcenter.example.local'),
      sessionId: 'session-1',
    } as never);
  jest
    .spyOn(service as never, 'getVcenterVersion' as never)
    .mockResolvedValue('8.0' as never);
}

describe('vCenter source edit and audit contract', () => {
  it('projects credential availability without returning a password or encrypted secret', async () => {
    const { prisma, service } = createHarness();
    (prisma.vmVCenterSource.findMany as jest.Mock).mockResolvedValue([
      sourceWithCounts,
    ]);

    const [result] = await service.findSources();

    expect(result).toMatchObject({ hasCredential: true, vmCount: 8 });
    expect(result).not.toHaveProperty('password');
    expect(result).not.toHaveProperty('encryptedPassword');
  });

  it('saves metadata-only edits without decrypting or re-testing existing credentials', async () => {
    const { prisma, credentials, service } = createHarness();
    const authenticate = jest.spyOn(
      service as never,
      'authenticateVcenter' as never,
    );
    const getVersion = jest.spyOn(
      service as never,
      'getVcenterVersion' as never,
    );
    (prisma.vmVCenterSource.findUnique as jest.Mock).mockResolvedValue(source);
    (prisma.vmVCenterSource.findUniqueOrThrow as jest.Mock).mockResolvedValue({
      ...sourceWithCounts,
      name: 'renamed-vcenter',
      notes: 'Updated operational notes',
    });

    await service.updateSource(
      source.id,
      {
        name: 'renamed-vcenter',
        endpoint: source.endpoint,
        syncInterval: '30 min',
        notes: 'Updated operational notes',
      },
      'admin-1',
    );

    expect(authenticate).not.toHaveBeenCalled();
    expect(getVersion).not.toHaveBeenCalled();
    expect(credentials.decrypt).not.toHaveBeenCalled();
    expect(prisma.vmVCenterSource.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: source.id, status: { not: VmSourceStatus.ARCHIVED } },
        data: expect.objectContaining({
          name: 'renamed-vcenter',
          syncInterval: 30,
          notes: 'Updated operational notes',
        }),
      }),
    );
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: AuditAction.UPDATE_SOURCE }),
      }),
    );
  });

  it('keeps a legacy sync interval when a metadata update omits it', async () => {
    const { prisma, service } = createHarness();
    (prisma.vmVCenterSource.findUnique as jest.Mock).mockResolvedValue(source);
    (prisma.vmVCenterSource.findUniqueOrThrow as jest.Mock).mockResolvedValue(
      sourceWithCounts,
    );

    await service.updateSource(
      source.id,
      {
        name: source.name,
        endpoint: source.endpoint,
        notes: 'Manual sync only',
      },
      'admin-1',
    );

    expect(prisma.vmVCenterSource.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ notes: 'Manual sync only' }),
      }),
    );
    const updateCalls = (
      prisma.vmVCenterSource.updateMany as jest.Mock<
        Promise<unknown>,
        [{ data: Record<string, unknown> }]
      >
    ).mock.calls;
    const update = updateCalls[0]?.[0];
    expect(update?.data).not.toHaveProperty('syncInterval');
  });

  it('requires a successful connection test when endpoint or credentials change and preserves blank password', async () => {
    const { prisma, credentials, service } = createHarness();
    stubConnection(service);
    (prisma.vmVCenterSource.findUnique as jest.Mock).mockResolvedValue(source);
    (prisma.vmVCenterSource.findUniqueOrThrow as jest.Mock).mockResolvedValue({
      ...sourceWithCounts,
      endpoint: 'https://vcenter-new.example.local',
    });

    await service.updateSource(
      source.id,
      {
        name: source.name,
        endpoint: 'https://vcenter-new.example.local',
        syncInterval: '15 min',
        notes: source.notes ?? undefined,
      },
      'admin-1',
    );

    expect(
      (service as never as { authenticateVcenter: jest.Mock })
        .authenticateVcenter,
    ).toHaveBeenCalledWith(
      'https://vcenter-new.example.local',
      source.username,
      'existing-password',
    );
    expect(credentials.decrypt).toHaveBeenCalledWith(source.encryptedPassword);
    expect(prisma.vmVCenterSource.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({
          encryptedPassword: expect.anything(),
        }),
      }),
    );
  });

  it('records source lifecycle actions with explicit audit taxonomy', async () => {
    const createHarnessResult = createHarness();
    stubConnection(createHarnessResult.service);
    (
      createHarnessResult.prisma.vmVCenterSource.create as jest.Mock
    ).mockResolvedValue({
      ...sourceWithCounts,
      id: 'source-created',
    });

    await createHarnessResult.service.createSource(
      {
        name: 'new-vcenter',
        endpoint: source.endpoint,
        username: source.username ?? undefined,
        password: 'new-password',
      },
      'admin-1',
    );
    expect(createHarnessResult.prisma.vmVCenterSource.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ syncInterval: 15 }),
      }),
    );
    expect(createHarnessResult.prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: AuditAction.CREATE_SOURCE }),
      }),
    );

    const archiveHarness = createHarness();
    (
      archiveHarness.prisma.vmVCenterSource.findUnique as jest.Mock
    ).mockResolvedValue(source);
    await archiveHarness.service.archiveSource(source.id, 'admin-1');
    expect(archiveHarness.prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: AuditAction.ARCHIVE_SOURCE }),
      }),
    );

    const restoreHarness = createHarness();
    (
      restoreHarness.prisma.vmVCenterSource.findUnique as jest.Mock
    ).mockResolvedValue({ ...source, status: VmSourceStatus.ARCHIVED });
    await restoreHarness.service.restoreSource(source.id, 'admin-1');
    expect(restoreHarness.prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: AuditAction.RESTORE_SOURCE }),
      }),
    );
  });
});
