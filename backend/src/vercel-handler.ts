import { NestFactory } from '@nestjs/core';
import { ExpressAdapter } from '@nestjs/platform-express';
import express, { type Request, type Response } from 'express';
import { AppModule } from './app.module';
import { configureApp, validateRequiredEnv } from './app-setup';

let cachedServerPromise: Promise<express.Express> | null = null;

async function getServer(): Promise<express.Express> {
  if (!cachedServerPromise) {
    cachedServerPromise = (async () => {
      validateRequiredEnv();
      const server = express();
      const app = await NestFactory.create(
        AppModule,
        new ExpressAdapter(server),
      );
      configureApp(app);
      await app.init();
      return server;
    })();
  }
  return cachedServerPromise;
}

export default async function handler(req: Request, res: Response) {
  const server = await getServer();
  server(req, res);
}
