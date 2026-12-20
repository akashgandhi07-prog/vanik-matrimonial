#!/usr/bin/env node
/**
 * Build guard for the installable app and the member help line. Fails the build if:
 *   - the web manifest, its icons or the index.html links that make the site installable break;
 *   - public/sw.js starts caching (it is network-only on purpose, so deploys are never stale);
 *   - the member dashboard stops showing the register's contact email (members could not find
 *     who to contact, feedback Dec 2026).
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const pub = (p) => join(ROOT, 'public', p.replace(/^\//, ''));
const errors = [];
const fail = (msg) => errors.push(msg);

function pngSize(file) {
  const b = readFileSync(file);
  if (b.toString('ascii', 1, 4) !== 'PNG') return null;
  return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
}

function checkIcon(src, sizes) {
  const file = pub(src);
  if (!existsSync(file)) return fail(`icon ${src} is missing from public/`);
  const actual = pngSize(file);
  if (actual !== sizes) fail(`icon ${src} is ${actual ?? 'not a PNG'}, manifest/head says ${sizes}`);
}

// Manifest
let manifest = null;
try {
  manifest = JSON.parse(readFileSync(pub('manifest.webmanifest'), 'utf8'));
} catch (e) {
  fail(`public/manifest.webmanifest is missing or invalid JSON: ${e.message}`);
}
if (manifest) {
  for (const key of ['name', 'short_name', 'start_url', 'scope', 'theme_color', 'background_color']) {
    if (!manifest[key]) fail(`manifest is missing "${key}"`);
  }
  if (manifest.display !== 'standalone') fail('manifest "display" must be "standalone"');
  const icons = manifest.icons ?? [];
  for (const icon of icons) checkIcon(icon.src, icon.sizes);
  const has = (sizes, purpose) =>
    icons.some((i) => i.sizes === sizes && (i.purpose ?? 'any').split(' ').includes(purpose));
  if (!has('192x192', 'any')) fail('manifest needs a 192x192 "any" icon');
  if (!has('512x512', 'any')) fail('manifest needs a 512x512 "any" icon');
  if (!has('512x512', 'maskable')) fail('manifest needs a 512x512 "maskable" icon');
}

// index.html head (copied into every prerendered page and app.html)
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
if (!/<link rel="manifest" href="\/manifest\.webmanifest"/.test(html)) fail('index.html must link /manifest.webmanifest');
if (!/<link rel="apple-touch-icon" href="\/apple-touch-icon\.png"/.test(html)) {
  fail('index.html must link /apple-touch-icon.png');
} else {
  checkIcon('/apple-touch-icon.png', '180x180');
}
if (!/<meta name="theme-color"/.test(html)) fail('index.html is missing <meta name="theme-color">');

// Service worker: present, handles fetch, and never caches.
const swPath = pub('sw.js');
if (!existsSync(swPath)) {
  fail('public/sw.js is missing');
} else {
  const sw = readFileSync(swPath, 'utf8');
  if (!/addEventListener\(\s*['"]fetch['"]/.test(sw)) fail('public/sw.js must have a fetch handler');
  if (/caches\.open|cache\.put|cache\.add/.test(sw)) {
    fail('public/sw.js must not cache responses: stale pages would outlive deploys and fixes');
  }
}
if (!/serviceWorker\.register\(\s*['"]\/sw\.js['"]/.test(readFileSync(join(ROOT, 'src/lib/installApp.ts'), 'utf8'))) {
  fail('src/lib/installApp.ts no longer registers /sw.js');
}

// Members must always see who to contact.
if (!/<MemberHelpFooter\s*\/>/.test(readFileSync(join(ROOT, 'src/pages/MemberShell.tsx'), 'utf8'))) {
  fail('src/pages/MemberShell.tsx must render <MemberHelpFooter /> (the register contact email for members)');
}

if (errors.length) {
  console.error('check-app-shell failed:\n' + errors.map((e) => `  - ${e}`).join('\n'));
  process.exit(1);
}
console.log('check-app-shell: manifest, icons, service worker and member help line OK');
