import { ConflictException } from '@nestjs/common';
import { AssetStatus } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { installPrismaTransactionTestSupport } from '../../test/prisma-transaction-test-support';
import { AssetNotesService } from './asset-notes.service';

describe('AssetNotesService lifecycle safeguards', () => {
  const note = {
    id: 'note-1',
    assetId: 'asset-1',
    content: 'Operations note',
    isPinned: false,
    createdByUserId: 'user-1',
  };
  const prisma = {
    asset: { findUnique: jest.fn() },
    assetNote: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    auditLog: { create: jest.fn() },
  } as unknown as PrismaService;
  installPrismaTransactionTestSupport(prisma);
  let service: AssetNotesService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new AssetNotesService(prisma);
    prisma.asset.findUnique = jest
      .fn()
      .mockResolvedValue({ id: 'asset-1', status: AssetStatus.ACTIVE });
    prisma.assetNote.findUnique = jest.fn().mockResolvedValue(note);
  });

  it('rejects creating a note on an archived asset', async () => {
    prisma.asset.findUnique = jest
      .fn()
      .mockResolvedValue({ id: 'asset-1', status: AssetStatus.ARCHIVED });
    const createNote = jest.fn().mockResolvedValue(note);
    prisma.assetNote.create = createNote;

    await expect(
      service.createNote('asset-1', { content: 'New note' }, 'user-1'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(createNote.mock.calls).toHaveLength(0);
  });

  it('rejects editing a note on an archived asset', async () => {
    prisma.asset.findUnique = jest
      .fn()
      .mockResolvedValue({ id: 'asset-1', status: AssetStatus.ARCHIVED });
    const updateNote = jest.fn().mockResolvedValue(note);
    prisma.assetNote.update = updateNote;

    await expect(
      service.updateNote(
        'asset-1',
        'note-1',
        { content: 'Changed note' },
        'user-1',
        'EDITOR',
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(updateNote.mock.calls).toHaveLength(0);
  });

  it('rejects deleting a note on an archived asset', async () => {
    prisma.asset.findUnique = jest
      .fn()
      .mockResolvedValue({ id: 'asset-1', status: AssetStatus.ARCHIVED });
    const deleteNote = jest.fn().mockResolvedValue(note);
    prisma.assetNote.delete = deleteNote;

    await expect(
      service.deleteNote('asset-1', 'note-1', 'user-1', 'EDITOR'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(deleteNote.mock.calls).toHaveLength(0);
  });
});
