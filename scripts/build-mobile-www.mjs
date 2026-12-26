// Build mobile/www: copy only runtime files needed by index.html (for Capacitor webDir)
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'mobile', 'www');

const REQUIRED_FILES = [
  'index.html',
  'guandan-core.js',
  'guandan-game.js',
  'guandan-ai.js',
  'guandan-partner.js',
  'guandan-archive.js',
  'guandan-teach.js',
  'coach/arrange.js',
  'coach/brain.js',
  'coach/explain.js',
  'coach/tactics.js',
  'coach/lookahead.js',
  'coach/protect.js',
  'coach/tracker.js',
  'coach/tips.js',
  'coach/hand-view.js',
  'coach/partner-voice.js',
  'js/sfx.js',
  'js/ads.js',
  'js/native-shell.js',
  'js/legacy-compat.js',
  'js/hand-layout.js',
];
const COPY_DIRS = ['coach', 'js'];

function copyTree(src, dst) {
  mkdirSync(dst, { recursive: true });
  for (const name of readdirSync(src)) {
    const s = join(src, name), d = join(dst, name);
    if (statSync(s).isDirectory()) copyTree(s, d);
    else writeFileSync(d, readFileSync(s));
  }
}

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

writeFileSync(join(OUT, 'index.html'), readFileSync(join(ROOT, 'index.html')));
for (const f of readdirSync(ROOT)) {
  if (/^guandan-.*\.js$/.test(f)) writeFileSync(join(OUT, f), readFileSync(join(ROOT, f)));
}
for (const d of COPY_DIRS) copyTree(join(ROOT, d), join(OUT, d));

const missing = REQUIRED_FILES.filter((f) => !existsSync(join(OUT, f)));
if (missing.length) {
  console.error('MISSING runtime files: ' + missing.join(', '));
  process.exit(1);
}

const files = walk(OUT);
const totalKB = Math.round(files.reduce((n, f) => n + statSync(f).size, 0) / 1024);
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
writeFileSync(join(OUT, 'build-info.json'), JSON.stringify({
  version: pkg.version,
  builtAt: new Date().toISOString(),
  files: files.length + 1,
}, null, 2) + '\n', 'utf8');
console.log('mobile/www built: ' + (files.length + 1) + ' files, ' + totalKB + ' KB');
