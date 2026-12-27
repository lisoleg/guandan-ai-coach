/* probe-v124：轮次改为从第 1 轮起算 + 去掉理牌建议条（fix124，2026-12-28）
 *
 * 用户两条反馈：
 *  ①"还是应该从第一轮开始"——轮次从第 1 轮起算：引擎 trickNo 仍按领出次数计（新局 0、
 *    首墩领出 1、之后每墩 +1），页面统一显示 max(1, trickNo)：开局（未开墩）即第 1 轮，
 *    首墩领出后仍第 1 轮，下一墩第 2 轮；不得回退到 0 起，也不得再出现 +1 偏移。
 *  ②"这部分内容可以去掉"（截图：手牌上方一排理牌建议 chip）——移除整个理牌建议条
 *    #arrTips：容器 / CSS chip 样式 / renderArrTips 渲染与调用 / 教学文案里的承诺；
 *    但"选中建议牌"的高亮角标 .card.sug 与 coach/arrange.js 的 wildSuggestions 模块保留。
 *
 * 用法：node test/probe-v124.mjs
 */
import { GuandanGame } from '../guandan-game.js';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const gs = readFileSync(join(ROOT, 'guandan-game.js'), 'utf8');
const css = html.slice(html.indexOf('<style>') + 7, html.indexOf('</style>'));
const block520 = css.match(/@media\s*\(max-height:520px\)\s*\{([\s\S]*?)\n\}/);
const block460 = css.match(/@media\s*\(max-height:460px\)\s*\{([\s\S]*?)\n\}/);
const block400 = css.match(/@media\s*\(max-height:400px\)\s*\{([\s\S]*?)\n\}/);
const blockBig = css.match(/@media\s*\(min-width:1400px\)\s*and\s*\(min-height:760px\)\s*\{([\s\S]*?)\n\}/);

let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const assert = (c, m) => { if (!c) throw new Error(m || 'assert'); };

/* ── ① 轮次：从第 1 轮起算 ── */
check('ITEM-X1 受控单墩：新局 0 → 首墩领出 1（第 1 轮）→ 墩内不变 → 第二墩 2', () => {
  const g = new GuandanGame({ level: 2, rules: { tribute: false }, seed: 11, autoMs: 0, onEvent: () => {} });
  g._aiDrive = () => {};
  g.auto = false;
  assert(g.trickNo === 0, `新局 trickNo=${g.trickNo}（应为 0，页面显示第 1 轮）`);
  const s0 = g.turn;
  const lead = () => {
    const combo = g._findCombo([g.hands[s0][0]], null);
    assert(combo, '领出单张构造失败');
    g._apply(s0, combo, {});
  };
  lead();
  assert(g.trickNo === 1, `首墩领出后 trickNo=${g.trickNo}（应为 1）`);
  for (let i = 1; i <= 3; i++) g._pass((s0 + i) % 4, {});
  assert(g.trickNo === 1, `墩内过牌后 trickNo=${g.trickNo}（应保持 1）`);
  assert(g.last === null, '全员过后 last 未清空');
  lead();
  assert(g.trickNo === 2, `第二墩领出后 trickNo=${g.trickNo}（应为 2）`);
});

check('ITEM-X2 整局 auto：终局 trickNo = 领出墩数（第 1 轮起算无偏移）', () => {
  const g = new GuandanGame({ level: 2, rules: { tribute: false }, seed: 42, aiSeat0: true, autoMs: 0, onEvent: () => {} });
  let steps = 0;
  while (!g.isOver() && steps < 4000) { g.aiStep(); steps++; }
  assert(g.isOver(), '整局未跑完');
  let leads = 0, fresh = true;
  for (const s of g.replay) {
    if (s.kind === 'play') { if (fresh) { leads++; fresh = false; } }
    else if (s.kind === 'renew') fresh = true;
  }
  assert(leads >= 1, '领出墩数为 0');
  assert(g.trickNo === leads, `trickNo=${g.trickNo} leads=${leads}（应相等）`);
});

check('ITEM-X3 页面从第 1 轮起算：初始 1、syncRound 用 max(1,n)、无 +1 偏移', () => {
  assert(/id="hRound">1</.test(html), '#hRound 初始值不是 1');
  assert(/function syncRound\(\)\s*\{[\s\S]{0,400}?Math\.max\(1,\s*n\)/.test(html), 'syncRound 未用 Math.max(1, n)');
  assert(!/trickNo\s*\|\|\s*1/.test(html), '页面仍有 trickNo||1 回退');
  assert(!/trickNo[^\n]{0,25}\+\s*1/.test(html), '页面仍有 trickNo+1 偏移');
  assert(/this\.trickNo\s*=\s*0/.test(gs) && /if \(!this\.last\) \{ this\.trickNo\+\+;/.test(gs), '引擎 trickNo 初值/递增不符');
  assert(!/this\.trickNo\s*=\s*-1/.test(gs), '引擎仍残留 -1 初值');
});

check('ITEM-X4 deal/play/mem 三处统一 syncRound（新局立即回到第 1 轮，且单一写入口）', () => {
  const refs = (html.match(/\$\('hRound'\)/g) || []).length;
  const writes = (html.match(/\.textContent\s*=\s*Math\.max\(1,\s*n\)/g) || []).length;
  assert(refs === 1 && writes === 1, `hRound 引用=${refs} 写入=${writes}`);
  assert(/case 'deal':[\s\S]{0,400}?syncRound\(\)/.test(html), 'deal 未同步轮次（会残留上局轮次）');
  assert(/case 'mem':[^\n]*syncRound\(\)/.test(html), 'mem 未同步轮次');
  assert(/syncRound\(\)\s*;\s*\/\/ fix124：第几轮牌/.test(html), 'play 未同步轮次');
});

/* ── ② 理牌建议条整体移除 ── */
check('ITEM-X5 理牌建议条容器/渲染/调用已全部移除', () => {
  assert(!/id="arrTips"/.test(html), 'HTML 仍残留 #arrTips 容器');
  assert(!/renderArrTips/.test(html), 'JS 仍残留 renderArrTips');
  assert(!/arrTips/.test(html), '页面仍残留 arrTips 引用');
});

check('ITEM-X6 chip 样式已移除，但"选中建议牌"高亮 .card.sug 保留', () => {
  assert(!/^\.sug\{/m.test(css), '仍残留 .sug chip 样式');
  assert(!/\.sug:hover/.test(css) && !/\.sug\.wild/.test(css), '仍残留 .sug:hover / .sug.wild');
  assert(/\.card\.sug\{/.test(css) && /\.card\.sug::before\{content:'建议'/.test(css), '.card.sug 建议牌高亮被误删');
  assert(/el\.classList\.add\('sug'\)/.test(html), '建议牌高亮类名使用点丢失');
});

check('ITEM-X7 各媒体档位不残留 #arrTips / .sug chip 规则', () => {
  for (const [name, blk] of [['460', block460], ['520', block520], ['400', block400], ['大屏', blockBig]]) {
    assert(blk, `找不到 ${name} 档`);
    assert(!/#arrTips/.test(blk[1]), `${name} 档仍残留 #arrTips`);
    assert(!/^\s*\.sug\{/m.test(blk[1]), `${name} 档仍残留 .sug chip 样式`);
  }
});

check('ITEM-X8 手牌区只留 #hand；教学文案不再承诺列出逢人配配法', () => {
  assert(/<div id="hand"><\/div>/.test(html), '手牌容器缺失');
  assert(!/列出逢人配配法/.test(html), '教学文案仍承诺理牌建议条内容');
  assert(/"⚡一键理牌"优先把同花顺理出来。/.test(html), '一键理牌文案被误改');
});

check('ITEM-X9 只删 UI：coach/arrange.js 的 wildSuggestions 保持导出可单测', () => {
  assert(existsSync(join(ROOT, 'coach/arrange.js')), 'coach/arrange.js 缺失');
  const ar = readFileSync(join(ROOT, 'coach/arrange.js'), 'utf8');
  assert(/export function wildSuggestions\b/.test(ar), 'wildSuggestions 导出被误删');
  assert(!/wildSuggestions/.test(html), 'index.html 仍 import 未使用的 wildSuggestions');
});

console.log(`\nprobe-v124: ${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
