const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

// Ensure a non-empty public directory exists as Vercel's outputDirectory so
// compiled backend code in dist/ is never exposed as static HTTP files.
const publicDir = path.join(__dirname, '..', 'public');
fs.mkdirSync(publicDir, { recursive: true });
fs.writeFileSync(
  path.join(publicDir, 'robots.txt'),
  'User-agent: *\nDisallow: /\n',
  'utf8',
);

const dbUrl = (process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || '').trim();
if (!dbUrl) {
  console.log('Skipping prisma migrate deploy: DATABASE_URL is not configured yet.');
  process.exit(0);
}

console.log('Running prisma migrate deploy...');
execSync('npx prisma migrate deploy', {
  stdio: 'inherit',
  env: {
    ...process.env,
    DATABASE_URL: dbUrl,
  },
});
