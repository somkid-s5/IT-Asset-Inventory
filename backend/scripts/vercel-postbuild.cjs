const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

// Ensure an empty public directory exists as Vercel's outputDirectory so
// compiled backend code in dist/ is never exposed as static HTTP files.
fs.mkdirSync(path.join(__dirname, '..', 'public'), { recursive: true });

const dbUrl = (process.env.DATABASE_URL || '').trim();
if (!dbUrl) {
  console.log('Skipping prisma migrate deploy: DATABASE_URL is not configured yet.');
  process.exit(0);
}

console.log('Running prisma migrate deploy...');
execSync('npx prisma migrate deploy', { stdio: 'inherit' });
