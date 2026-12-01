import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';
import { AuditAction, PrismaClient, Role } from '../src/generated/prisma/client';
import { AuthService } from '../src/auth/auth.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { createPrismaAdapter } from '../src/prisma/prisma-adapter';
import { PrismaService } from '../src/prisma/prisma.service';
import { UsersService } from '../src/users/users.service';

describe('Password change session invalidation (database)', () => {
  const prisma = new PrismaClient({ adapter: createPrismaAdapter() });
  const fixtureUserIds: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    if (fixtureUserIds.length) {
      await prisma.auditLog.deleteMany({
        where: {
          OR: [
            { userId: { in: fixtureUserIds } },
            { targetId: { in: fixtureUserIds } },
          ],
        },
      });
      await prisma.user.deleteMany({ where: { id: { in: fixtureUserIds } } });
    }
    await prisma.$disconnect();
  });

  async function createUser(username: string, password: string, role: Role) {
    const user = await prisma.user.create({
      data: {
        username,
        displayName: username,
        avatarSeed: username,
        passwordHash: await bcrypt.hash(password, 10),
        role,
      },
      select: { id: true, username: true, role: true, sessionVersion: true },
    });
    fixtureUserIds.push(user.id);
    return user;
  }

  function makeStrategy(secret: string) {
    return new JwtStrategy(
      prisma as unknown as PrismaService,
      { get: () => secret } as unknown as ConfigService,
    );
  }

  async function assertSessionAccepted(
    jwtService: JwtService,
    strategy: JwtStrategy,
    token: string,
  ) {
    const payload = await jwtService.verifyAsync<{
      sub: string;
      username: string;
      role: string;
      sv: number;
    }>(token);
    return strategy.validate(
      { cookies: {}, headers: { authorization: `Bearer ${token}` } },
      payload,
    );
  }

  it('revokes old sessions after self-service password change and accepts the replacement session', async () => {
    const suffix = randomUUID();
    const username = `self-password-${suffix}`;
    const oldPassword = `OldPassword-${suffix}-Aa1!`;
    const newPassword = `NewPassword-${suffix}-Bb2!`;
    const user = await createUser(username, oldPassword, Role.EDITOR);
    const secret = `self-password-session-${suffix}`;
    const jwtService = new JwtService({ secret });
    const authService = new AuthService(
      prisma as unknown as PrismaService,
      jwtService,
    );
    const strategy = makeStrategy(secret);

    const oldLogin = await authService.login({ username, password: oldPassword });
    await expect(
      assertSessionAccepted(jwtService, strategy, oldLogin.access_token),
    ).resolves.toMatchObject({ id: user.id, sessionVersion: user.sessionVersion });

    const changed = await authService.changePassword(
      user.id,
      oldPassword,
      newPassword,
    );

    await expect(
      assertSessionAccepted(jwtService, strategy, oldLogin.access_token),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      assertSessionAccepted(jwtService, strategy, changed.access_token),
    ).resolves.toMatchObject({
      id: user.id,
      sessionVersion: user.sessionVersion + 1,
    });
    await expect(
      prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).resolves.toMatchObject({
      mustChangePassword: false,
      sessionVersion: user.sessionVersion + 1,
    });
    await expect(
      prisma.auditLog.findFirst({
        where: {
          userId: user.id,
          targetId: user.id,
          action: AuditAction.CHANGE_OWN_PASSWORD,
        },
      }),
    ).resolves.not.toBeNull();
  }, 30_000);

  it('revokes old sessions after an Admin resets a user password', async () => {
    const suffix = randomUUID();
    const admin = await createUser(
      `reset-admin-${suffix}`,
      `AdminPassword-${suffix}-Aa1!`,
      Role.ADMIN,
    );
    const username = `reset-target-${suffix}`;
    const oldPassword = `OldReset-${suffix}-Aa1!`;
    const newPassword = `NewReset-${suffix}-Bb2!`;
    const target = await createUser(username, oldPassword, Role.VIEWER);
    const secret = `admin-password-session-${suffix}`;
    const jwtService = new JwtService({ secret });
    const authService = new AuthService(
      prisma as unknown as PrismaService,
      jwtService,
    );
    const strategy = makeStrategy(secret);
    const oldLogin = await authService.login({ username, password: oldPassword });

    await new UsersService(prisma as unknown as PrismaService).resetPassword(
      target.id,
      newPassword,
      admin.id,
    );

    await expect(
      assertSessionAccepted(jwtService, strategy, oldLogin.access_token),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      authService.login({ username, password: oldPassword }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    const newLogin = await authService.login({ username, password: newPassword });
    await expect(
      assertSessionAccepted(jwtService, strategy, newLogin.access_token),
    ).resolves.toMatchObject({
      id: target.id,
      sessionVersion: target.sessionVersion + 1,
    });
  }, 30_000);
});
