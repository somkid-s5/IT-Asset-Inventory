const { execSync } = require('node:child_process');

const dbUrl = (process.env.DATABASE_URL || '').trim();
if (!dbUrl) {
  console.log('Skipping prisma migrate deploy: DATABASE_URL is not configured yet.');
  process.exit(0);
}

console.log('Running prisma migrate deploy...');
execSync('npx prisma migrate deploy', { stdio: 'inherit' });
