import * as dotenv from 'dotenv';
import { resolve } from 'node:path';
import { defineConfig } from 'prisma/config';

// Local development keeps its environment file at the repository root. An
// explicit process environment (CI/acceptance/production) always wins and does
// not need to read a developer's private .env file.
if (!process.env.DATABASE_URL) {
  dotenv.config({ path: resolve(process.cwd(), '../.env'), quiet: true });
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'dotenv -e ../.env -- ts-node --project prisma/tsconfig.seed.json prisma/seed.ts',
  },
  // Generate does not need a database URL; migrations still fail clearly when
  // DATABASE_URL is missing instead of silently choosing a development DB.
  datasource: {
    url: process.env.DATABASE_URL ?? '',
  },
});
