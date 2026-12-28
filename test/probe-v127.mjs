/* probe-v127（2026-12-28，fix127 · 首次打开历史回放空白 / 长提示压扁四家牌面 / 滚动条不明显）
 *
 * 根因 1：cardEl() 无条件读全局 game.level；首次打开应用直接从「历史对局」进回放时
 *   game 尚未创建，rpRender() 在第一张牌处抛 TypeError，四家牌面全空（只剩一个"你 27 张"）。
 * 根因 2：#replay 是 flex 列，#rpBoard{flex:1} 里 .rp-seat 默认 flex-shrink:1；
 *   长建议把 #rpMid 撑高后 #rpBoard 被压扁，四个座位行缩成 10px 细线，牌面全看不见。
 * 根因 3：Android WebView 滚动条极细/自动淡出，各处滚动区域看不出能滚。
 * 修复：cardEl 支持 opts.level 并安全回退；rpRender 显式传存档级牌并保护 game?；
 *   .rp-seat{flex:0 0 auto} + 520 档紧凑四行 + 整层可滚；全局明显金色滚动条。
 *
 * 用法：node test/probe-v127.mjs
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import * as C from '../guandan-core.js';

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

check('ITEM-Q1 cardEl 无全局 game 时仍能画牌（opts.level 优先 + 安全回退）', () => {
  const st = html.indexOf('function cardEl(c, opts = {}) {');
  assert(st >= 0, '找不到 cardEl 定义');
  const en = html.indexOf('\nfunction ', st + 10);
  const src = html.slice(st, en > 0 ? en : st + 3000);
  const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace('game ? game.level', '');
  assert(!codeOnly.includes('game.level'), 'cardEl 仍有无保护 game.level 硬读');
  assert(/opts\.level\s*\?\?/.test(src), 'cardEl 未优先使用显式 level');
  assert(/typeof game\s*!==\s*'undefined'/.test(src), 'cardEl 未做 game 存在性判断');
  /* 真实执行 cardEl：沙箱里不提供 game/rp，验证首次打开历史回放路径不抛异常 */
  const sandbox = {
    rankOf: C.rankOf, suitOf: C.suitOf, isJoker: C.isJoker, isWildCard: C.isWildCard,
    RK_NAME: { 3: '3' }, SUIT_C: ['♠', '♥', '♦', '♣'],
    jokerSVG: () => '<svg></svg>', courtSVG: () => '<svg></svg>',
    document: { createElement: () => ({ className: '', innerHTML: '', classList: { add() {} } }) },
  };
  const cardEl = runInNewContext(src + '\ncardEl;', sandbox);
  const normal = cardEl(C.mkCard(7, 0, 0), { xs: true });
  assert(normal.innerHTML.includes('7'), '无 game 时普通牌未画出点数');
  const wild = cardEl(C.mkCard(3, 1, 0), { xs: true, level: 3 });
  assert(wild.innerHTML.includes('♥'), '显式 level 下逢人配花色未画出');
});

check('ITEM-Q2 rpRender 显式传存档级牌且不再硬读 game', () => {
  const seg = html.slice(html.indexOf('function rpRender()'), html.indexOf('/** 回放里的"当时建议 vs 最新引擎"对照块 */'));
  assert(seg.length > 100, '找不到 rpRender');
  assert(/const LV = rp\.level \?\? game\?\.level \?\? 15/.test(seg), 'rpRender 的 LV 未保护 game');
  assert(/const LVIDX = [^;]*game\?\.levelIdx/.test(seg), 'rpRender 的 LVIDX 未保护 game');
  assert(/game\?\.stepNotes/.test(seg), 'rpRender 的 notes 未保护 game');
  assert((seg.match(/cardEl\(c, \{ (?:xs|sm): true, level: LV \}\)/g) || []).length === 3,
    'rpRender 未把存档级牌 LV 传给全部 cardEl 调用');
});

check('ITEM-Q3 回放四家座位行不可被长建议压扁', () => {
  const seat = css.match(/(?:^|\n)\.rp-seat\{([^}]*)\}/);
  assert(seat && /flex:0 0 auto/.test(seat[1]), '.rp-seat 缺 flex:0 0 auto（长提示下会被压成细线）');
  const board = css.match(/(?:^|\n)#rpBoard\{([^}]*)\}/);
  assert(board && /overflow-y:auto/.test(board[1]), '#rpBoard 缺纵向滚动');
  const hands = css.match(/(?:^|\n)\.rp-hands\{([^}]*)\}/);
  assert(hands && /min-height:\d+px/.test(hands[1]), '.rp-hands 缺最小高度');
  assert(/#rpNote\{[^}]*max-height:36vh[^}]*overflow-y:auto/.test(css), '#rpNote 缺限高内滚');
});

check('ITEM-Q4 520 矮横屏回放紧凑四行且整层可滚', () => {
  assert(block520, '缺 520 矮横屏档');
  const b = block520[1];
  assert(/#replay\{overflow-y:auto/.test(b), '520 档回放层不可整体滚动');
  assert(/#rpBoard\{flex:0 0 auto/.test(b), '520 档 #rpBoard 未禁止压缩');
  assert(/\.card\.xs\{width:34px;height:46px/.test(b), '520 档回放牌面未紧凑化');
  assert(/#rpNote\{max-height:min\(22vh,96px\)/.test(b), '520 档长建议未限高');
  assert(/#rpMid\{flex:0 0 auto/.test(b), '520 档 #rpMid 未固定高度不挤压牌面');
});

check('ITEM-Q5 各处滚动条明显显示（无隐藏滚动条规则）', () => {
  assert(!/scrollbar-width\s*:\s*none/.test(css), '仍有 scrollbar-width:none 隐藏滚动条');
  assert(!/::-webkit-scrollbar\s*\{[^}]*display\s*:\s*none/.test(css), '仍有 ::-webkit-scrollbar display:none');
  assert(/scrollbar-width\s*:\s*auto/.test(css) && /scrollbar-color\s*:\s*#d4af37/.test(css), '缺新内核明显滚动条配色');
  const w = css.match(/::-webkit-scrollbar\{width:(\d+)px;height:(\d+)px/);
  assert(w && +w[1] >= 8 && +w[2] >= 8, '::-webkit-scrollbar 宽度不足 8px（不够明显）');
  const th = css.match(/::-webkit-scrollbar-thumb\{([^}]*)\}/);
  assert(th && /background:/.test(th[1]) && /border-radius:/.test(th[1]), '缺明显滚动条滑块样式');
  assert(/::-webkit-scrollbar-track\{/.test(css), '缺滚动条轨道样式');
});

if (fail) { console.log(`\nprobe-v127: ${pass} pass / ${fail} fail`); process.exit(1); }
console.log(`\nprobe-v127: ${pass} pass / 0 fail`);
