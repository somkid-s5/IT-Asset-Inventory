import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient, Role } from '../src/generated/prisma/client';
import { createPrismaAdapter } from '../src/prisma/prisma-adapter';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/prisma/prisma.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { UsersService } from '../src/users/users.service';

describe('UsersService concurrent administrator safeguards (database)', () => {
  const prisma = new PrismaClient({ adapter: createPrismaAdapter() });
  let fixtureUserIds: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    if (fixtureUserIds.length) {
      await prisma.auditLog.deleteMany({
        where: { userId: { in: fixtureUserIds } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: fixtureUserIds } },
      });
    }
    await prisma.$disconnect();
  });

  it('serializes competing demotion and deletion so one active administrator remains', async () => {
    const suffix = randomUUID();
    const [firstAdmin, secondAdmin, actor] = await Promise.all([
      prisma.user.create({
        data: {
          username: `concurrent-admin-a-${suffix}`,
          displayName: 'Concurrent Admin A',
          avatarSeed: `admin-a-${suffix}`,
          passwordHash: 'test-only-hash',
          role: Role.ADMIN,
        },
        select: { id: true },
      }),
      prisma.user.create({
        data: {
          username: `concurrent-admin-b-${suffix}`,
          displayName: 'Concurrent Admin B',
          avatarSeed: `admin-b-${suffix}`,
          passwordHash: 'test-only-hash',
          role: Role.ADMIN,
        },
        select: { id: true },
      }),
      prisma.user.create({
        data: {
          username: `concurrent-actor-${suffix}`,
          displayName: 'Concurrent Actor',
          avatarSeed: `actor-${suffix}`,
          passwordHash: 'test-only-hash',
          role: Role.EDITOR,
        },
        select: { id: true },
      }),
    ]);
    fixtureUserIds = [firstAdmin.id, secondAdmin.id, actor.id];
    const service = new UsersService(prisma as unknown as PrismaService);

    const results = await Promise.allSettled([
      service.updateRole(firstAdmin.id, Role.EDITOR, actor.id),
      service.remove(secondAdmin.id, actor.id),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    await expect(
      prisma.user.count({
        where: {
          id: { in: [firstAdmin.id, secondAdmin.id] },
          role: Role.ADMIN,
          deletedAt: null,
        },
      }),
    ).resolves.toBe(1);
  }, 30_000);

  it('rejects an existing session after an administrator changes that user’s role', async () => {
    const suffix = randomUUID();
    const [admin, editor] = await Promise.all([
      prisma.user.create({
        data: {
          username: 'role-change-admin-' + suffix,
          displayName: 'Role Change Admin',
          avatarSeed: 'role-change-admin-' + suffix,
          passwordHash: 'test-only-hash',
          role: Role.ADMIN,
        },
        select: { id: true },
      }),
      prisma.user.create({
        data: {
          username: 'role-change-editor-' + suffix,
          displayName: 'Role Change Editor',
          avatarSeed: 'role-change-editor-' + suffix,
          passwordHash: 'test-only-hash',
          role: Role.EDITOR,
        },
        select: { id: true, username: true, sessionVersion: true },
      }),
    ]);
    fixtureUserIds = [...fixtureUserIds, admin.id, editor.id];

    const signingSecret = 'test-session-version-' + suffix;
    const jwtService = new JwtService({ secret: signingSecret });
    const oldToken = jwtService.sign({
      sub: editor.id,
      username: editor.username,
      role: Role.EDITOR,
      sv: editor.sessionVersion,
    });
    const verifiedOldPayload = await jwtService.verifyAsync<{
      sub: string;
      username: string;
      role: Role;
      sv: number;
    }>(oldToken);

    const usersService = new UsersService(prisma as unknown as PrismaService);
    await usersService.updateRole(editor.id, Role.VIEWER, admin.id);

    const strategy = new JwtStrategy(
      prisma as unknown as PrismaService,
      { get: () => signingSecret } as unknown as ConfigService,
    );
    const request = {
      cookies: {},
      headers: { authorization: 'Bearer ' + oldToken },
    };

    await expect(
      strategy.validate(request, verifiedOldPayload),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      prisma.user.findUniqueOrThrow({ where: { id: editor.id } }),
    ).resolves.toMatchObject({
      role: Role.VIEWER,
      sessionVersion: editor.sessionVersion + 1,
    });
  }, 30_000);
});
