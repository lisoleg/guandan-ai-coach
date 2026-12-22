// fix110: apply generated icons/splash to android & ios native projects
import { writeFileSync, mkdirSync, rmSync, existsSync, readFileSync, copyFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePng } from './lib/png.mjs';
import { renderIcon } from './make-mobile-assets.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RES = join(ROOT, 'android/app/src/main/res');
const IOS = join(ROOT, 'ios/App/App/Assets.xcassets');

function roundMask(data, size) {
  const c = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - c, y + 0.5 - c);
      const cov = Math.max(0, Math.min(1, c - d + 0.5));
      const i = (y * size + x) * 4 + 3;
      data[i] = Math.round(data[i] * cov);
    }
  }
  return data;
}

function writeIcon(file, size, mode, round) {
  let data = renderIcon(size, { mode });
  if (round) data = roundMask(data, size);
  writeFileSync(file, encodePng(size, size, data));
}

// ---------- Android icons ----------
const DENS = [
  ['mdpi', 48, 108],
  ['hdpi', 72, 162],
  ['xhdpi', 96, 216],
  ['xxhdpi', 144, 324],
  ['xxxhdpi', 192, 432],
];
for (const [dpi, legacy, fg] of DENS) {
  const dir = join(RES, 'mipmap-' + dpi);
  writeIcon(join(dir, 'ic_launcher.png'), legacy, 'full', false);
  writeIcon(join(dir, 'ic_launcher_round.png'), legacy, 'full', true);
  writeIcon(join(dir, 'ic_launcher_foreground.png'), fg, 'foreground', false);
}

// ---------- Android splash: layer-list with centered logo ----------
for (const name of readdirSync(RES)) {
  if (/^drawable-(port|land)-/.test(name)) rmSync(join(RES, name), { recursive: true, force: true });
}
const oldSplash = join(RES, 'drawable', 'splash.png');
if (existsSync(oldSplash)) rmSync(oldSplash);
mkdirSync(join(RES, 'drawable-nodpi'), { recursive: true });
writeFileSync(join(RES, 'drawable-nodpi', 'splash_logo.png'), encodePng(384, 384, renderIcon(384, { mode: 'logo' })));
writeFileSync(join(RES, 'drawable', 'splash.xml'), [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<layer-list xmlns:android="http://schemas.android.com/apk/res/android">',
  '    <item><color android:color="#0b1220" /></item>',
  '    <item android:gravity="center">',
  '        <bitmap android:gravity="center" android:src="@drawable/splash_logo" />',
  '    </item>',
  '</layer-list>',
  '',
].join('\n'));
writeFileSync(join(RES, 'values', 'ic_launcher_background.xml'), [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<resources>',
  '    <color name="ic_launcher_background">#0B1220</color>',
  '</resources>',
  '',
].join('\n'));

// ---------- iOS icons & splash ----------
writeFileSync(join(IOS, 'AppIcon.appiconset', 'AppIcon-512@2x.png'), encodePng(1024, 1024, renderIcon(1024, { mode: 'full' })));
for (const f of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) {
  copyFileSync(join(ROOT, 'assets', 'splash.png'), join(IOS, 'Splash.imageset', f));
}

console.log('mobile assets applied to android/ and ios/');
