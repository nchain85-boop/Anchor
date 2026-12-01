// Copies the pure, dependency-free modules shared with the web app into functions/src/shared
// so server code uses exactly the same presence/permission/chore rules. Runs before every build.
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const dest = path.resolve(__dirname, '../src/shared');
const files = ['types/schema.ts', 'lib/time.ts', 'lib/presenceEngine.ts', 'lib/permissions.ts', 'lib/choreEngine.ts'];

fs.rmSync(dest, { recursive: true, force: true });
for (const rel of files) {
  const from = path.join(root, 'src', rel);
  const to = path.join(dest, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const banner = `// GENERATED from src/${rel} by functions/scripts/sync-shared.cjs — do not edit.\n`;
  fs.writeFileSync(to, banner + fs.readFileSync(from, 'utf8'));
}
console.log(`synced ${files.length} shared modules`);
