import {
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Post,
  Request,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { Role } from '../generated/prisma/client';
import type { Response } from 'express';
import * as fs from 'fs';
import * as path from 'path';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { AssetAttachmentsService } from './asset-attachments.service';
import { resolveDemoStaticFile } from '../demo/demo-static-assets';

interface AuthRequest {
  user: { id: string; role: string };
}

@Controller('api/assets')
export class AssetAttachmentsController {
  constructor(private readonly attachmentsService: AssetAttachmentsService) {}

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.EDITOR)
  @Post(':assetId/attachments')
  @UseInterceptors(
    FileInterceptor('file', {
      // Validate content before persisting it. diskStorage writes untrusted
      // bytes before the service can inspect MIME type and file signature.
      storage: memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
    }),
  )
  upload(
    @Param('assetId') assetId: string,
    @UploadedFile() file: Express.Multer.File,
    @Request() req: AuthRequest,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.attachmentsService.saveAttachment(
      assetId,
      file,
      req.user.id,
      idempotencyKey,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get(':assetId/attachments')
  findAll(@Param('assetId') assetId: string) {
    return this.attachmentsService.findAllAttachments(assetId);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.EDITOR)
  @Delete(':assetId/attachments/:attachmentId')
  remove(
    @Param('assetId') assetId: string,
    @Param('attachmentId') attachmentId: string,
    @Request() req: AuthRequest,
  ) {
    return this.attachmentsService.deleteAttachment(
      assetId,
      attachmentId,
      req.user.id,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get(':assetId/attachments/:attachmentId/download')
  async download(
    @Param('assetId') assetId: string,
    @Param('attachmentId') attachmentId: string,
    @Res() res: Response,
    @Request() req: AuthRequest,
  ) {
    const attachment = await this.attachmentsService.findOne(
      assetId,
      attachmentId,
    );
    const filePath = await this.attachmentsService.getDownloadPath(
      attachment.storedPath,
    );
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ message: 'File not found on disk' });
      return;
    }
    await this.attachmentsService.logDownload(
      attachmentId,
      assetId,
      req.user.id,
    );
    res.download(filePath, attachment.filename);
  }

  // Serve uploaded files only to authenticated users for image previews.
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get('uploads/:filename')
  serveFile(@Param('filename') filename: string, @Res() res: Response) {
    // Sanitize filename to prevent path traversal
    const safeName = path.basename(filename);
    const baseDir = process.env.VERCEL ? '/tmp' : process.cwd();
    const filePath = path.join(baseDir, 'uploads', 'assets', safeName);
    if (!fs.existsSync(filePath)) {
      const demoFilePath = resolveDemoStaticFile('assets', safeName);
      if (demoFilePath) {
        res.sendFile(demoFilePath);
        return;
      }
      res.status(404).json({ message: 'File not found' });
      return;
    }
    res.sendFile(filePath);
  }
}
