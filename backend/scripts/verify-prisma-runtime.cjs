const path = require('node:path');

const clientPath = path.join(__dirname, '..', 'dist', 'generated', 'prisma', 'client.js');

try {
  const { PrismaClient } = require(clientPath);

  if (typeof PrismaClient !== 'function') {
    throw new TypeError('Generated Prisma Client does not export PrismaClient.');
  }

  console.log('Generated Prisma Client loads from the compiled backend runtime.');
} catch (error) {
  console.error('Compiled Prisma Client runtime verification failed.');
  console.error(error);
  process.exitCode = 1;
}
