/**
 * Förbereder Windows-appen: bygger den fristående enfilsversionen och kopierar den till desktop/app/index.html.
 *   npm run desktop:prepare   (därefter: cd desktop && npm ci && npm run dist:win)
 */
import { execSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

execSync('node scripts/build-single.mjs', { stdio: 'inherit' });
mkdirSync('desktop/app', { recursive: true });
copyFileSync('dist-single/lastsimulator.html', 'desktop/app/index.html');
// Versionen i desktop/package.json följer huvudprojektet.
const root = JSON.parse(readFileSync('package.json', 'utf8'));
const pkg = JSON.parse(readFileSync('desktop/package.json', 'utf8'));
if (pkg.version !== root.version) {
  pkg.version = root.version;
  writeFileSync('desktop/package.json', `${JSON.stringify(pkg, null, 2)}\n`);
}
console.log(`desktop/app/index.html klar (v${root.version})`);
