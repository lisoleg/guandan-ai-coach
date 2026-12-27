/* probe-v125（2026-12-28，fix125 · 矮横屏"本局结束对话框显示不全且无法滚动"防复发）
 *
 * 根因：#overPanel 绝对定位在 #table 内（#table{overflow:hidden}）。矮横屏 520 档下
 * #table 保底 132px，而结束面板有"名次 + 升段 + 双评级"文字和 5 个按钮（会折成 2~3 行），
 * 高度 200~280px；超出部分直接被 #table 裁掉（历史对局/下一局/重新设置 被切），
 * 且面板自身没有限高与 overflow-y，用户既看不到完整按钮也滚不动。
 * 修复：基础样式给面板 max-height/max-width + overflow-y:auto 兜底；520 档改为
 * position:fixed 居中于视口（脱离 #table 裁剪）、限高 calc(100vh - 10px) 内滚并收紧
 * 标题/说明/按钮尺寸；400 超矮档再收紧一档。
 *
 * 用法：node test/probe-v125.mjs
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const css = html.slice(html.indexOf('<style>') + 7, html.indexOf('</style>'));
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const assert = (c, m) => { if (!c) throw new Error(m || 'assert'); };

const block520 = css.match(/@media\s*\(max-height:520px\)\s*\{([\s\S]*?)\n\}/);
const block400 = css.match(/@media\s*\(max-height:400px\)\s*\{([\s\S]*?)\n\}/);
const baseRule = css.match(/(?:^|\n)#overPanel\{([^}]*)\}/);

check('ITEM-Y1 基础结束面板限高限宽并允许自身滚动（不再被 #table 裁切）', () => {
  assert(baseRule, '缺 #overPanel 基础样式');
  const r = baseRule[1];
  assert(/max-height:calc\(100% - 12px\)/.test(r), '基础样式缺 max-height 限高');
  assert(/max-width:calc\(100% - 12px\)/.test(r), '基础样式缺 max-width 限宽');
  assert(/overflow-y:auto/.test(r), '基础样式缺 overflow-y:auto');
  assert(/overscroll-behavior:contain/.test(r), '缺滚动隔离 overscroll-behavior:contain');
  assert(/-webkit-overflow-scrolling:touch/.test(r), '缺触摸惯性滚动');
});

check('ITEM-Y2 520 矮横屏档结束面板固定于视口居中、脱离 #table 裁剪', () => {
  assert(block520, '缺 520 矮横屏档');
  const m = block520[1].match(/#overPanel\{([^}]*)\}/);
  assert(m, '520 档未覆写 #overPanel');
  const r = m[1];
  assert(/position:fixed/.test(r), '520 档结束面板未改 position:fixed（仍被 #table overflow:hidden 裁掉）');
  assert(/max-height:calc\(100vh - 10px\)/.test(r), '520 档未按视口高度限高');
  assert(/max-width:calc\(100vw - 16px\)/.test(r), '520 档未按视口宽度限宽');
  assert(/overflow-y:auto/.test(r), '520 档结束面板不可滚动');
  assert(/z-index:8/.test(r), '520 档层级应低于 #setup(9)/复盘(10)，高于牌桌元素');
  // 基础规则的居中定位必须仍可用
  assert(/left:50%/.test(baseRule[1]) && /transform:translate\(-50%,-50%\)/.test(baseRule[1]), '缺水平垂直居中');
});

check('ITEM-Y3 520/400 档收紧结束面板尺寸，5 个按钮不必滚也能看全', () => {
  const b = block520[1];
  const title = b.match(/#overTitle\{font-size:(\d+)px\}/);
  const btn = b.match(/#overBtns button\{padding:(\d+)px (\d+)px;font-size:(\d+)px/);
  assert(title && +title[1] <= 16, '520 档结束标题未缩小');
  assert(btn && +btn[3] <= 12 && +btn[1] <= 6, '520 档结束按钮未缩小');
  assert(/#overBtns\{gap:6px\}/.test(b), '520 档按钮间距未收紧');
  assert(block400, '缺 400 超矮档');
  const b4 = block400[1];
  assert(/#overPanel\{[^}]*padding:8px 12px/.test(b4), '400 档未再收紧面板内边距');
  assert(/#overBtns button\{[^}]*font-size:11px/.test(b4), '400 档未再收紧按钮字号');
});

check('ITEM-Y4 结束面板按钮齐全（复盘/回放/历史/下一局/重新设置）且都在面板内', () => {
  const seg = html.slice(html.indexOf('<div id="overPanel">'), html.indexOf('<div id="peek2">'));
  assert(seg.length > 0, '找不到 #overPanel 结构');
  for (const t of ['openReview()', 'openReplay(0)', 'openHistory()', 'id="btnNext"', 'backToSetup()']) {
    assert(seg.includes(t), `结束面板缺少按钮 ${t}`);
  }
  assert(seg.includes('id="overSub"') && seg.includes('id="overTitle"'), '结束面板缺标题/说明节点');
});

check('ITEM-Y5 新局/重开时结束面板仍会收起，不残留覆盖层', () => {
  assert(/hideSeatLefts\(\); \$?\('?overPanel'?\)\.classList\.remove\('on'\)/.test(html)
    || /classList\.remove\('on'\);\s*\/\/ 新局/.test(html), '新局未收起结束面板');
  const n = (html.match(/classList\.remove\('on'\)\s*;\s*(\/\/[^\n]*)?/g) || []).length;
  assert(n >= 2, `结束面板关闭点不足：${n}`);
});

if (fail) { console.log(`\nprobe-v125: ${pass} pass / ${fail} fail`); process.exit(1); }
console.log(`\nprobe-v125: ${pass} pass / 0 fail`);
