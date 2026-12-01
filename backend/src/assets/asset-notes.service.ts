import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { AssetStatus, AuditAction, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertLifecycleWriteAllowed } from '../common/lifecycle-policy';
import { CreateNoteDto } from './dto/create-note.dto';
import { UpdateNoteDto } from './dto/update-note.dto';

@Injectable()
export class AssetNotesService {
  constructor(private prisma: PrismaService) {}

  private async lockActiveAsset(
    tx: Prisma.TransactionClient,
    assetId: string,
  ) {
    await tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${assetId} FOR UPDATE`;
    const asset = await tx.asset.findUnique({
      where: { id: assetId },
      select: { id: true, status: true },
    });
    if (!asset) throw new NotFoundException(`Asset ${assetId} not found`);
    assertLifecycleWriteAllowed('Asset', asset.status, AssetStatus.ARCHIVED);
  }

  async createNote(assetId: string, dto: CreateNoteDto, userId: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockActiveAsset(tx, assetId);
      const note = await tx.assetNote.create({
        data: {
          assetId,
          content: dto.content,
          isPinned: dto.isPinned ?? false,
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
          action: AuditAction.CREATE_ASSET_NOTE,
          targetId: note.id,
          details: JSON.stringify({ assetId, isPinned: note.isPinned }),
        },
      });
      return note;
    });
  }

  async findAllNotes(assetId: string) {
    // Pinned notes first, then by newest
    return this.prisma.assetNote.findMany({
      where: { assetId },
      include: {
        createdByUser: {
          select: { id: true, displayName: true, avatarSeed: true },
        },
      },
      orderBy: [{ isPinned: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async updateNote(
    assetId: string,
    noteId: string,
    dto: UpdateNoteDto,
    userId: string,
    userRole: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockActiveAsset(tx, assetId);
      const note = await tx.assetNote.findUnique({
        where: { id: noteId },
      });
      if (!note || note.assetId !== assetId)
        throw new NotFoundException('Note not found');

      // Only author or ADMIN can edit content; anyone with EDITOR+ can toggle pin
      if (
        dto.content !== undefined &&
        note.createdByUserId !== userId &&
        userRole !== 'ADMIN'
      ) {
        throw new ForbiddenException(
          'Only the author or an admin can edit note content',
        );
      }

      const updated = await tx.assetNote.update({
        where: { id: noteId },
        data: {
          ...(dto.content !== undefined ? { content: dto.content } : {}),
          ...(dto.isPinned !== undefined ? { isPinned: dto.isPinned } : {}),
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
          action: AuditAction.UPDATE_ASSET_NOTE,
          targetId: noteId,
          details: JSON.stringify({ assetId, isPinned: updated.isPinned }),
        },
      });
      return updated;
    });
  }

  async deleteNote(
    assetId: string,
    noteId: string,
    userId: string,
    userRole: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockActiveAsset(tx, assetId);
      const note = await tx.assetNote.findUnique({
        where: { id: noteId },
      });
      if (!note || note.assetId !== assetId)
        throw new NotFoundException('Note not found');

      if (note.createdByUserId !== userId && userRole !== 'ADMIN') {
        throw new ForbiddenException(
          'Only the author or an admin can delete this note',
        );
      }

      const deleted = await tx.assetNote.delete({
        where: { id: noteId },
      });

      await tx.auditLog.create({
        data: {
          userId,
          action: AuditAction.DELETE_ASSET_NOTE,
          targetId: noteId,
          details: JSON.stringify({ assetId }),
        },
      });
      return deleted;
    });
  }
}
