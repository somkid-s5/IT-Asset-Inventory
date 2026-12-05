import { PrismaPg } from '@prisma/adapter-pg';

const MAX_CONNECTIONS = process.env.VERCEL ? 5 : 10;
const CONNECTION_TIMEOUT_MS = 5_000;
const IDLE_TIMEOUT_MS = 300_000;

export function createPrismaAdapter() {
  return new PrismaPg({
    connectionString: process.env.DATABASE_URL,
    max: MAX_CONNECTIONS,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    idleTimeoutMillis: IDLE_TIMEOUT_MS,
  });
}
