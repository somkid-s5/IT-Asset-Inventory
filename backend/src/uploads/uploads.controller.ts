import {
  Controller,
  Get,
  Param,
  Res,
  UseGuards,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import * as express from 'express';
import { isAbsolute, relative, resolve } from 'path';
import { promises as fs } from 'fs';

@UseGuards(JwtAuthGuard)
@Controller('uploads')
export class UploadsController {
  @Get('*')
  async serveFile(@Param('0') filepath: string, @Res() res: express.Response) {
    if (!filepath) {
      throw new BadRequestException('Filepath is required');
    }

    const uploadsPath = process.env.VERCEL
      ? resolve('/tmp', 'uploads')
      : resolve(process.cwd(), 'uploads');
    const requestedPath = resolve(uploadsPath, filepath);
    const requestedRelative = relative(uploadsPath, requestedPath);
    if (
      requestedRelative === '..' ||
      requestedRelative.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) ||
      isAbsolute(requestedRelative)
    ) {
      throw new BadRequestException('Invalid path access');
    }

    let uploadsDir: string;
    let safePath: string;
    try {
      [uploadsDir, safePath] = await Promise.all([
        fs.realpath(uploadsPath),
        fs.realpath(requestedPath),
      ]);
    } catch {
      throw new NotFoundException('File not found');
    }

    const realRelative = relative(uploadsDir, safePath);
    if (
      realRelative === '..' ||
      realRelative.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) ||
      isAbsolute(realRelative)
    ) {
      throw new BadRequestException('Invalid path access');
    }

    const stat = await fs.stat(safePath);
    if (stat.isDirectory()) {
      throw new BadRequestException('Requested path is a directory');
    }

    return res.sendFile(safePath);
  }
}
