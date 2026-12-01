import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { AssetStatus } from '../generated/prisma/client';
import { ConflictException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AssetAttachmentsService } from './asset-attachments.service';
import { installPrismaTransactionTestSupport } from '../../test/prisma-transaction-test-support';

describe('AssetAttachmentsService upload validation', () => {
  const prisma = {
    asset: { findUnique: jest.fn() },
    assetAttachment: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      deleteMany: jest.fn(),
    },
    auditLog: { create: jest.fn() },
  } as unknown as PrismaService;
  installPrismaTransactionTestSupport(prisma);
  let service: AssetAttachmentsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new AssetAttachmentsService(prisma);
    prisma.asset.findUnique = jest
      .fn()
      .mockResolvedValue({ id: 'asset-1', status: AssetStatus.ACTIVE });
  });

  it('does not upload an attachment to an archived asset', async () => {
    prisma.asset.findUnique = jest
      .fn()
      .mockResolvedValue({ id: 'asset-1', status: AssetStatus.ARCHIVED });
    const createAttachment = jest
      .fn()
      .mockResolvedValue({ id: 'attachment-1', filename: 'payload.png' });
    prisma.assetAttachment.create = createAttachment;
    prisma.auditLog.create = jest.fn().mockResolvedValue({ id: 'audit-1' });
    const writeFile = jest
      .spyOn(fs.promises, 'writeFile')
      .mockImplementation(() => Promise.resolve());
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const file = {
      originalname: 'payload.png',
      mimetype: 'image/png',
      size: png.length,
      buffer: png,
    } as Express.Multer.File;

    await expect(
      service.saveAttachment('asset-1', file, 'user-1'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(writeFile).not.toHaveBeenCalled();
    writeFile.mockRestore();
  });

  it('does not commit an attachment if the asset is archived during upload', async () => {
    prisma.asset.findUnique = jest
      .fn()
      .mockResolvedValueOnce({ id: 'asset-1', status: AssetStatus.ACTIVE })
      .mockResolvedValueOnce({ id: 'asset-1', status: AssetStatus.ARCHIVED });
    const createAttachment = jest
      .fn()
      .mockResolvedValue({ id: 'attachment-1', filename: 'payload.png' });
    prisma.assetAttachment.create = createAttachment;
    prisma.auditLog.create = jest.fn().mockResolvedValue({ id: 'audit-1' });
    const writeFile = jest
      .spyOn(fs.promises, 'writeFile')
      .mockImplementation(() => Promise.resolve());
    const unlink = jest
      .spyOn(fs.promises, 'unlink')
      .mockImplementation(() => Promise.resolve());
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const file = {
      originalname: 'payload.png',
      mimetype: 'image/png',
      size: png.length,
      buffer: png,
    } as Express.Multer.File;

    await expect(
      service.saveAttachment('asset-1', file, 'user-1'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(createAttachment.mock.calls).toHaveLength(0);
    expect(unlink).toHaveBeenCalled();
    writeFile.mockRestore();
    unlink.mockRestore();
  });

  it('does not delete an attachment from an archived asset', async () => {
    prisma.asset.findUnique = jest
      .fn()
      .mockResolvedValue({ id: 'asset-1', status: AssetStatus.ARCHIVED });
    prisma.assetAttachment.findFirst = jest.fn().mockResolvedValue({
      id: 'attachment-1',
      assetId: 'asset-1',
      filename: 'payload.png',
      storedPath: 'uploads/assets/payload.png',
    });
    const updateAttachment = jest.fn().mockResolvedValue({
      id: 'attachment-1',
      assetId: 'asset-1',
      filename: 'payload.png',
      storedPath: 'uploads/assets/payload.png',
      deletedAt: new Date(),
    });
    prisma.assetAttachment.update = updateAttachment;

    await expect(
      service.deleteAttachment('asset-1', 'attachment-1', 'user-1'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(updateAttachment.mock.calls).toHaveLength(0);
  });

  it('rejects SVG before a file is written', async () => {
    const writeFile = jest.spyOn(fs.promises, 'writeFile');
    const file = {
      originalname: 'diagram.svg',
      mimetype: 'image/svg+xml',
      size: 42,
      buffer: Buffer.from('<svg><script>alert(1)</script></svg>'),
    } as Express.Multer.File;

    await expect(
      service.saveAttachment('asset-1', file, 'user-1'),
    ).rejects.toThrow('is not allowed');
    expect(writeFile).not.toHaveBeenCalled();
    writeFile.mockRestore();
  });

  it('rejects a file whose signature does not match its MIME type', async () => {
    const writeFile = jest.spyOn(fs.promises, 'writeFile');
    const file = {
      originalname: 'payload.png',
      mimetype: 'image/png',
      size: 10,
      buffer: Buffer.from('not a PNG'),
    } as Express.Multer.File;

    await expect(
      service.saveAttachment('asset-1', file, 'user-1'),
    ).rejects.toThrow('signature does not match');
    expect(writeFile).not.toHaveBeenCalled();
    writeFile.mockRestore();
  });

  it('uses a server-controlled extension and removes the file if DB write fails', async () => {
    const writeFile = jest
      .spyOn(fs.promises, 'writeFile')
      .mockImplementation(() => Promise.resolve());
    const unlink = jest
      .spyOn(fs.promises, 'unlink')
      .mockImplementation(() => Promise.resolve());
    prisma.assetAttachment.create = jest
      .fn()
      .mockRejectedValue(new Error('database unavailable'));
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const file = {
      originalname: 'payload.php',
      mimetype: 'image/png',
      size: png.length,
      buffer: png,
    } as Express.Multer.File;

    await expect(
      service.saveAttachment('asset-1', file, 'user-1'),
    ).rejects.toThrow('database unavailable');

    expect(writeFile).toHaveBeenCalledWith(
      expect.stringMatching(/\.png$/),
      png,
      { flag: 'wx' },
    );
    expect(unlink).toHaveBeenCalled();
    writeFile.mockRestore();
    unlink.mockRestore();
  });

  it('returns the committed attachment on a retried request when its file is intact', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const storedFilename = `${randomUUID()}.png`;
    const storedPath = path.join(service.getUploadDir(), storedFilename);
    await fs.promises.writeFile(storedPath, png, { flag: 'wx' });
    const file = {
      originalname: 'rack.png',
      mimetype: 'image/png',
      size: png.length,
      buffer: png,
    } as Express.Multer.File;
    const existing = {
      id: 'attachment-1',
      assetId: 'asset-1',
      filename: file.originalname,
      mimeType: file.mimetype,
      sizeBytes: file.size,
      idempotencyKey: '2f1c0f1b-570d-4e2e-82ec-dde3a36a2a7a',
      contentSha256: '4c4b6a3be1314ab86138bef4314dde022e600960d8689a2c8f8631802d20dab6',
      storedPath: `uploads/assets/${storedFilename}`,
      createdByUser: { id: 'user-1', displayName: 'Admin', avatarSeed: 'admin' },
    };
    prisma.assetAttachment.findUnique = jest.fn().mockResolvedValue(existing);
    const createAttachment = jest.fn();
    prisma.assetAttachment.create = createAttachment;
    const createAudit = jest.fn();
    prisma.auditLog.create = createAudit;

    try {
      const result = await service.saveAttachment(
        'asset-1',
        file,
        'user-1',
        existing.idempotencyKey,
      );

      expect(result.id).toBe(existing.id);
      expect(createAttachment).not.toHaveBeenCalled();
      expect(createAudit).not.toHaveBeenCalled();
    } finally {
      await fs.promises.unlink(storedPath);
    }
  });

  it('recreates a missing file from an identical idempotent retry', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const storedFilename = `${randomUUID()}.png`;
    const storedPath = path.join(service.getUploadDir(), storedFilename);
    const file = {
      originalname: 'rack.png',
      mimetype: 'image/png',
      size: png.length,
      buffer: png,
    } as Express.Multer.File;
    const existing = {
      id: 'attachment-1',
      assetId: 'asset-1',
      filename: file.originalname,
      mimeType: file.mimetype,
      sizeBytes: file.size,
      idempotencyKey: '2f1c0f1b-570d-4e2e-82ec-dde3a36a2a7a',
      contentSha256: '4c4b6a3be1314ab86138bef4314dde022e600960d8689a2c8f8631802d20dab6',
      storedPath: `uploads/assets/${storedFilename}`,
      createdByUser: { id: 'user-1', displayName: 'Admin', avatarSeed: 'admin' },
    };
    prisma.assetAttachment.findUnique = jest.fn().mockResolvedValue(existing);
    const createAttachment = jest.fn();
    prisma.assetAttachment.create = createAttachment;
    const createAudit = jest.fn();
    prisma.auditLog.create = createAudit;

    const result = await service.saveAttachment(
      'asset-1',
      file,
      'user-1',
      existing.idempotencyKey,
    );

    try {
      expect(result.id).toBe(existing.id);
      expect(await fs.promises.readFile(storedPath)).toEqual(png);
      expect(createAttachment).not.toHaveBeenCalled();
      expect(createAudit).not.toHaveBeenCalled();
    } finally {
      await fs.promises.unlink(storedPath).catch(() => undefined);
    }
  });

  it('does not report an idempotent retry as successful when stored bytes are corrupt', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const storedFilename = `${randomUUID()}.png`;
    const storedPath = path.join(service.getUploadDir(), storedFilename);
    await fs.promises.writeFile(storedPath, Buffer.from('not the uploaded bytes'), { flag: 'wx' });
    const file = {
      originalname: 'rack.png',
      mimetype: 'image/png',
      size: png.length,
      buffer: png,
    } as Express.Multer.File;
    const existing = {
      id: 'attachment-1',
      assetId: 'asset-1',
      filename: file.originalname,
      mimeType: file.mimetype,
      sizeBytes: file.size,
      idempotencyKey: '2f1c0f1b-570d-4e2e-82ec-dde3a36a2a7a',
      contentSha256: '4c4b6a3be1314ab86138bef4314dde022e600960d8689a2c8f8631802d20dab6',
      storedPath: `uploads/assets/${storedFilename}`,
      createdByUser: { id: 'user-1', displayName: 'Admin', avatarSeed: 'admin' },
    };
    prisma.assetAttachment.findUnique = jest.fn().mockResolvedValue(existing);

    try {
      await expect(
        service.saveAttachment('asset-1', file, 'user-1', existing.idempotencyKey),
      ).rejects.toThrow('Stored attachment file does not match its recorded content');
    } finally {
      await fs.promises.unlink(storedPath);
    }
  });

  it('rejects an idempotent retry after the attachment has been deleted', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const file = {
      originalname: 'rack.png',
      mimetype: 'image/png',
      size: png.length,
      buffer: png,
    } as Express.Multer.File;
    const deleted = {
      id: 'attachment-1',
      assetId: 'asset-1',
      filename: file.originalname,
      mimeType: file.mimetype,
      sizeBytes: file.size,
      idempotencyKey: '2f1c0f1b-570d-4e2e-82ec-dde3a36a2a7a',
      contentSha256: '4c4b6a3be1314ab86138bef4314dde022e600960d8689a2c8f8631802d20dab6',
      storedPath: 'uploads/assets/deleted.png',
      deletedAt: new Date(),
    };
    prisma.assetAttachment.findUnique = jest.fn().mockResolvedValue(deleted);
    const writeFile = jest.spyOn(fs.promises, 'writeFile');

    await expect(
      service.saveAttachment('asset-1', file, 'user-1', deleted.idempotencyKey),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(writeFile).not.toHaveBeenCalled();
    writeFile.mockRestore();
  });

  it('rejects a deletion that races with an idempotent upload retry', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const file = {
      originalname: 'rack.png',
      mimetype: 'image/png',
      size: png.length,
      buffer: png,
    } as Express.Multer.File;
    const deleted = {
      id: 'attachment-1',
      assetId: 'asset-1',
      filename: file.originalname,
      mimeType: file.mimetype,
      sizeBytes: file.size,
      idempotencyKey: '2f1c0f1b-570d-4e2e-82ec-dde3a36a2a7a',
      contentSha256: '4c4b6a3be1314ab86138bef4314dde022e600960d8689a2c8f8631802d20dab6',
      storedPath: 'uploads/assets/deleted.png',
      deletedAt: new Date(),
    };
    prisma.assetAttachment.findUnique = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(deleted);
    const createAttachment = jest.fn();
    prisma.assetAttachment.create = createAttachment;
    const writeFile = jest.spyOn(fs.promises, 'writeFile');
    const unlink = jest.spyOn(fs.promises, 'unlink');

    try {
      await expect(
        service.saveAttachment('asset-1', file, 'user-1', deleted.idempotencyKey),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(createAttachment).not.toHaveBeenCalled();
      expect(writeFile).toHaveBeenCalledWith(
        expect.stringMatching(/\.png$/),
        png,
        { flag: 'wx' },
      );
      expect(unlink).toHaveBeenCalledWith(writeFile.mock.calls[0][0]);
    } finally {
      writeFile.mockRestore();
      unlink.mockRestore();
    }
  });

  it('does not delete a file outside the attachment directory when a saved path is malformed', async () => {
    const deletedAt = new Date();
    prisma.assetAttachment.findFirst = jest.fn().mockResolvedValue({
      id: 'attachment-1',
      assetId: 'asset-1',
      filename: 'payload.png',
      storedPath: '../../../README.md',
    });
    prisma.assetAttachment.update = jest.fn().mockResolvedValue({
      id: 'attachment-1',
      assetId: 'asset-1',
      filename: 'payload.png',
      storedPath: '../../../README.md',
      deletedAt,
    });
    const deleteMany = jest.fn().mockResolvedValue({ count: 1 });
    prisma.assetAttachment.deleteMany = deleteMany;
    prisma.auditLog.create = jest.fn().mockResolvedValue({ id: 'audit-1' });
    const unlink = jest
      .spyOn(fs.promises, 'unlink')
      .mockImplementation(() => Promise.resolve());

    const result = await service.deleteAttachment('asset-1', 'attachment-1', 'user-1');

    expect(result.cleanupPending).toBe(true);
    expect(unlink).not.toHaveBeenCalled();
    expect(deleteMany).not.toHaveBeenCalled();
    unlink.mockRestore();
  });

  it('keeps malformed pending attachment rows during recovery without unlinking outside files', async () => {
    prisma.assetAttachment.findMany = jest
      .fn()
      .mockResolvedValueOnce([
        { id: 'attachment-1', storedPath: '../../../README.md' },
      ])
      .mockResolvedValueOnce([]);
    const deleteMany = jest.fn().mockResolvedValue({ count: 0 });
    prisma.assetAttachment.deleteMany = deleteMany;
    const unlink = jest
      .spyOn(fs.promises, 'unlink')
      .mockImplementation(() => Promise.resolve());
    const readdir = jest
      .spyOn(fs.promises, 'readdir')
      .mockResolvedValue([] as never);

    await (
      service as unknown as { cleanupPendingAttachments: () => Promise<void> }
    ).cleanupPendingAttachments();

    expect(unlink).not.toHaveBeenCalled();
    expect(deleteMany).not.toHaveBeenCalled();
    readdir.mockRestore();
    unlink.mockRestore();
  });

  it('rejects reuse of an upload key with different file content', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const file = {
      originalname: 'different.png',
      mimetype: 'image/png',
      size: png.length,
      buffer: png,
    } as Express.Multer.File;
    prisma.assetAttachment.findUnique = jest.fn().mockResolvedValue({
      id: 'attachment-1',
      assetId: 'asset-1',
      filename: 'original.png',
      mimeType: file.mimetype,
      sizeBytes: file.size,
      idempotencyKey: '2f1c0f1b-570d-4e2e-82ec-dde3a36a2a7a',
      contentSha256: 'another-file-hash',
      storedPath: 'uploads/assets/original.png',
    });

    await expect(
      service.saveAttachment(
        'asset-1',
        file,
        'user-1',
        '2f1c0f1b-570d-4e2e-82ec-dde3a36a2a7a',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
