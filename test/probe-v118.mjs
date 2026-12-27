/* probe-v118（2026-12-26，fix117 · 华为 Mate7 老 WebView UI 适配）
 *
 * 根因：Mate7 系统 WebView（Chromium 51~80）不支持 inset(87+)、flex gap(84+)、
 * env()(69+)，且横屏 640×360 超矮视口缺少对应档位；老内核 CSSOM 会丢弃
 * gap 声明，运行时读不到间距，必须用显式间距表生成 margin 垫片。
 *
 * 用法：node test/probe-v118.mjs
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LEGACY_GAP_MAP, LEGACY_GAP_OVERRIDES, effectiveGapEntries,
  viewportVars, buildLegacyGapCss, detectLegacyCss, applyLegacyCompat,
} from '../js/legacy-compat.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const css = html.slice(html.indexOf('<style>') + 7, html.indexOf('</style>'));
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};

/** 提取样式表顶层规则块（含 @media 内规则），返回 {selector, body, media} */
function parseRules(text) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m, media = '';
  for (const line of text.split('\n')) {
    const mm = line.match(/@media\s*\(([^)]+)\)\s*\{/);
    if (mm) media = mm[1];
    if (line.trim() === '}' && media) media = '';
  }
  // 按行追踪 media 归属（简单可靠：本样式表 @media 块均为单行开头/单行结尾）
  let curMedia = '';
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    const mm = line.match(/^@media\b(.+)\{$/);
    if (mm) { curMedia = (mm[1].match(/\(([^)]+)\)/g) || []).map(s => s.slice(1, -1)).join(','); continue; }
    if (line === '}' && curMedia) { curMedia = ''; continue; }
    if (!line || line.startsWith('/*') || line.startsWith(':root')) continue;
    const r = line.match(/^([^{}]+)\{([^{}]*)\}$/);
    if (r) out.push({ selector: r[1].trim(), body: r[2], media: curMedia });
  }
  void m; void re; void media;
  return out;
}
const rules = parseRules(css);

check('ITEM-M1 所有 inset 声明已替换为 top/right/bottom/left 四方向兜底', () => {
  const insetRules = rules.filter(r => /\binset\s*:/.test(r.body));
  if (insetRules.length) throw new Error('仍有裸 inset 声明：' + insetRules.map(r => r.selector).join(', '));
  const fixed = rules.filter(r => /position\s*:\s*fixed/.test(r.body) && /top\s*:\s*0\s*;/.test(r.body));
  if (!fixed.length) throw new Error('未找到全屏覆盖层规则');
  const sides = ['top', 'right', 'bottom', 'left'];
  for (const r of fixed) {
    const decls = r.body.split(';').map(s => s.trim().split(':')[0].trim());
    for (const side of sides) {
      if (!decls.includes(side)) throw new Error(`${r.selector} 缺 ${side} 兜底`);
    }
  }
  // 内联 JS 里的样式字符串也不能漏
  const inline = html.slice(html.indexOf('</style>'));
  for (const line of inline.split('\n')) {
    if (/\binset\s*:/.test(line) && !/top:0;right:0;bottom:0;left:0/.test(line)) {
      throw new Error('内联样式仍有裸 inset：' + line.trim().slice(0, 80));
    }
  }
});

check('ITEM-M2 env() 安全区前均有非 env 字面量兜底', () => {
  const envRules = rules.filter(r => /\benv\(/.test(r.body));
  if (!envRules.length) throw new Error('未找到安全区适配');
  for (const r of envRules) {
    const decls = r.body.split(';').map(s => s.trim()).filter(Boolean);
    for (const d of decls) {
      if (!/\benv\(/.test(d)) continue;
      const prop = d.split(':')[0].trim();
      if (!decls.some(x => x.split(':')[0].trim() === prop && !/env\(/.test(x))) {
        throw new Error(`${r.selector} 的 ${prop} 缺字面量兜底`);
      }
    }
  }
});

check('ITEM-M3 牌面/操作栏所有 var() 声明前均有字面量兜底', () => {
  const key = ['.card', '.card .rk', '.card .st', '.card .mid', '#handwrap', '#hand', '#bar', '#bar button'];
  for (const sel of key) {
    const r = rules.find(x => x.selector === sel && !x.media);
    if (!r) throw new Error(`缺基础规则 ${sel}`);
    const decls = r.body.split(';').map(s => s.trim()).filter(Boolean);
    for (const d of decls) {
      if (!/var\(--/.test(d)) continue;
      const prop = d.split(':')[0].trim();
      const idx = decls.indexOf(d);
      if (!decls.slice(0, idx).some(x => x.split(':')[0].trim() === prop && !/var\(/.test(x))) {
        throw new Error(`${sel} 的 ${prop} 缺字面量兜底`);
      }
    }
  }
});

check('ITEM-M4 Mate7 超矮档（max-height:400px）存在且位于全部基础规则之后', () => {
  const xs = rules.filter(r => r.media === 'max-height:400px');
  if (!xs.length) throw new Error('缺 max-height:400px 档');
  const lastBasic = rules.map((r, i) => ({ r, i })).filter(x => !x.r.media).pop();
  const firstXs = rules.findIndex(r => r.media === 'max-height:400px');
  if (firstXs < lastBasic.i) throw new Error('超矮档位于基础规则之前，字面量会被覆盖');
  const card = xs.find(r => r.selector === '.card');
  const hand = xs.find(r => r.selector === '#hand');
  const bar = xs.find(r => r.selector === '#bar');
  if (!card || !hand || !bar) throw new Error('超矮档缺牌面/手牌区/操作栏规则');
  const w = +(card.body.match(/width:(\d+)px/) || [])[1];
  const h = +(card.body.match(/height:(\d+)px/) || [])[1];
  const mh = +(hand.body.match(/min-height:(\d+)px/) || [])[1];
  if (!(w <= 40 && h <= 56 && mh <= 64)) throw new Error(`超矮档尺寸过大：${w}×${h} / hand=${mh}`);
  const v = viewportVars(360, 640);
  if (parseInt(v['--cw']) !== w || parseInt(v['--ch']) !== h) {
    throw new Error('js 档位变量与 CSS 超矮档不一致');
  }
});

check('ITEM-M5 老内核 gap 间距表与 CSS 源码逐条一致（无漏项无漂移）', () => {
  const flexSelectors = new Set(rules.filter(r => /display:\s*(inline-)?flex/.test(r.body))
    .map(r => r.selector.replace(/\.on$/, '')));
  const hasRealGap = (body) => {
    const gs = [...body.matchAll(/\bgap\s*:\s*([^;]+)/g)].map(x => x[1].trim());
    return gs.length > 0 && !/^0(px)?$/.test(gs[gs.length - 1]);
  };
  const flexGaps = rules.filter(r => !r.media && hasRealGap(r.body)
    && (flexSelectors.has(r.selector) || /display:\s*(inline-)?flex/.test(r.body)));
  const declared = new Map(flexGaps.map(r => [r.selector, r]));
  const listed = new Set(LEGACY_GAP_MAP.map(e => e[0]));
  for (const [sel, gap, dir] of LEGACY_GAP_MAP) {
    const r = declared.get(sel);
    if (!r) throw new Error(`间距表多出 CSS 不存在的规则：${sel}`);
    const gaps = [...r.body.matchAll(/\bgap\s*:\s*([^;]+)/g)].map(x => x[1].trim());
    const gapVal = gaps[gaps.length - 1];
    if (gapVal !== gap) throw new Error(`${sel} gap 不一致：CSS=${gapVal} 表=${gap}`);
    const dirs = [...r.body.matchAll(/flex-direction\s*:\s*([^;]+)/g)].map(x => x[1].trim());
    const actualDir = dirs.length && dirs[dirs.length - 1].indexOf('column') === 0 ? 'column' : 'row';
    if (actualDir !== dir) throw new Error(`${sel} 方向不一致：CSS=${actualDir} 表=${dir}`);
  }
  for (const sel of declared.keys()) {
    if (!listed.has(sel)) throw new Error(`CSS 中存在未收录进间距表的 flex gap 规则：${sel}`);
  }
  for (const r of flexGaps) {
    if (r.media) throw new Error(`媒体查询内的 flex gap 需单列覆写：${r.selector} @${r.media}`);
  }
  // 超矮档覆写表须与 CSS 逐条一致
  const xs = new Map(rules.filter(r => r.media === 'max-height:400px' && /\bgap\s*:/.test(r.body))
    .map(r => [r.selector, r.body.match(/\bgap\s*:\s*([^;]+)/)[1].trim()]));
  for (const [sel, gap] of Object.entries(LEGACY_GAP_OVERRIDES['max-height:400px'])) {
    if (xs.get(sel) !== gap) throw new Error(`超矮档 ${sel} gap 不一致：CSS=${xs.get(sel)} 表=${gap}`);
  }
});

check('ITEM-M6 buildLegacyGapCss 按 Mate7 视口输出正确 margin（含 var 与档位覆写）', () => {
  const xs = buildLegacyGapCss(effectiveGapEntries(360, 640), viewportVars(360, 640));
  if (!xs.includes('#bar > * + *{margin-left:8px!important}')) throw new Error('Mate7 640×360 下 #bar 间距未缩到 8px');
  if (!xs.includes('.zone > * + *{margin-top:5px!important}')) throw new Error('纵向 .zone 间距未转 margin-top');
  if (!xs.includes('#setup > * + *{margin-top:8px!important}')) throw new Error('开局页间距未缩到 8px');
  const wide = buildLegacyGapCss(effectiveGapEntries(720, 1280), viewportVars(720, 1280));
  if (!wide.includes('#bar > * + *{margin-left:22px!important}')) throw new Error('大屏 #bar 间距应为 22px');
  if (!wide.includes('#setup > * + *{margin-top:14px!important}')) throw new Error('大屏开局页间距应为 14px');
});

check('ITEM-M7 detectLegacyCss / applyLegacyCompat 在新旧内核行为正确', () => {
  const modern = { CSS: { supports: () => true } };
  const legacy = { CSS: { supports: () => false }, innerHeight: 360, innerWidth: 640,
    addEventListener: () => {} };
  const d = detectLegacyCss(modern);
  if (d.gap || d.inset || d.env || d.vars) throw new Error('现代内核误判为老内核');
  if (applyLegacyCompat({}, modern) !== false) throw new Error('现代内核不应注入补丁');
  const els = new Map();
  const doc = {
    documentElement: { className: '' },
    body: { style: {} },
    head: { appendChild: (el) => els.set(el.id, el) },
    getElementById: (id) => els.get(id) || null,
    createElement: () => ({ id: '', textContent: '' }),
  };
  if (applyLegacyCompat(doc, legacy) !== true) throw new Error('老内核未应用补丁');
  const patch = els.get('legacyGapPatch');
  if (!patch || !patch.textContent.includes('#bar > * + *{margin-left:8px!important}')) {
    throw new Error('老内核未注入 gap 垫片');
  }
  // fix121：不再写死 height（矮横屏下内容高于视口会被裁掉且无滚动条），
  // 改为 min-height 保底 + height:auto，让内容放不下时整页可滚。
  if (doc.body.style.height !== 'auto') throw new Error('老内核不应锁死 body 高度');
  if (doc.body.style.minHeight !== '360px') throw new Error('老内核未按可视高保底 body');
  if (!doc.documentElement.className.includes('legacy-css')) throw new Error('未打 legacy-css 标记');
});

check('ITEM-M8 垫片已接入 index.html 与 mobile/www 构建清单', () => {
  if (!html.includes("from './js/legacy-compat.js'")) throw new Error('index.html 未引入垫片');
  if (!html.includes('applyLegacyCompat()')) throw new Error('index.html 未调用 applyLegacyCompat');
  const build = readFileSync(join(ROOT, 'scripts/build-mobile-www.mjs'), 'utf8');
  if (!build.includes("'js/legacy-compat.js'")) throw new Error('build-mobile-www 清单漏垫片');
  if (!existsSync(join(ROOT, 'js/legacy-compat.js'))) throw new Error('缺 js/legacy-compat.js');
});

console.log(`\nprobe-v118：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
