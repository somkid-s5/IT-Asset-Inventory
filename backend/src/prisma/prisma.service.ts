import {
  Injectable,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaClient } from '../generated/prisma/client';
import { createPrismaAdapter } from './prisma-adapter';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnApplicationShutdown
{
  constructor() {
    super({ adapter: createPrismaAdapter() });
  }

  async onModuleInit() {
    try {
      await this.$connect();
    } catch {
      console.error(
        'Failed to connect to database on startup. Backend will continue running but DB operations will fail.',
      );
    }
  }

  async onApplicationShutdown() {
    await this.$disconnect();
  }
}
