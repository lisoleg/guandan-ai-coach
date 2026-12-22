// fix110: generate app icon / splash PNGs with pure Node (no deps)
import { mkdirSync, writeFileSync, existsSync, readdirSync, copyFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePng } from './lib/png.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'assets');
const GOLD = [255, 213, 79], GOLD_DEEP = [212, 162, 39], GOLD_LIGHT = [255, 238, 170];
const NAVY = [11, 18, 32], RED = [213, 49, 44], RED_DEEP = [158, 26, 22];

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function blend(data, i, rgb, a) {
  if (a <= 0) return;
  if (a > 1) a = 1;
  const da = data[i + 3] / 255;
  const outA = a + da * (1 - a);
  if (outA <= 0) return;
  data[i] = Math.round((rgb[0] * a + data[i] * da * (1 - a)) / outA);
  data[i + 1] = Math.round((rgb[1] * a + data[i + 1] * da * (1 - a)) / outA);
  data[i + 2] = Math.round((rgb[2] * a + data[i + 2] * da * (1 - a)) / outA);
  data[i + 3] = Math.round(outA * 255);
}

function sdSeg(x, y, ax, ay, bx, by, r) {
  const pax = x - ax, pay = y - ay, bax = bx - ax, bay = by - ay;
  const h = clamp01((pax * bax + pay * bay) / (bax * bax + bay * bay));
  return Math.hypot(pax - bax * h, pay - bay * h) - r;
}

function sdRoundBox(x, y, cx, cy, hw, hh, r) {
  const dx = Math.abs(x - cx) - hw + r;
  const dy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

// Brand emblem: gold ring + inner disc + white card with red diamond + AI pill
function drawEmblem(data, S, cx, cy, scale) {
  const unit = 1024 / (S * scale);
  const cov = (d) => clamp01(0.5 - d / unit);
  const ang = -9 * Math.PI / 180;
  const ca = Math.cos(ang), sa = Math.sin(ang);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const lx = ((x + 0.5) / S * 1024 - cx) / scale;
      const ly = ((y + 0.5) / S * 1024 - cy) / scale;
      if (lx < -400 || lx > 400 || ly < -400 || ly > 400) continue;
      const i = (y * S + x) * 4;

      const rr = Math.hypot(lx, ly);
      let d = rr - 296;
      if (d < unit) {
        const col = mix([32, 68, 110], [9, 20, 40], clamp01((ly + 296) / 592));
        blend(data, i, col, cov(d));
      }
      d = Math.abs(rr - 310) - 13;
      if (d < unit) {
        const t = clamp01((ly + 323) / 646);
        const col = t < 0.5 ? mix(GOLD_LIGHT, GOLD, t * 2) : mix(GOLD, GOLD_DEEP, (t - 0.5) * 2);
        blend(data, i, col, cov(d));
      }

      const rx = lx * ca - ly * sa;
      const ry = lx * sa + ly * ca + 6;
      const dCard = sdRoundBox(rx, ry, 0, 0, 136, 182, 26);
      if (dCard < unit) {
        const col = mix([255, 255, 255], [224, 232, 242], clamp01((ry + 190) / 380));
        blend(data, i, col, cov(dCard));
        const dBorder = Math.abs(dCard + 4) - 3;
        if (dBorder < unit) blend(data, i, [150, 166, 184], cov(dBorder));
      }
      const dDia = Math.abs(rx) / 72 + Math.abs(ry + 14) / 98 - 1;
      if (dDia < 0.04) {
        const col = mix([234, 66, 56], RED_DEEP, clamp01((ry + 112) / 196));
        blend(data, i, col, clamp01(0.5 - dDia * 72 / unit));
      }

      const dPill = sdRoundBox(lx, ly, 0, 262, 124, 50, 50);
      if (dPill < unit) {
        const col = mix(GOLD_LIGHT, GOLD_DEEP, clamp01((ly - 212) / 100));
        blend(data, i, col, cov(dPill));
        const tx = lx + 7, ty = ly - 262;
        const dA = Math.min(
          sdSeg(tx, ty, -63, 24, -41, -24, 7),
          sdSeg(tx, ty, -19, 24, -41, -24, 7),
          sdSeg(tx, ty, -55, 9, -27, 9, 5)
        );
        if (dA < unit) blend(data, i, NAVY, cov(dA));
        const dI = Math.min(
          sdSeg(tx, ty, 37, -24, 37, 24, 7),
          sdSeg(tx, ty, 23, -24, 51, -24, 5),
          sdSeg(tx, ty, 23, 24, 51, 24, 5)
        );
        if (dI < unit) blend(data, i, NAVY, cov(dI));
      }
    }
  }
}

function drawBackground(data, S) {
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const nx = (x + 0.5) / S, ny = (y + 0.5) / S;
      const dx = nx - 0.5, dy = ny - 0.5;
      const t = clamp01(dx * 0.35 + dy * 0.95 + 0.5);
      let col = mix([30, 64, 104], [8, 15, 28], t);
      const glow = Math.pow(clamp01(1 - Math.hypot(nx - 0.5, ny - 0.32) / 0.62), 2);
      col = mix(col, [72, 126, 184], glow * 0.38);
      const vig = clamp01(Math.hypot(dx, dy) / 0.72);
      col = mix(col, [4, 8, 16], vig * 0.35);
      const i = (y * S + x) * 4;
      data[i] = Math.round(col[0]);
      data[i + 1] = Math.round(col[1]);
      data[i + 2] = Math.round(col[2]);
      data[i + 3] = 255;
    }
  }
}

export function renderIcon(size, opts = {}) {
  const mode = opts.mode || 'full';
  const data = Buffer.alloc(size * size * 4);
  if (mode === 'full') {
    drawBackground(data, size);
    drawEmblem(data, size, 512, 505, 0.90);
  } else if (mode === 'background') {
    drawBackground(data, size);
  } else if (mode === 'foreground') {
    drawEmblem(data, size, 512, 512, 0.60);
  } else if (mode === 'logo') {
    drawEmblem(data, size, 512, 512, 0.92);
  }
  return data;
}

const FONT = {
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function drawText(data, S, str, startX, startY, cell) {
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (x + 0.5) / S * 1024 - startX;
      const dy = (y + 0.5) / S * 1024 - startY;
      if (dx < 0 || dy < 0) continue;
      const col = Math.floor(dx / cell), row = Math.floor(dy / cell);
      if (row > 6) continue;
      const ch = Math.floor(col / 6), ci = col % 6;
      if (ci >= 5 || ch >= str.length) continue;
      const glyph = FONT[str[ch]];
      if (glyph && glyph[row][ci] === '1') {
        blend(data, (y * S + x) * 4, GOLD, 0.92);
      }
    }
  }
}

export function renderSplash(size) {
  const data = Buffer.alloc(size * size * 4);
  drawBackground(data, size);
  drawEmblem(data, size, 512, 430, 0.60);
  drawText(data, size, 'GUANDAN AI COACH', 132, 700, 8);
  return data;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  mkdirSync(OUT, { recursive: true });
  const jobs = [
    ['icon-only.png', 1024, () => renderIcon(1024, { mode: 'full' })],
    ['icon-foreground.png', 1024, () => renderIcon(1024, { mode: 'foreground' })],
    ['icon-background.png', 1024, () => renderIcon(1024, { mode: 'background' })],
    ['splash.png', 2732, () => renderSplash(2732)],
    ['splash-dark.png', 2732, () => renderSplash(2732)],
  ];
  for (const [name, size, render] of jobs) {
    writeFileSync(join(OUT, name), encodePng(size, size, render()));
    console.log('wrote assets/' + name);
  }
}
