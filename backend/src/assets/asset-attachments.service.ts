import {
  ConflictException,
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { AssetStatus, AuditAction } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertLifecycleWriteAllowed } from '../common/lifecycle-policy';
import { resolveDemoStaticFile } from '../demo/demo-static-assets';
import * as fs from 'fs';
import * as path from 'path';
import { createHash, randomUUID } from 'crypto';

const UPLOAD_DIR = process.env.VERCEL
  ? path.join('/tmp', 'uploads', 'assets')
  : path.join(process.cwd(), 'uploads', 'assets');
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
const ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'application/pdf',
  'text/plain',
];

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
};

function hasSignature(mimetype: string, buffer: Buffer): boolean {
  switch (mimetype) {
    case 'image/jpeg':
      return (
        buffer.length >= 3 &&
        buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
      );
    case 'image/png':
      return buffer
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'image/gif': {
      const header = buffer.subarray(0, 6).toString('ascii');
      return header === 'GIF87a' || header === 'GIF89a';
    }
    case 'image/webp':
      return (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case 'application/pdf':
      return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    case 'text/plain':
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
        return !text.includes('\0');
      } catch {
        return false;
      }
    default:
      return false;
  }
}

function isPathWithin(root: string, candidate: string, allowRoot = false) {
  const relative = path.relative(root, candidate);
  return (
    (allowRoot && relative === '') ||
    (relative !== '' &&
      relative !== '..' &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  );
}

@Injectable()
export class AssetAttachmentsService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(AssetAttachmentsService.name);
  private cleanupTimer?: NodeJS.Timeout;
  private readonly cleanupTasks = new Set<Promise<void>>();

  constructor(private prisma: PrismaService) {
    // Ensure upload directory exists
    if (!fs.existsSync(UPLOAD_DIR)) {
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    }
  }

  onModuleInit() {
    this.cleanupTimer = setInterval(() => {
      this.startAttachmentCleanup();
    }, 5 * 60 * 1000);
    this.cleanupTimer.unref();
    this.startAttachmentCleanup();
  }

  async onModuleDestroy() {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    await Promise.all(this.cleanupTasks);
  }

  private startAttachmentCleanup() {
    const task = this.cleanupPendingAttachments();
    this.cleanupTasks.add(task);
    void task.finally(() => this.cleanupTasks.delete(task));
  }

  async saveAttachment(
    assetId: string,
    file: Express.Multer.File,
    userId: string,
    requestIdempotencyKey?: string,
  ) {
    if (!file?.buffer) {
      throw new BadRequestException('A file is required');
    }
    const sizeBytes = file.size ?? file.buffer.length;

    // Verify asset exists
    const asset = await this.prisma.asset.findUnique({
      where: { id: assetId },
      select: { id: true, status: true },
    });
    if (!asset) throw new NotFoundException(`Asset ${assetId} not found`);
    assertLifecycleWriteAllowed(
      'Asset',
      asset.status,
      AssetStatus.ARCHIVED,
    );

    if (!ALLOWED_MIME_TYPES.includes(file.mimetype)) {
      throw new BadRequestException(
        `File type ${file.mimetype} is not allowed. Allowed: ${ALLOWED_MIME_TYPES.join(', ')}`,
      );
    }

    if (sizeBytes > MAX_FILE_SIZE) {
      throw new BadRequestException('File size exceeds 10 MB limit');
    }

    if (!hasSignature(file.mimetype, file.buffer)) {
      throw new BadRequestException(
        `File signature does not match declared MIME type ${file.mimetype}`,
      );
    }

    const idempotencyKey = requestIdempotencyKey ?? randomUUID();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
      throw new BadRequestException('Idempotency-Key must be a UUID.');
    }
    const contentSha256 = createHash('sha256').update(file.buffer).digest('hex');
    const includeCreator = {
      createdByUser: {
        select: { id: true, displayName: true, avatarSeed: true },
      },
    } as const;

    const existing = await this.prisma.assetAttachment.findUnique({
      where: { idempotencyKey },
      include: includeCreator,
    });
    if (existing) {
      if (existing.deletedAt) {
        throw new ConflictException(
          'This upload request belongs to a deleted attachment. Start a new upload instead.',
        );
      }
      this.assertSameUpload(existing, assetId, file, sizeBytes, contentSha256);
      await this.ensureRetryFileExists(existing.storedPath, file, contentSha256);
      return existing;
    }

    const storedFilename = `${randomUUID()}${MIME_EXTENSIONS[file.mimetype]}`;
    const storedPath = path.join(UPLOAD_DIR, storedFilename);

    await fs.promises.mkdir(UPLOAD_DIR, { recursive: true });
    try {
      await fs.promises.writeFile(storedPath, file.buffer, { flag: 'wx' });
    } catch (error) {
      throw new BadRequestException('Unable to store uploaded file', {
        cause: error,
      });
    }

    let attachment;
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        // Serialize duplicate retries even when they reach different backend
        // processes at the same time. A hash collision only serializes extra
        // work; it cannot merge two idempotency keys.
        // PostgreSQL returns void for advisory locks. Cast it to text so
        // Prisma's raw-query decoder can read the result while preserving the
        // transaction-scoped lock.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${idempotencyKey}, 0))::text`;
        const duplicate = await tx.assetAttachment.findUnique({
          where: { idempotencyKey },
          include: includeCreator,
        });
        if (duplicate) {
          if (duplicate.deletedAt) {
            throw new ConflictException(
              'This upload request belongs to a deleted attachment. Start a new upload instead.',
            );
          }
          this.assertSameUpload(duplicate, assetId, file, sizeBytes, contentSha256);
          return { attachment: duplicate, created: false };
        }

        await tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${assetId} FOR UPDATE`;
        const currentAsset = await tx.asset.findUnique({
          where: { id: assetId },
          select: { id: true, status: true },
        });
        if (!currentAsset) {
          throw new NotFoundException(`Asset ${assetId} not found`);
        }
        assertLifecycleWriteAllowed(
          'Asset',
          currentAsset.status,
          AssetStatus.ARCHIVED,
        );

        const attachment = await tx.assetAttachment.create({
          data: {
            assetId,
            filename: file.originalname,
            storedPath: `uploads/assets/${storedFilename}`,
            mimeType: file.mimetype,
            sizeBytes,
            idempotencyKey,
            contentSha256,
            createdByUserId: userId,
          },
          include: {
            createdByUser: {
              select: { id: true, displayName: true, avatarSeed: true },
            },
          },
        });
        await tx.auditLog.create({
          data: {
            userId,
            action: AuditAction.UPLOAD_ASSET_ATTACHMENT,
            targetId: attachment.id,
            details: JSON.stringify({
              assetId,
              filename: attachment.filename,
              mimeType: attachment.mimeType,
              sizeBytes: attachment.sizeBytes,
            }),
          },
        });
        return { attachment, created: true };
      });
      attachment = result.attachment;
      if (!result.created) await this.removeStoredFile(storedPath);
    } catch (error) {
      await this.removeStoredFile(storedPath);
      throw error;
    }

    return attachment;
  }

  private assertSameUpload(
    existing: {
      assetId: string;
      filename: string;
      mimeType: string;
      sizeBytes: number;
      contentSha256: string | null;
    },
    assetId: string,
    file: Express.Multer.File,
    sizeBytes: number,
    contentSha256: string,
  ) {
    if (
      existing.assetId !== assetId ||
      existing.filename !== file.originalname ||
      existing.mimeType !== file.mimetype ||
      existing.sizeBytes !== sizeBytes ||
      existing.contentSha256 !== contentSha256
    ) {
      throw new ConflictException(
        'Idempotency-Key has already been used for a different upload.',
      );
    }
  }

  private getLexicallySafeStoredPath(storedPath: string) {
    if (
      !storedPath ||
      path.isAbsolute(storedPath) ||
      path.win32.isAbsolute(storedPath)
    ) {
      return null;
    }

    const normalized = storedPath.replace(/\\/g, '/');
    const prefix = 'uploads/assets/';
    if (!normalized.startsWith(prefix)) return null;
    const filename = normalized.slice(prefix.length);
    if (
      !filename ||
      filename.includes('/') ||
      filename === '.' ||
      filename === '..'
    ) {
      return null;
    }

    const root = path.resolve(UPLOAD_DIR);
    const candidate = path.resolve(root, filename);
    return isPathWithin(root, candidate) ? candidate : null;
  }

  private async resolveStoredPath(storedPath: string, allowMissing: boolean) {
    const candidate = this.getLexicallySafeStoredPath(storedPath);
    if (!candidate) return null;

    try {
      const rootRealPath = await fs.promises.realpath(UPLOAD_DIR);
      const parentRealPath = await fs.promises.realpath(path.dirname(candidate));
      if (!isPathWithin(rootRealPath, parentRealPath, true)) return null;

      try {
        const targetRealPath = await fs.promises.realpath(candidate);
        return isPathWithin(rootRealPath, targetRealPath)
          ? targetRealPath
          : null;
      } catch (error: unknown) {
        if (
          allowMissing &&
          (error as NodeJS.ErrnoException).code === 'ENOENT'
        ) {
          return path.join(parentRealPath, path.basename(candidate));
        }
        return null;
      }
    } catch {
      return null;
    }
  }

  private async ensureRetryFileExists(
    storedPath: string,
    file: Express.Multer.File,
    expectedSha256: string,
  ) {
    const fullPath = await this.resolveStoredPath(storedPath, true);
    if (!fullPath) {
      throw new ConflictException(
        'Stored attachment path is invalid or unavailable.',
      );
    }

    let storedBytes: Buffer;
    try {
      storedBytes = await fs.promises.readFile(fullPath);
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new ConflictException('Stored attachment file cannot be verified.');
      }
      try {
        await fs.promises.writeFile(fullPath, file.buffer, { flag: 'wx' });
      } catch (writeError: unknown) {
        if ((writeError as NodeJS.ErrnoException).code !== 'EEXIST') {
          throw new ConflictException(
            'Missing attachment file could not be restored.',
          );
        }
      }
      storedBytes = await fs.promises.readFile(fullPath);
    }

    const actualSha256 = createHash('sha256').update(storedBytes).digest('hex');
    if (actualSha256 !== expectedSha256) {
      throw new ConflictException(
        'Stored attachment file does not match its recorded content.',
      );
    }
  }

  private async removeStoredFile(filePath: string) {
    try {
      await fs.promises.unlink(filePath);
      return true;
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
      this.logger.error(`Failed to remove attachment file ${filePath}`, error);
      return false;
    }
  }

  private async cleanupPendingAttachments() {
    try {
      const pending = await this.prisma.assetAttachment.findMany({
        where: { deletedAt: { not: null } },
        select: { id: true, storedPath: true },
        take: 100,
        orderBy: { deletedAt: 'asc' },
      });
      for (const attachment of pending) {
        const fullPath = await this.resolveStoredPath(attachment.storedPath, true);
        if (!fullPath) {
          this.logger.warn(
            `Skipping attachment cleanup with an invalid stored path: ${attachment.id}`,
          );
          continue;
        }
        if (!(await this.removeStoredFile(fullPath))) continue;
        await this.prisma.assetAttachment.deleteMany({
          where: { id: attachment.id, deletedAt: { not: null } },
        });
      }

      const referenced = await this.prisma.assetAttachment.findMany({
        select: { storedPath: true },
      });
      const referencedPaths = new Set(
        referenced.map((attachment) =>
          path.resolve(process.cwd(), attachment.storedPath),
        ),
      );
      const now = Date.now();
      for (const filename of await fs.promises.readdir(UPLOAD_DIR)) {
        const fullPath = path.resolve(UPLOAD_DIR, filename);
        if (referencedPaths.has(fullPath)) continue;
        const stat = await fs.promises.stat(fullPath).catch(() => null);
        if (!stat || !stat.isFile() || now - stat.mtimeMs < 24 * 60 * 60 * 1000) {
          continue;
        }
        await this.removeStoredFile(fullPath);
      }
    } catch (error) {
      this.logger.warn(`Attachment recovery pass failed: ${String(error)}`);
    }
  }

  async findAllAttachments(assetId: string) {
    return this.prisma.assetAttachment.findMany({
      where: { assetId, deletedAt: null },
      include: {
        createdByUser: {
          select: { id: true, displayName: true, avatarSeed: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async deleteAttachment(
    assetId: string,
    attachmentId: string,
    userId: string,
  ) {
    const attachment = await this.prisma.assetAttachment.findFirst({
      where: { id: attachmentId, assetId, deletedAt: null },
    });
    if (!attachment || attachment.assetId !== assetId) {
      throw new NotFoundException('Attachment not found');
    }

    const deleted = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${assetId} FOR UPDATE`;
      const asset = await tx.asset.findUnique({
        where: { id: assetId },
        select: { id: true, status: true },
      });
      if (!asset) throw new NotFoundException(`Asset ${assetId} not found`);
      assertLifecycleWriteAllowed(
        'Asset',
        asset.status,
        AssetStatus.ARCHIVED,
      );

      const current = await tx.assetAttachment.findFirst({
        where: { id: attachmentId, assetId, deletedAt: null },
      });
      if (!current) throw new NotFoundException('Attachment not found');
      const deleted = await tx.assetAttachment.update({
        where: { id: attachmentId },
        data: { deletedAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.DELETE_ASSET_ATTACHMENT,
          targetId: attachmentId,
          details: JSON.stringify({ assetId, filename: current.filename }),
        },
      });
      return deleted;
    });

    const fullPath = await this.resolveStoredPath(deleted.storedPath, true);
    const cleanupComplete = fullPath
      ? await this.removeStoredFile(fullPath)
      : false;
    if (!fullPath) {
      this.logger.warn(
        `Skipping attachment deletion with an invalid stored path: ${deleted.id}`,
      );
    }
    if (cleanupComplete) {
      await this.prisma.assetAttachment.deleteMany({
        where: { id: deleted.id, deletedAt: { not: null } },
      });
    }
    return { ...deleted, cleanupPending: !cleanupComplete };
  }

  async findOne(assetId: string, attachmentId: string) {
    const attachment = await this.prisma.assetAttachment.findFirst({
      where: { id: attachmentId, assetId, deletedAt: null },
    });
    if (!attachment || attachment.assetId !== assetId) {
      throw new NotFoundException('Attachment not found');
    }
    return attachment;
  }

  async getDownloadPath(storedPath: string) {
    const resolved = await this.resolveStoredPath(storedPath, false);
    if (resolved) {
      return resolved;
    }
    const normalized = storedPath.replace(/\\/g, '/');
    if (normalized.startsWith('uploads/assets/')) {
      return resolveDemoStaticFile(
        'assets',
        normalized.slice('uploads/assets/'.length),
      );
    }
    return null;
  }

  async logDownload(attachmentId: string, assetId: string, userId: string) {
    await this.prisma.auditLog.create({
      data: {
        userId,
        action: AuditAction.DOWNLOAD_ASSET_ATTACHMENT,
        targetId: attachmentId,
        details: JSON.stringify({ assetId }),
      },
    });
  }

  getUploadDir() {
    return UPLOAD_DIR;
  }
}
