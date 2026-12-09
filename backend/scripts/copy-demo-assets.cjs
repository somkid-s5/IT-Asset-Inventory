const fs = require('node:fs');
const path = require('node:path');

const srcDir = path.resolve(__dirname, '..', 'src', 'demo', 'static-assets');
const destDir = path.resolve(__dirname, '..', 'dist', 'demo', 'static-assets');

if (!fs.existsSync(srcDir)) {
  console.log('No demo static-assets directory found; skipping copy.');
  process.exit(0);
}

fs.mkdirSync(destDir, { recursive: true });
fs.cpSync(srcDir, destDir, { recursive: true, force: true });
console.log(`Copied demo static-assets to ${destDir}`);
