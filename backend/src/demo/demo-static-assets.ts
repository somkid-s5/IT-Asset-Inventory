import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { isDemoMode } from './demo.config';

export function getDemoStaticSubdir(subdir: 'images' | 'docs'): string {
  const candidates = [
    path.resolve(__dirname, 'static-assets', subdir),
    path.resolve(process.cwd(), 'src', 'demo', 'static-assets', subdir),
    path.resolve(process.cwd(), 'dist', 'demo', 'static-assets', subdir),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      return candidate;
    }
  }

  return candidates[0];
}

function isSafeSingleFilename(filename: string): boolean {
  if (!filename || filename === '.' || filename === '..') {
    return false;
  }
  if (filename.includes('/') || filename.includes('\\') || filename.includes('..')) {
    return false;
  }
  return path.basename(filename) === filename;
}

function findDemoStaticFilePath(
  kind: 'assets' | 'kb',
  filename: string,
): string | null {
  if (!isSafeSingleFilename(filename)) {
    return null;
  }

  const subdirs: Array<'images' | 'docs'> =
    kind === 'kb' ? ['images'] : ['images', 'docs'];

  for (const subdir of subdirs) {
    const dir = getDemoStaticSubdir(subdir);
    const fullPath = path.resolve(dir, filename);
    const rel = path.relative(dir, fullPath);
    if (
      rel === '..' ||
      rel.startsWith(`..${path.sep}`) ||
      path.isAbsolute(rel)
    ) {
      continue;
    }
    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      return fullPath;
    }
  }

  return null;
}

export function resolveDemoStaticFile(
  kind: 'assets' | 'kb',
  filename: string,
): string | null {
  if (!isDemoMode()) {
    return null;
  }
  return findDemoStaticFilePath(kind, filename);
}

export function getDemoStaticFileMeta(
  kind: 'assets' | 'kb',
  filename: string,
): { sizeBytes: number; contentSha256: string } {
  const fullPath = findDemoStaticFilePath(kind, filename);
  if (!fullPath) {
    throw new Error(`Bundled demo static file not found: ${kind}/${filename}`);
  }
  const buffer = fs.readFileSync(fullPath);
  return {
    sizeBytes: buffer.length,
    contentSha256: crypto.createHash('sha256').update(buffer).digest('hex'),
  };
}
