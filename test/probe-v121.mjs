/* probe-v121（2026-12-28，fix121 · Mate7 卓易通矮横屏"牌桌看不到、无滚动条"防复发）
 *
 * 根因：2440×1080 物理 / DPR≈2.08 → CSS 约 1174×478 的矮横屏下，
 * #tip 138 + 两行理牌建议 60 + 手牌区上留白 58 + 手牌 96 把 #table 挤成 0~51px，
 * 四个座位全被裁掉；且 html,body 固定高 + overflow:hidden、老内核又把 body.height
 * 写死为可视高，内容超出时既不显示牌桌也没有滚动条。
 *
 * 用法：node test/probe-v121.mjs
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const legacySrc = readFileSync(join(ROOT, 'js/legacy-compat.js'), 'utf8');
const css = html.slice(html.indexOf('<style>') + 7, html.indexOf('</style>'));
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const assert = (c, m) => { if (!c) throw new Error(m || 'assert'); };

const block520 = css.match(/@media\s*\(max-height:520px\)\s*\{([\s\S]*?)\n\}/);
const block400 = css.match(/@media\s*\(max-height:400px\)\s*\{([\s\S]*?)\n\}/);
const block460 = css.match(/@media\s*\(max-height:460px\)\s*\{([\s\S]*?)\n\}/);

check('ITEM-V1 矮横屏档存在且层叠顺序正确（460 → 520 → 400 → 大屏）', () => {
  assert(block520, '缺 @media (max-height:520px) 矮横屏档');
  assert(block460 && block400, '缺 460 或 400 档');
  const i460 = css.indexOf('@media (max-height:460px)');
  const i520 = css.indexOf('@media (max-height:520px)');
  const i400 = css.indexOf('@media (max-height:400px)');
  const iBig = css.indexOf('@media (min-width:1400px) and (min-height:760px)');
  assert(i460 < i520 && i520 < i400 && i400 < iBig, `档位顺序错误：${i460}/${i520}/${i400}/${iBig}`);
});

check('ITEM-V2 520 档压缩固定区并给牌桌保底高度', () => {
  const b = block520[1];
  const table = b.match(/#table\{([^}]*)\}/);
  assert(table && /min-height:132px/.test(table[1]), '牌桌未设 132px 保底高度');
  const tip = b.match(/#tip\{([^}]*)\}/);
  assert(tip && /max-height:55px/.test(tip[1]) && /line-height:1\.42/.test(tip[1]), '提示区未限高压缩（内滚）');
  assert(tip && /overscroll-behavior:contain/.test(tip[1]), '提示区缺滚动隔离');
  assert(/header\{padding:3px 8px/.test(b), '顶栏未压矮');
  assert(/#handwrap\{padding-top:40px\}/.test(b), '手牌区上留白未收紧');
  assert(/#hand\{min-height:76px\}/.test(b), '手牌区高度未收紧');
  const arr = b.match(/#arrTips\{([^}]*)\}/);
  assert(arr && /overflow-x:auto/.test(arr[1]) && /flex-wrap:nowrap/.test(arr[1]),
    '理牌建议未改单行横滑，矮屏会占两行');
  assert(/\.played\{[^}]*min-height:34px/.test(b), '出牌区未压缩');
  assert(/\.card\.sm\{width:36px;height:50px/.test(b), '小牌面未按矮屏缩小');
});

check('ITEM-V3 矮屏放不下时整页可滚（不再固定 100vh+overflow:hidden）', () => {
  const b = block520[1];
  assert(/html,body\{height:auto\}/.test(b), '未放开 html/body 固定高度');
  assert(/body\{min-height:100vh;overflow:visible\}/.test(b), '未允许整页滚动');
  assert(!/overflow:hidden/.test(b.match(/body\{[^}]*\}/)[0]), 'body 仍禁止滚动');
});

check('ITEM-V4 老 WebView 垫片改为 min-height 保底，不锁死 body 高度', () => {
  assert(!/doc\.body\.style\.height\s*=\s*h\s*\+\s*'px'/.test(legacySrc), '老内核仍把 body 高度写死');
  assert(/doc\.body\.style\.height\s*=\s*'auto'/.test(legacySrc), '老内核未放开 body 高度');
  assert(/doc\.body\.style\.minHeight\s*=\s*h\s*\+\s*'px'/.test(legacySrc), '老内核未按可视高保底');
});

check('ITEM-V5 超矮档收口：640×360 恰好一屏不溢出', () => {
  const b = block400[1];
  const m = b.match(/#table\{min-height:(\d+)px\}/);
  assert(m, '400 档未覆写牌桌保底高度');
  const h = +m[1];
  assert(h >= 100 && h <= 122, `400 档牌桌保底 ${h}px 不合理（应 100~122，360 高下刚好一屏）`);
});

check('ITEM-V6 限高提示区每次换提示都回到顶部', () => {
  const i = html.indexOf('el.scrollTop = 0;');
  assert(i > 0, 'setTip 未重置提示区滚动位置');
  const seg = html.slice(Math.max(0, html.indexOf('function setTip')), i);
  assert(seg.length < 4000 && !/\}\s*function\s+\w+/.test(seg), 'scrollTop 重置不在 setTip 末尾');
});

console.log(`\nprobe-v121：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
