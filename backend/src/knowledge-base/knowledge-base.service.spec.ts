import { AuditAction } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { KnowledgeBaseService } from './knowledge-base.service';

describe('KnowledgeBaseService delete operations', () => {
  let service: KnowledgeBaseService;
  let transaction: {
    knowledgeDocument: { count: jest.Mock; delete: jest.Mock };
    knowledgeCategory: { delete: jest.Mock };
    auditLog: { create: jest.Mock };
  };
  let prisma: { $transaction: jest.Mock };

  beforeEach(() => {
    transaction = {
      knowledgeDocument: { count: jest.fn(), delete: jest.fn() },
      knowledgeCategory: { delete: jest.fn() },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    };
    prisma = {
      $transaction: jest.fn((callback: (tx: typeof transaction) => Promise<unknown>) =>
        callback(transaction),
      ),
    };
    service = new KnowledgeBaseService(prisma as unknown as PrismaService);
  });

  it('deletes a document and records its audit event in one transaction', async () => {
    transaction.knowledgeDocument.delete.mockResolvedValue({
      id: 'document-1',
      title: 'Operations guide',
    });

    await service.removeDocument('document-1', 'admin-1');

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(transaction.knowledgeDocument.delete).toHaveBeenCalledWith({
      where: { id: 'document-1' },
    });
    expect(transaction.auditLog.create).toHaveBeenCalledWith({
      data: {
        userId: 'admin-1',
        action: AuditAction.DELETE_KB_DOCUMENT,
        targetId: 'document-1',
        details: JSON.stringify({ title: 'Operations guide' }),
      },
    });
  });

  it('does not delete a category that still has documents', async () => {
    transaction.knowledgeDocument.count.mockResolvedValue(1);

    await expect(service.deleteCategory('category-1', 'admin-1')).rejects.toThrow(
      'Cannot delete category with existing documents.',
    );

    expect(transaction.knowledgeCategory.delete).not.toHaveBeenCalled();
    expect(transaction.auditLog.create).not.toHaveBeenCalled();
  });

  it('deletes an empty category and records its audit event in one transaction', async () => {
    transaction.knowledgeDocument.count.mockResolvedValue(0);
    transaction.knowledgeCategory.delete.mockResolvedValue({
      id: 'category-1',
      name: 'Runbooks',
    });

    await service.deleteCategory('category-1', 'admin-1');

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(transaction.auditLog.create).toHaveBeenCalledWith({
      data: {
        userId: 'admin-1',
        action: AuditAction.DELETE_KB_CATEGORY,
        targetId: 'category-1',
        details: JSON.stringify({ name: 'Runbooks' }),
      },
    });
  });
});
