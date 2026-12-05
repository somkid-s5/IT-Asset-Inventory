import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, Role } from '../generated/prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { createAvatarSeed } from '../auth/avatar-seed';
import { isProtectedDemoUsername } from '../demo/demo.config';

const ACTIVE_ADMIN_LOCK_KEY = 23_819_470_231n;

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(
    page = 1,
    limit = 20,
    query?: string,
    role?: Role,
  ) {
    const safePage = Math.max(1, Math.floor(page || 1));
    const safeLimit = Math.min(Math.max(1, Math.floor(limit || 20)), 100);
    const q = query?.trim();
    const where = {
      deletedAt: null,
      ...(role ? { role } : {}),
      ...(q
        ? {
            OR: [
              { displayName: { contains: q, mode: 'insensitive' as const } },
              { username: { contains: q, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const [users, total, counts] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: [{ displayName: 'asc' }, { username: 'asc' }, { id: 'asc' }],
        select: {
        id: true,
        username: true,
        displayName: true,
        avatarSeed: true,
        avatarImage: true,
        role: true,
        createdAt: true,
        updatedAt: true,
        },
      }),
      this.prisma.user.count({ where }),
      this.prisma.user.groupBy({
        by: ['role'],
        where: { deletedAt: null },
        _count: { _all: true },
      }),
    ]);
    const roleCounts = {
      ALL: counts.reduce((sum, item) => sum + item._count._all, 0),
      ADMIN: counts.find((item) => item.role === Role.ADMIN)?._count._all ?? 0,
      EDITOR: counts.find((item) => item.role === Role.EDITOR)?._count._all ?? 0,
      VIEWER: counts.find((item) => item.role === Role.VIEWER)?._count._all ?? 0,
    };
    return {
      data: users,
      total,
      roleCounts,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(total / safeLimit),
    };
  }

  async create(createUserDto: CreateUserDto, actorUserId: string) {
    const existingUser = await this.prisma.user.findUnique({
      where: { username: createUserDto.username },
    });

    if (existingUser) {
      throw new ConflictException('Username already exists');
    }

    const passwordHash = await bcrypt.hash(createUserDto.password, 10);

    const user = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
      data: {
        username: createUserDto.username,
        displayName: createUserDto.displayName,
        avatarSeed: createAvatarSeed(),
        email: null,
        passwordHash,
        role: createUserDto.role,
      },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatarSeed: true,
        avatarImage: true,
        role: true,
        createdAt: true,
        updatedAt: true,
      },
      });

      await tx.auditLog.create({
        data: {
          userId: actorUserId,
          action: AuditAction.CREATE_USER,
          targetId: user.id,
          details: JSON.stringify({
            username: user.username,
            displayName: user.displayName,
            role: user.role,
            source: 'admin-create',
          }),
        },
      });
      return user;
    });

    return user;
  }

  async updateRole(userId: string, role: Role, currentUserId: string) {
    const updatedUser = await this.prisma.$transaction(async (tx) => {
      // Serialize every operation that can remove an active administrator.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ACTIVE_ADMIN_LOCK_KEY})`;
      await tx.$queryRaw`SELECT id FROM "User" WHERE role = 'ADMIN'::"Role" AND "deletedAt" IS NULL ORDER BY id FOR UPDATE`;

      const user = await tx.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          username: true,
          role: true,
          deletedAt: true,
        },
      });

      if (!user || user.deletedAt) {
        throw new NotFoundException('User not found');
      }

      if (isProtectedDemoUsername(user.username)) {
        throw new BadRequestException(
          'Core demo accounts are protected in Demo Mode.',
        );
      }

      if (user.id === currentUserId && role !== Role.ADMIN) {
        throw new BadRequestException('You cannot remove your own admin role');
      }

      if (user.role === Role.ADMIN && role !== Role.ADMIN) {
        const adminCount = await tx.user.count({
          where: { role: Role.ADMIN, deletedAt: null },
        });

        if (adminCount <= 1) {
          throw new BadRequestException(
            'At least one admin account must remain',
          );
        }
      }

      const updatedUser = await tx.user.update({
        where: { id: userId },
        data: {
          role,
          ...(user.role !== role
            ? { sessionVersion: { increment: 1 } }
            : {}),
        },
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarSeed: true,
          avatarImage: true,
          role: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: currentUserId,
          action: AuditAction.UPDATE_USER_ROLE,
          targetId: userId,
          details: JSON.stringify({ role }),
        },
      });
      return updatedUser;
    });
    return updatedUser;
  }

  async remove(userId: string, currentUserId: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ACTIVE_ADMIN_LOCK_KEY})`;
      await tx.$queryRaw`SELECT id FROM "User" WHERE role = 'ADMIN'::"Role" AND "deletedAt" IS NULL ORDER BY id FOR UPDATE`;
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          role: true,
          username: true,
          email: true,
          deletedAt: true,
        },
      });

      if (!user || user.deletedAt) {
        throw new NotFoundException('User not found');
      }
      if (isProtectedDemoUsername(user.username)) {
        throw new BadRequestException(
          'Core demo accounts are protected in Demo Mode.',
        );
      }
      if (user.id === currentUserId) {
        throw new BadRequestException('You cannot delete your own account');
      }
      if (user.role === Role.ADMIN) {
        const adminCount = await tx.user.count({
          where: { role: Role.ADMIN, deletedAt: null },
        });
        if (adminCount <= 1) {
          throw new BadRequestException(
            'At least one admin account must remain',
          );
        }
      }

      await tx.user.update({
        where: { id: userId },
        data: {
          deletedAt: new Date(),
          username: `${user.username}_deleted_${Date.now()}`,
          ...(user.email && { email: `${user.email}_deleted_${Date.now()}` }),
          sessionVersion: { increment: 1 },
        },
      });
      await tx.auditLog.create({
        data: {
          userId: currentUserId,
          action: AuditAction.DELETE_USER,
          targetId: userId,
          details: JSON.stringify({ username: user.username, role: user.role }),
        },
      });
      return { success: true };
    });
  }

  async resetPassword(userId: string, password: string, actorUserId?: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, username: true, displayName: true, deletedAt: true },
    });

    if (!user || user.deletedAt) {
      throw new NotFoundException('User not found');
    }

    if (isProtectedDemoUsername(user.username)) {
      throw new BadRequestException(
        'Core demo accounts are protected in Demo Mode.',
      );
    }

    const passwordHash = await bcrypt.hash(password, 10);

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: { id: userId, deletedAt: null },
        data: { passwordHash, sessionVersion: { increment: 1 } },
      });
      if (updated.count !== 1) throw new NotFoundException('User not found');

      if (actorUserId) {
        await tx.auditLog.create({
          data: {
            userId: actorUserId,
            action: AuditAction.RESET_USER_PASSWORD,
            targetId: userId,
            details: JSON.stringify({
              username: user.username,
              displayName: user.displayName,
            }),
          },
        });
      }
    });

    return { success: true };
  }
}
