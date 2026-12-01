import { randomUUID } from 'node:crypto';
import {
  DatabaseStatus,
  PrismaClient,
  Role,
} from '../src/generated/prisma/client';
import { createPrismaAdapter } from '../src/prisma/prisma-adapter';
import { CredentialsService } from '../src/credentials/credentials.service';
import { DatabasesService } from '../src/databases/databases.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Database lifecycle (PostgreSQL)', () => {
  const prisma = new PrismaClient({ adapter: createPrismaAdapter() });
  const service = new DatabasesService(
    prisma as unknown as PrismaService,
    {} as CredentialsService,
  );
  let fixtureUserId: string | undefined;
  let fixtureDatabaseId: string | undefined;

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterEach(async () => {
    if (fixtureDatabaseId) {
      await prisma.auditLog.deleteMany({
        where: { targetId: fixtureDatabaseId },
      });
      await prisma.databaseInventory.deleteMany({
        where: { id: fixtureDatabaseId },
      });
      fixtureDatabaseId = undefined;
    }
    if (fixtureUserId) {
      await prisma.user.deleteMany({ where: { id: fixtureUserId } });
      fixtureUserId = undefined;
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('restores an unknown status as null and clears its archive marker', async () => {
    const suffix = randomUUID();
    const user = await prisma.user.create({
      data: {
        username: `database-lifecycle-${suffix}`,
        displayName: 'Database Lifecycle Fixture',
        avatarSeed: `database-lifecycle-${suffix}`,
        passwordHash: 'test-only-not-a-real-password-hash',
        role: Role.ADMIN,
      },
      select: { id: true },
    });
    fixtureUserId = user.id;

    const database = await prisma.databaseInventory.create({
      data: {
        name: `Unknown status fixture ${suffix}`,
        engine: 'PostgreSQL',
        status: null,
        createdByUserId: user.id,
      },
      select: { id: true },
    });
    fixtureDatabaseId = database.id;

    await service.remove(database.id, user.id);
    const archived = await prisma.databaseInventory.findUniqueOrThrow({
      where: { id: database.id },
      select: {
        status: true,
        statusBeforeArchive: true,
        statusWasUnknownBeforeArchive: true,
      },
    });
    expect(archived).toEqual({
      status: DatabaseStatus.ARCHIVED,
      statusBeforeArchive: null,
      statusWasUnknownBeforeArchive: true,
    });

    const restored = await service.restore(database.id, user.id);
    const persisted = await prisma.databaseInventory.findUniqueOrThrow({
      where: { id: database.id },
      select: {
        status: true,
        statusBeforeArchive: true,
        statusWasUnknownBeforeArchive: true,
      },
    });
    expect(restored.status).toBeNull();
    expect(persisted).toEqual({
      status: null,
      statusBeforeArchive: null,
      statusWasUnknownBeforeArchive: false,
    });
  }, 30_000);
});
