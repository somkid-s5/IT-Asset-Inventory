import { Prisma } from '../generated/prisma/client';
import { lockTopologyWrites } from './topology-write-lock';

describe('lockTopologyWrites', () => {
  it('executes the advisory lock without attempting to deserialize its void result', async () => {
    const statements: string[] = [];
    const executeRaw = jest.fn((strings: TemplateStringsArray) => {
      statements.push(strings.join(''));
      return Promise.resolve(1);
    });
    const queryRaw = jest.fn().mockResolvedValue([]);
    const tx = {
      $executeRaw: executeRaw,
      $queryRaw: queryRaw,
    } as unknown as Prisma.TransactionClient;

    await lockTopologyWrites(tx);

    expect(executeRaw).toHaveBeenCalledTimes(1);
    expect(statements[0]).toContain('pg_advisory_xact_lock');
    expect(queryRaw).not.toHaveBeenCalled();
  });
});
