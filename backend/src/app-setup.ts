import { INestApplication, ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { NextFunction, Request, Response } from 'express';
import { GlobalExceptionFilter } from './filters/http-exception.filter';

export function validateRequiredEnv(): void {
  if (
    process.env.NODE_ENV === 'production' &&
    !(process.env.BOOTSTRAP_SECRET || process.env.REGISTRATION_SECRET)
  ) {
    console.error(
      'CRITICAL: BOOTSTRAP_SECRET environment variable is required in production mode',
    );
    process.exit(1);
  }

  // SECURITY: refuse to boot without an explicit JWT signing secret.
  if (!process.env.JWT_SECRET) {
    console.error(
      'CRITICAL: JWT_SECRET environment variable is not set. Refusing to start with an insecure signing secret.',
    );
    process.exit(1);
  }

  if (
    process.env.NODE_ENV === 'production' &&
    process.env.COOKIE_SECURE !== 'true'
  ) {
    console.error(
      'CRITICAL: COOKIE_SECURE must be explicitly set to true in production mode',
    );
    process.exit(1);
  }
}

export function configureApp(app: INestApplication): void {
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path?.startsWith('/api/') || req.path?.startsWith('/uploads/')) {
      res.setHeader('Cache-Control', 'no-store, private, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
    next();
  });

  // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call
  app.getHttpAdapter().getInstance().set('trust proxy', 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      crossOriginEmbedderPolicy: false,
    }),
  );

  const allowedOrigins = (process.env.FRONTEND_URL ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.enableCors({
    origin: allowedOrigins.length > 0 ? allowedOrigins : false,
    credentials: true,
    exposedHeaders: ['set-cookie'],
  });

  app.use(cookieParser());

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.useGlobalFilters(new GlobalExceptionFilter());
}
