import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp, validateRequiredEnv } from './app-setup';

async function bootstrap() {
  validateRequiredEnv();

  const app = await NestFactory.create(AppModule);
  // Drain in-flight HTTP work and module-owned background tasks before the
  // Prisma pool closes during container replacement or a local Ctrl+C.
  app.enableShutdownHooks(['SIGINT', 'SIGTERM']);

  configureApp(app);

  await app.listen(process.env.PORT ?? 3001);
}
bootstrap().catch((err) => {
  console.error('Fatal error during bootstrap:', err);
  process.exit(1);
});
