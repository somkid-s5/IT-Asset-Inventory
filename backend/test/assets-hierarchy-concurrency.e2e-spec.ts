import { randomUUID } from 'node:crypto';
import { AuditAction, PrismaClient, Role } from '../src/generated/prisma/client';
import { createPrismaAdapter } from '../src/prisma/prisma-adapter';
import { CredentialsService } from '../src/credentials/credentials.service';
import { AssetsService } from '../src/assets/assets.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Asset hierarchy concurrency (PostgreSQL)', () => {
  const prisma = new PrismaClient({ adapter: createPrismaAdapter() });
  const service = new AssetsService(
    prisma as unknown as PrismaService,
    {} as CredentialsService,
  );
  let fixtureUserId: string | undefined;
  let fixtureAssetIds: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterEach(async () => {
    if (fixtureAssetIds.length) {
      await prisma.asset.updateMany({
        where: { id: { in: fixtureAssetIds } },
        data: { parentId: null },
      });
      await prisma.auditLog.deleteMany({
        where: { targetId: { in: fixtureAssetIds } },
      });
      await prisma.asset.deleteMany({
        where: { id: { in: fixtureAssetIds } },
      });
      fixtureAssetIds = [];
    }
    if (fixtureUserId) {
      await prisma.user.deleteMany({ where: { id: fixtureUserId } });
      fixtureUserId = undefined;
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('allows only one side of competing reparent operations and audits only the commit', async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({
      data: {
        username: `hierarchy-race-${suffix}`,
        displayName: 'Hierarchy Race Fixture',
        avatarSeed: `hierarchy-race-${suffix}`,
        passwordHash: 'test-only-not-a-real-password-hash',
        role: Role.ADMIN,
      },
      select: { id: true },
    });
    fixtureUserId = user.id;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const left = await prisma.asset.create({
        data: {
          assetId: `HIERARCHY-LEFT-${suffix}-${attempt}`,
          name: `Hierarchy Left ${attempt}`,
          type: 'SERVER',
          createdByUserId: user.id,
        },
        select: { id: true },
      });
      fixtureAssetIds.push(left.id);
      const right = await prisma.asset.create({
        data: {
          assetId: `HIERARCHY-RIGHT-${suffix}-${attempt}`,
          name: `Hierarchy Right ${attempt}`,
          type: 'SERVER',
          createdByUserId: user.id,
        },
        select: { id: true },
      });
      fixtureAssetIds.push(right.id);

      const outcomes = await Promise.allSettled([
        service.update(left.id, { parentId: right.id }, user.id),
        service.update(right.id, { parentId: left.id }, user.id),
      ]);

      expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(outcomes.filter((result) => result.status === 'rejected')).toHaveLength(1);
      const committedUpdateIndex = outcomes.findIndex(
        (result) => result.status === 'fulfilled',
      );
      const committedAssetId = committedUpdateIndex === 0 ? left.id : right.id;

      const [persistedLeft, persistedRight] = await Promise.all([
        prisma.asset.findUniqueOrThrow({
          where: { id: left.id },
          select: { parentId: true },
        }),
        prisma.asset.findUniqueOrThrow({
          where: { id: right.id },
          select: { parentId: true },
        }),
      ]);
      expect(
        [persistedLeft.parentId, persistedRight.parentId].filter(Boolean),
      ).toHaveLength(1);
      expect(persistedLeft.parentId === right.id && persistedRight.parentId === left.id).toBe(false);
      expect(
        committedAssetId === left.id ? persistedLeft.parentId : persistedRight.parentId,
      ).toBe(committedAssetId === left.id ? right.id : left.id);
      expect(
        committedAssetId === left.id ? persistedRight.parentId : persistedLeft.parentId,
      ).toBeNull();

      const updateAudits = await prisma.auditLog.findMany({
        where: {
          targetId: { in: [left.id, right.id] },
          action: AuditAction.UPDATE_ASSET,
        },
        select: { targetId: true },
      });
      expect(updateAudits).toHaveLength(1);
      expect(updateAudits[0].targetId).toBe(committedAssetId);
    }
  }, 60_000);
});
