const fs = require('node:fs');
const path = require('node:path');

const generatedRuntime = path.join(__dirname, '..', 'dist', 'generated', 'prisma');

function visitJavaScriptFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);

    if (entry.isDirectory()) return visitJavaScriptFiles(entryPath);
    return entry.isFile() && entry.name.endsWith('.js') ? [entryPath] : [];
  });
}

if (!fs.existsSync(generatedRuntime)) {
  throw new Error(`Generated Prisma runtime was not found: ${generatedRuntime}`);
}

const files = visitJavaScriptFiles(generatedRuntime);
let rewrittenImports = 0;

for (const filePath of files) {
  const source = fs.readFileSync(filePath, 'utf8');
  const rewritten = source.replace(/(["'])(\.{1,2}\/[^"']+)\.ts\1/g, (_match, quote, specifier) => {
    rewrittenImports += 1;
    return `${quote}${specifier}.js${quote}`;
  });

  if (rewritten !== source) fs.writeFileSync(filePath, rewritten);
}

console.log(
  `Rewrote ${rewrittenImports} Prisma generated import(s) across ${files.length} compiled file(s).`,
);
