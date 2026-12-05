import { AuditAction } from '../generated/prisma/client';
import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  ConflictException,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { isProtectedDemoUsername } from '../demo/demo.config';
import { JwtService } from '@nestjs/jwt';
import { createHash } from 'node:crypto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { createAvatarSeed } from './avatar-seed';

@Injectable()
export class AuthService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AuthService.name);
  private cleanupTimer?: NodeJS.Timeout;
  private readonly cleanupTasks = new Set<Promise<void>>();

  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
  ) {}

  onModuleInit() {
    this.cleanupTimer = setInterval(() => {
      this.startRevocationCleanup();
    }, 60 * 60 * 1000);
    this.cleanupTimer.unref();
    this.startRevocationCleanup();
  }

  async onModuleDestroy() {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    await Promise.all(this.cleanupTasks);
  }

  private startRevocationCleanup() {
    const task = this.purgeExpiredRevocations();
    this.cleanupTasks.add(task);
    void task.finally(() => this.cleanupTasks.delete(task));
  }

  private async purgeExpiredRevocations() {
    try {
      await this.prisma.tokenBlocklist.deleteMany({
        where: { expiresAt: { lte: new Date() } },
      });
    } catch (error) {
      this.logger.warn(`Unable to purge expired token revocations: ${String(error)}`);
    }
  }

  async getUserCount() {
    return this.prisma.user.count();
  }

  async register(registerDto: RegisterDto, bootstrapOnly = false) {
    const { username, displayName, password } = registerDto;

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);
    const user = await this.prisma.$transaction(async (tx) => {
      // Serializes the bootstrap decision so two first registrations cannot
      // both receive ADMIN. The key is a fixed application-level lock ID.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(812734)`;
      const existingUser = await tx.user.findUnique({ where: { username } });
      if (existingUser) throw new ConflictException('Username already exists');

      const userCount = await tx.user.count();
      if (bootstrapOnly && userCount > 0) {
        throw new ConflictException('Bootstrap has already been completed.');
      }
      const created = await tx.user.create({
        data: {
          username,
          displayName,
          avatarSeed: createAvatarSeed(),
          email: null,
          passwordHash,
          role: userCount === 0 ? 'ADMIN' : 'VIEWER',
          mustChangePassword: bootstrapOnly,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: created.id,
          action: AuditAction.CREATE_USER,
          targetId: created.id,
          details: JSON.stringify({
            username: created.username,
            displayName: created.displayName,
            role: created.role,
            source: bootstrapOnly ? 'bootstrap' : 'admin-user-management',
          }),
        },
      });
      return created;
    });

    return {
      access_token: this.jwtService.sign({
        sub: user.id,
        username: user.username,
        role: user.role,
        mustChangePassword: user.mustChangePassword,
        sv: user.sessionVersion,
      }),
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        avatarSeed: user.avatarSeed,
        avatarImage: user.avatarImage,
        role: user.role,
        mustChangePassword: user.mustChangePassword,
        sv: user.sessionVersion,
      },
    };
  }

  async login(loginDto: LoginDto, ipAddress: string | null = null) {
    const { username, password } = loginDto;

    const user = await this.prisma.user.findUnique({
      where: { username },
    });

    if (!user || user.deletedAt) {
      // Log failed login attempt for non-existent or deleted user
      await this.prisma.auditLog.create({
        data: {
          userId: null,
          action: AuditAction.LOGIN_FAILED,
          ipAddress,
          details: JSON.stringify({
            username,
            reason: user ? 'User deactivated' : 'User not found',
          }),
        },
      });
      throw new UnauthorizedException('Invalid credentials');
    }

    const isPasswordValid = await bcrypt.compare(password, user.passwordHash);

    if (!isPasswordValid) {
      // Log failed login attempt for existing user
      await this.prisma.auditLog.create({
        data: {
          userId: user.id,
          action: AuditAction.LOGIN_FAILED,
          ipAddress,
          details: JSON.stringify({
            username: user.username,
            reason: 'Incorrect password',
          }),
        },
      });
      throw new UnauthorizedException('Invalid credentials');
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
        }),
      },
    });

    return {
      access_token: this.jwtService.sign({
        sub: user.id,
        username: user.username,
        role: user.role,
        mustChangePassword: user.mustChangePassword,
        sv: user.sessionVersion,
      }),
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        avatarSeed: user.avatarSeed,
        avatarImage: user.avatarImage,
        role: user.role,
        mustChangePassword: user.mustChangePassword,
      },
    };
  }

  async verifyCurrentPassword(userId: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (
      !user ||
      user.deletedAt ||
      !(await bcrypt.compare(password, user.passwordHash))
    ) {
      throw new UnauthorizedException('Current password is invalid');
    }
    return true;
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    if (isProtectedDemoUsername(user.username)) {
      throw new BadRequestException(
        'Password changes are disabled for core demo accounts in Demo Mode.',
      );
    }

    return {
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        avatarSeed: user.avatarSeed,
        avatarImage: user.avatarImage,
        role: user.role,
        mustChangePassword: user.mustChangePassword,
      },
    };
  }

  async updateProfile(
    userId: string,
    displayName?: string,
    avatarSeed?: string,
    avatarImage?: string | null,
  ) {
    if (avatarImage) {
      if (!avatarImage.startsWith('data:image/')) {
        throw new ConflictException('Avatar image format is invalid');
      }
      if (
        avatarImage.startsWith('data:image/svg+xml') ||
        avatarImage.includes('image/svg+xml') ||
        avatarImage.toLowerCase().includes('<svg')
      ) {
        throw new ConflictException(
          'SVG avatars are not allowed for security reasons',
        );
      }
    }

    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(displayName ? { displayName } : {}),
        ...(avatarSeed ? { avatarSeed } : {}),
        ...(avatarImage !== undefined ? { avatarImage } : {}),
      },
    });

    return {
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        avatarSeed: user.avatarSeed,
        avatarImage: user.avatarImage,
        role: user.role,
        mustChangePassword: user.mustChangePassword,
      },
    };
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    if (isProtectedDemoUsername(user.username)) {
      throw new BadRequestException(
        'Password changes are disabled for core demo accounts in Demo Mode.',
      );
    }

    const isPasswordValid = await bcrypt.compare(
      currentPassword,
      user.passwordHash,
    );

    if (!isPasswordValid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);

    const updatedUser = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.user.updateMany({
        where: {
          id: userId,
          deletedAt: null,
          passwordHash: user.passwordHash,
        },
        data: {
          passwordHash,
          mustChangePassword: false,
          sessionVersion: { increment: 1 },
        },
      });
      if (changed.count !== 1) {
        throw new UnauthorizedException(
          'Password changed in another session. Sign in again.',
        );
      }
      const current = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.CHANGE_OWN_PASSWORD,
          targetId: userId,
          details: JSON.stringify({ source: 'self-service' }),
        },
      });
      return current;
    });

    return {
      success: true,
      access_token: this.jwtService.sign({
        sub: updatedUser.id,
        username: updatedUser.username,
        role: updatedUser.role,
        mustChangePassword: updatedUser.mustChangePassword,
        sv: updatedUser.sessionVersion,
      }),
    };
  }

  async logout(token: string) {
    try {
      const verified = await this.jwtService.verifyAsync<{ exp?: number }>(
        token,
      );
      if (!verified.exp || verified.exp * 1000 <= Date.now()) return;
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const expiresAt = new Date(verified.exp * 1000);

      await this.prisma.tokenBlocklist.upsert({
        where: { tokenHash },
        create: { tokenHash, expiresAt },
        update: {},
      });
      await this.purgeExpiredRevocations();
    } catch (err) {
      if (
        err instanceof Error &&
        (err.name === 'JsonWebTokenError' ||
          err.name === 'TokenExpiredError' ||
          err.name === 'NotBeforeError')
      ) {
        return;
      }
      throw err;
    }
  }
}
