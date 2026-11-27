/**
 * Bygger en fristående enfilsversion av appen (all CSS och JS inbäddad, ingen service worker).
 * Används för att publicera/öppna appen där bara en HTML-fil kan levereras.
 *
 *   npm run build:single   →   dist-single/lastsimulator.html
 *
 * --fragment: utelämnar <!doctype>/<html>/<head>/<body> (för värdar som själva lägger till dem).
 */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const fragment = process.argv.includes('--fragment');
const outDir = 'dist-single-build';
execSync(`npx vite build --outDir ${outDir} --emptyOutDir`, {
  stdio: 'inherit',
  env: { ...process.env, STLS_NO_PWA: '1' },
});

const html = readFileSync(join(outDir, 'index.html'), 'utf8');
const css = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="\.?\/?([^"]+)"[^>]*>/g)].map((m) => readFileSync(join(outDir, m[1]), 'utf8'));
const js = [...html.matchAll(/<script[^>]+src="\.?\/?([^"]+)"[^>]*><\/script>/g)].map((m) => readFileSync(join(outDir, m[1]), 'utf8'));
if (!css.length || !js.length) throw new Error('Hittade inte CSS/JS i bygget');
const icon = readFileSync('public/icon.svg', 'utf8');
const iconUri = `data:image/svg+xml,${encodeURIComponent(icon)}`;
// "</script" i inbäddad kod skulle avsluta skript-taggen i förtid.
const safeJs = js.map((s) => s.replace(/<\/script/gi, '<\\/script')).join('\n');

const head = `<title>Lastsimulator</title>
<meta name="claude:viewport-fit-sides" content="cover">
<meta name="theme-color" content="#0b0f14">
<link rel="icon" href="${iconUri}">
<style>${css.join('\n')}</style>`;
const body = `<div id="root"></div>
<script type="module">${safeJs}</script>`;

const out = fragment
  ? `${head}\n${body}\n`
  : `<!doctype html>\n<html lang="sv">\n<head>\n<meta charset="UTF-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n${head}\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
mkdirSync('dist-single', { recursive: true });
const file = join('dist-single', fragment ? 'lastsimulator-fragment.html' : 'lastsimulator.html');
writeFileSync(file, out);
console.log(`Skrev ${file} (${(out.length / 1024).toFixed(0)} kB)`);
