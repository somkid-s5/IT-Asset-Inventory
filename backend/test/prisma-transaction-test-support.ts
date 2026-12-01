/**
 * Adds the transaction surface used by PrismaService to focused unit-test doubles.
 * Existing callbacks retain their transaction delegates; only missing raw SQL
 * hooks are filled with no-op mocks so lock SQL stays outside unit scope.
 */
export function installPrismaTransactionTestSupport<T extends object>(
  prisma: T,
): T {
  const client = prisma as Record<string, unknown>;

  const withRawQuery = (value: unknown): unknown => {
    if (typeof value !== 'object' || value === null) return value;
    const transaction = value as Record<string, unknown>;
    if (typeof transaction.$queryRaw !== 'function') {
      transaction.$queryRaw = jest.fn().mockResolvedValue([]);
    }
    if (typeof transaction.$executeRaw !== 'function') {
      transaction.$executeRaw = jest.fn().mockResolvedValue(1);
    }
    return value;
  };

  withRawQuery(prisma);
  const originalTransaction = client.$transaction;
  if (typeof originalTransaction === 'function') {
    client.$transaction = jest.fn(
      (callback: (transaction: unknown) => unknown, ...args: unknown[]) =>
        Promise.resolve(
          originalTransaction.call(
            prisma,
            (transaction: unknown) => callback(withRawQuery(transaction)),
            ...args,
          ),
        ),
    );
  } else {
    client.$transaction = jest.fn(
      (callback: (transaction: unknown) => unknown) =>
        Promise.resolve(callback(prisma)),
    );
  }

  return prisma;
}
