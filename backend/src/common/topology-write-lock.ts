import { Prisma } from '../generated/prisma/client';

const TOPOLOGY_WRITE_LOCK_KEY = 76_021_849_501n;

/** Serializes cross-domain topology changes before they acquire row locks. */
export async function lockTopologyWrites(tx: Prisma.TransactionClient) {
  if (typeof tx.$executeRaw === 'function') {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${TOPOLOGY_WRITE_LOCK_KEY})`;
  } else if (typeof tx.$queryRaw === 'function') {
    // Lightweight unit-test doubles may expose only $queryRaw. Real Prisma
    // transactions always take the $executeRaw path to avoid decoding void.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${TOPOLOGY_WRITE_LOCK_KEY})`;
  }
}
