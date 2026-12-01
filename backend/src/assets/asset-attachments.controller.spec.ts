import * as fs from 'fs';
import * as path from 'path';
import { PrismaService } from '../prisma/prisma.service';
import { AssetAttachmentsController } from './asset-attachments.controller';
import { AssetAttachmentsService } from './asset-attachments.service';

describe('AssetAttachmentsController downloads', () => {
  it('does not serve a file outside the attachment directory from a malformed database path', async () => {
    const outsideFile = path.resolve(process.cwd(), '..', 'README.md');
    if (!fs.existsSync(outsideFile)) {
      throw new Error('Expected the workspace README to exist for the traversal test.');
    }
    const attachments = new AssetAttachmentsService({} as PrismaService);
    attachments.findOne = jest.fn().mockResolvedValue({
      id: 'attachment-1',
      assetId: 'asset-1',
      filename: 'payload.png',
      storedPath: 'uploads/assets/../../../README.md',
    }) as never;
    const logDownload = jest.fn();
    attachments.logDownload = logDownload;
    const controller = new AssetAttachmentsController(attachments);
    const response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
      download: jest.fn(),
    };

    await controller.download(
      'asset-1',
      'attachment-1',
      response as never,
      { user: { id: 'user-1', role: 'VIEWER' } },
    );

    expect(response.status).toHaveBeenCalledWith(404);
    expect(response.json).toHaveBeenCalledWith({ message: 'File not found on disk' });
    expect(response.download).not.toHaveBeenCalled();
    expect(logDownload).not.toHaveBeenCalled();
  });
});
