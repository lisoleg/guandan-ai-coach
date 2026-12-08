/* fix36 探针 S0：浏览器卡死复现（2026-11-22）
 * 根因：guandan-ai.js decide 守门条件直接引用 process.env——浏览器没有 process，
 * AI 手牌 ≤12 张（截图1左手AI 10张）时抛 ReferenceError → aiLoop 定时器断排 → 永久卡死。
 * 本探针把 globalThis.process 置 undefined 模拟浏览器，复现并验证修复。 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText } from '../guandan-core.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);

/* ── 复现场景（截图1）：左手AI 10张，跟右手AI 的三个A，对家已过 ── */
const A10 = [
  mk(4, 0), mk(4, 1), mk(5, 2), mk(6, 0), mk(7, 1),
  mk(8, 3), mk(9, 0), mk(10, 2), mk(10, 3), mk(12, 0),
];
const tripleA = { t: 'triple', rank: 14, cards: [mk(14,0,0), mk(14,1,0), mk(14,2,0)] };

// 模拟浏览器：无 process
const savedProcess = globalThis.process;
globalThis.process = undefined;

let pass = 0, fail = 0;
function check(name, fn) {
  try { const ok = fn(); if (ok) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name); } }
  catch (e) { fail++; console.log('FAIL', name, '——异常:', e.message); }
}

check('浏览器无 process 时 decide(10张跟三A) 不抛异常', () => {
  const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });
  g._aiDrive = () => {};
  g.hands = [Array(13).fill(0).map((_, i) => mk(3 + i, 0, 1)), Array(13).fill(0).map((_, i) => mk(4 + i, 1, 1)), Array(13).fill(0).map((_, i) => mk(5 + i, 2, 1)), A10];
  g.hands[3] = A10;
  g.phase = PHASE.PLAY;
  g.turn = 3;
  g.last = tripleA; g.lastPlayer = 2;
  const ai = g.ais[3];
  const ctx = {
    hand: A10, last: tripleA, lastPlayer: 2, nextSeat: 0, nextCount: 13,
    counts: [13, 13, 13, 10], totalLeft: 49, history: [], passes: [],
  };
  const play = ai.decide(ctx);          // 修复前：ReferenceError: process is not defined
  return play === null || (play && Array.isArray(play.cards));
});

check('浏览器无 process 时 decide(10张自由出) 不抛异常', () => {
  const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });
  g._aiDrive = () => {};
  g.phase = PHASE.PLAY;
  const ai = g.ais[3];
  const ctx = { hand: A10, last: null, lastPlayer: -1, nextSeat: 0, nextCount: 13, counts: [13, 13, 13, 10], totalLeft: 49, history: [], passes: [] };
  const play = ai.decide(ctx);
  return play === null || (play && Array.isArray(play.cards) && play.cards.length > 0);
});

globalThis.process = savedProcess;

/* ── 修复兜底：aiStep decide 抛异常 → 自动最小合法牌，回合推进 ── */
check('aiStep 兜底：decide 抛异常不炸整局', () => {
  const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });
  g._aiDrive = () => {};
  g.hands = [Array(13).fill(0).map((_, i) => mk(3 + i, 0, 1)), Array(13).fill(0).map((_, i) => mk(4 + i, 1, 1)), Array(13).fill(0).map((_, i) => mk(5 + i, 2, 1)), A10];
  g.phase = PHASE.PLAY; g.turn = 3;
  g.last = tripleA; g.lastPlayer = 2;
  g.ais[3].decide = () => { throw new Error('模拟浏览器 process 崩溃'); };
  const r = g.aiStep();
  return r && (r.action === 'pass' || r.action === 'play');
});

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
