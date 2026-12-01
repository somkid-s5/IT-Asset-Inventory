import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AssetStatus, AuditAction, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCredentialDto } from './dto/create-credential.dto';
import { UpdateCredentialDto } from './dto/update-credential.dto';
import * as crypto from 'crypto';

@Injectable()
export class CredentialsService {
  private readonly algorithm = 'aes-256-gcm';
  // Enforce standardized hex-based key via ENV variable, remove hardcoded fallback for security.
  private readonly secretKey = (process.env.CREDENTIAL_ENCRYPTION_KEY ||
    process.env.ENCRYPTION_KEY) as string;

  constructor(private prisma: PrismaService) {
    if (!this.secretKey || !/^[0-9a-fA-F]{64}$/.test(this.secretKey)) {
      throw new Error(
        'CRITICAL: CREDENTIAL_ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes)',
      );
    }
  }

  public encrypt(text: string): string {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv(
      this.algorithm,
      this.getKeyBuffer(),
      iv,
    );
    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    const authTag = cipher.getAuthTag().toString('hex');
    return `${iv.toString('hex')}:${encrypted}:${authTag}`;
  }

  public decrypt(text: string): string {
    const [ivHex, encryptedHex, authTagHex] = text.split(':');
    const decipher = crypto.createDecipheriv(
      this.algorithm,
      this.getKeyBuffer(),
      Buffer.from(ivHex, 'hex'),
    );
    decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
    let decrypted = decipher.update(encryptedHex, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  }

  private async assertAssetWritable(tx: Prisma.TransactionClient, assetId: string) {
    await tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${assetId} FOR UPDATE`;
    const asset = await tx.asset.findUnique({
      where: { id: assetId },
      select: { id: true, status: true },
    });
    if (!asset) throw new NotFoundException(`Asset ${assetId} not found`);
    if (asset.status === AssetStatus.ARCHIVED) {
      throw new ConflictException('Archived Assets are read-only until restored.');
    }
  }

  async create(createCredentialDto: CreateCredentialDto, userId: string) {
    const { password, ...rest } = createCredentialDto;
    const encryptedPassword = this.encrypt(password);

    const created = await this.prisma.$transaction(async (tx) => {
      await this.assertAssetWritable(tx, rest.assetId);
      const created = await tx.credential.create({
        data: { ...rest, encryptedPassword },
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.CREATE_CREDENTIAL,
          targetId: created.id,
          details: JSON.stringify({ username: created.username, assetId: created.assetId, type: created.type }),
        },
      });
      return created;
    });

    return this.toSafeCredential(created);
  }

  async findByAsset(assetId: string) {
    return this.prisma.credential.findMany({
      where: { assetId },
      select: {
        id: true,
        assetId: true,
        username: true,
        lastChangedDate: true,
        createdAt: true,
        updatedAt: true,
        // specifically NOT selecting encryptedPassword here
      },
    });
  }

  async revealPassword(id: string, userId: string) {
    const encryptedPassword = await this.prisma.$transaction(async (tx) => {
      const credential = await tx.credential.findUnique({ where: { id } });
      if (!credential) throw new NotFoundException(`Credential ${id} not found`);
      await tx.auditLog.create({
        data: {
          userId,
          action: 'VIEW_PASSWORD',
          targetId: id,
          details: `Revealed password for ${credential.username} on asset ${credential.assetId}`,
        },
      });
      return credential.encryptedPassword;
    });

    return {
      password: this.decrypt(encryptedPassword),
    };
  }

  async recordCopy(id: string, userId: string) {
    const credential = await this.prisma.credential.findUnique({
      where: { id },
      select: { id: true, username: true, assetId: true },
    });
    if (!credential) throw new NotFoundException(`Credential ${id} not found`);
    await this.prisma.auditLog.create({
      data: {
        userId,
        action: AuditAction.COPY_PASSWORD,
        targetId: id,
        details: JSON.stringify({
          username: credential.username,
          assetId: credential.assetId,
        }),
      },
    });
    return { recorded: true };
  }

  async update(
    id: string,
    updateCredentialDto: UpdateCredentialDto,
    userId: string,
  ) {
    const { password, username } = updateCredentialDto;
    const dataToUpdate: Prisma.CredentialUpdateInput = {};
    if (username !== undefined) dataToUpdate.username = username;
    if (password) {
      dataToUpdate.encryptedPassword = this.encrypt(password);
      dataToUpdate.lastChangedDate = new Date();
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const current = await tx.credential.findUnique({ where: { id } });
      if (!current) throw new NotFoundException(`Credential ${id} not found`);
      await this.assertAssetWritable(tx, current.assetId);
      const updated = await tx.credential.update({ where: { id }, data: dataToUpdate });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.UPDATE_CREDENTIAL,
          targetId: id,
          details: JSON.stringify({ username: updated.username, passwordChanged: !!password }),
        },
      });
      return updated;
    });

    return this.toSafeCredential(updated);
  }

  async remove(id: string, userId: string) {
    const deleted = await this.prisma.$transaction(async (tx) => {
      const credential = await tx.credential.findUnique({ where: { id } });
      if (!credential) throw new NotFoundException('Credential not found');
      await this.assertAssetWritable(tx, credential.assetId);
      const deleted = await tx.credential.delete({ where: { id } });
      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.DELETE_CREDENTIAL,
          targetId: id,
          details: `Deleted credential ${credential.username} from asset ${credential.assetId}`,
        },
      });
      return deleted;
    });

    return this.toSafeCredential(deleted);
  }

  private toSafeCredential(credential: {
    id: string;
    assetId: string;
    username: string;
    type: string | null;
    nodeLabel: string | null;
    manageType: string | null;
    version: string | null;
    lastChangedDate: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return credential;
  }

  private getKeyBuffer(): Buffer {
    return Buffer.from(this.secretKey, 'hex');
  }
}
