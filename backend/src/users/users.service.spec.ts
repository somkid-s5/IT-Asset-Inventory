import { BadRequestException } from '@nestjs/common';
import { Role } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from './users.service';
import { installPrismaTransactionTestSupport } from '../../test/prisma-transaction-test-support';

function makeTransactionMock(
  user: { id: string; role: Role; deletedAt: null },
  adminCount: number,
) {
  const tx = {
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn(),
    user: {
      findUnique: jest.fn().mockResolvedValue(user),
      count: jest.fn().mockResolvedValue(adminCount),
      update: jest.fn(),
    },
    auditLog: {
      create: jest.fn(),
    },
  };
  return tx;
}

describe('UsersService admin safeguards', () => {
  it('prevents an administrator from removing their own admin role', async () => {
    const tx = makeTransactionMock(
      { id: 'admin-1', role: Role.ADMIN, deletedAt: null },
      2,
    );
    const prisma = {
      $transaction: jest.fn((callback: (transaction: typeof tx) => unknown) =>
        Promise.resolve(callback(tx)),
      ),
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new UsersService(prisma);

    await expect(
      service.updateRole('admin-1', Role.EDITOR, 'admin-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it('prevents demoting or deleting the last administrator', async () => {
    const roleTx = makeTransactionMock(
      { id: 'admin-1', role: Role.ADMIN, deletedAt: null },
      1,
    );
    const rolePrisma = {
      $transaction: jest.fn(
        (callback: (transaction: typeof roleTx) => unknown) =>
          Promise.resolve(callback(roleTx)),
      ),
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(rolePrisma);
    const roleService = new UsersService(rolePrisma);

    await expect(
      roleService.updateRole('admin-1', Role.EDITOR, 'admin-2'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(roleTx.user.update).not.toHaveBeenCalled();

    const deleteUpdate = jest.fn();
    const deletePrisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'admin-1',
          role: Role.ADMIN,
          username: 'admin',
          email: null,
          deletedAt: null,
        }),
        count: jest.fn().mockResolvedValue(1),
        update: deleteUpdate,
      },
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(deletePrisma);
    const deleteService = new UsersService(deletePrisma);

    await expect(
      deleteService.remove('admin-1', 'admin-2'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(deleteUpdate).not.toHaveBeenCalled();
  });

  it('increments a changed user’s session version when their role changes', async () => {
    const tx = makeTransactionMock(
      { id: 'editor-1', role: Role.EDITOR, deletedAt: null },
      2,
    );
    tx.user.update.mockResolvedValue({
      id: 'editor-1',
      username: 'editor',
      displayName: 'Editor',
      avatarSeed: 'editor-seed',
      avatarImage: null,
      role: Role.VIEWER,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-02T00:00:00Z'),
    });
    const prisma = {
      $transaction: jest.fn((callback: (transaction: typeof tx) => unknown) =>
        Promise.resolve(callback(tx)),
      ),
    } as unknown as PrismaService;
    installPrismaTransactionTestSupport(prisma);
    const service = new UsersService(prisma);

    const updated = await service.updateRole(
      'editor-1',
      Role.VIEWER,
      'admin-1',
    );

    expect(updated.role).toBe(Role.VIEWER);
    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'editor-1' },
        data: {
          role: Role.VIEWER,
          sessionVersion: { increment: 1 },
        },
      }),
    );
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
  });
});
