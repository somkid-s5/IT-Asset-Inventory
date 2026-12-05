import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { timingSafeEqual } from 'node:crypto';
import { AuditAction, Role } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CredentialsService } from '../credentials/credentials.service';
import { createAvatarSeed } from '../auth/avatar-seed';
import { DEMO_ROLE_USERNAME, isDemoMode } from './demo.config';
import { resetAndSeedDemoDatabase } from './demo-seed';

@Injectable()
export class DemoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly credentialsService: CredentialsService,
  ) {}

  assertDemoEnabled(): void {
    if (!isDemoMode()) {
      throw new NotFoundException();
    }
  }

  async getStatus() {
    this.assertDemoEnabled();
    const usersCount = await this.prisma.user.count({
      where: { deletedAt: null },
    });
    return {
      demoMode: true,
      seeded: usersCount >= 3,
      usersCount,
    };
  }

  async demoLogin(role: Role, ipAddress: string | null) {
    this.assertDemoEnabled();
    const username = DEMO_ROLE_USERNAME[role];
    if (!username) {
      throw new BadRequestException('Invalid demo role');
    }

    const user = await this.prisma.user.findUnique({
      where: { username },
    });

    if (!user || user.deletedAt) {
      throw new ServiceUnavailableException(
        'Demo accounts are not seeded yet. Trigger /api/demo/reset first.',
      );
    }

    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        action: AuditAction.LOGIN,
        ipAddress,
        details: JSON.stringify({
          username: user.username,
          displayName: user.displayName,
          role: user.role,
          source: 'demo-1-click',
        }),
      },
    });

    const access_token = this.jwtService.sign({
      sub: user.id,
      username: user.username,
      role: user.role,
      mustChangePassword: false,
      sv: user.sessionVersion,
    });

    return {
      access_token,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        avatarSeed: user.avatarSeed,
        avatarImage: user.avatarImage,
        role: user.role,
        mustChangePassword: false,
      },
    };
  }

  async demoRegister(input: {
    username: string;
    displayName: string;
    password: string;
    role?: 'EDITOR' | 'VIEWER';
  }) {
    this.assertDemoEnabled();

    const username = input.username.trim();
    const displayName = input.displayName.trim();
    const role: Role = input.role === 'VIEWER' ? Role.VIEWER : Role.EDITOR;

    const existing = await this.prisma.user.findUnique({
      where: { username },
    });
    if (existing) {
      throw new ConflictException('Username already exists');
    }

    const passwordHash = await bcrypt.hash(input.password, 10);
    const created = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          username,
          displayName,
          avatarSeed: createAvatarSeed(),
          email: null,
          passwordHash,
          role,
          mustChangePassword: false,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: AuditAction.CREATE_USER,
          targetId: user.id,
          details: JSON.stringify({
            username: user.username,
            displayName: user.displayName,
            role: user.role,
            source: 'demo-self-signup',
          }),
        },
      });
      return user;
    });

    const access_token = this.jwtService.sign({
      sub: created.id,
      username: created.username,
      role: created.role,
      mustChangePassword: false,
      sv: created.sessionVersion,
    });

    return {
      access_token,
      user: {
        id: created.id,
        username: created.username,
        displayName: created.displayName,
        avatarSeed: created.avatarSeed,
        avatarImage: created.avatarImage,
        role: created.role,
        mustChangePassword: false,
      },
    };
  }

  async resetDemo(providedSecret: string | undefined) {
    this.assertDemoEnabled();

    const expectedSecret = process.env.DEMO_RESET_SECRET;
    if (!expectedSecret) {
      throw new ServiceUnavailableException(
        'DEMO_RESET_SECRET is not configured.',
      );
    }

    const provided = providedSecret?.trim() || '';
    const bufA = Buffer.from(provided);
    const bufB = Buffer.from(expectedSecret);
    if (bufA.length === 0 || bufA.length !== bufB.length || !timingSafeEqual(bufA, bufB)) {
      throw new UnauthorizedException('Invalid demo reset secret.');
    }

    const counts = await resetAndSeedDemoDatabase(this.prisma, (plain) =>
      this.credentialsService.encrypt(plain),
    );

    return {
      ok: true,
      resetAt: new Date().toISOString(),
      counts,
    };
  }
}
