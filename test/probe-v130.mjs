/* probe-v130.mjs — fix130 五条积压反馈固化（2026-12-29）
 * ① 手上有三个炸弹，可以考虑炸了拿牌权（多炸开路 bombInitiative）
 * ② 只有一个炸弹、10 在同花顺就没有四个 10（炸弹账本与最佳组牌同源、不双计）
 * ③ 应该出4/应该出10慢慢来（大单张领出 bigLeadEarly、级牌/王单张节约）
 * ④ 小单张出了用级牌收（级牌留收判据 + fix106 王出完豁免）
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { bombLedger } from '../coach/tactics.js';
import { arrangeHand } from '../coach/arrange.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

const runFree = (hand, counts, lv) => {
  const mem = createMemory(lv, 0, hand);
  const pool = C.makeDeck().filter(id => !hand.includes(id));
  const seen = new Array(196).fill(0);
  let pi = 0;
  for (const s2 of [1, 2, 3]) {
    const cs = pool.slice(pi, pi += 27 - counts[s2]);
    mem.play({ seat: s2, cards: cs });
    for (const c of cs) seen[c]++;
  }
  const r = B.advise({ myHand: hand, mySeat: 0, last: null, lastPlayer: -1,
    partnerSeat: 2, counts, totalLeft: counts.reduce((a, b) => a + b, 0),
    log: noLog, mem, seen, level: lv, passes: [] });
  return r;
};

console.log('probe-v130');

/* ── Z1 三炸在手敢开炸：多炸候选不再被 hardLeadEarly 一刀切 ── */
const H1 = [
  mk(4,0),mk(4,1),mk(4,2),mk(4,3),
  mk(7,0),mk(7,1),mk(7,2),mk(7,3),
  mk(13,0),mk(13,1),mk(13,2),mk(13,3),
  mk(3,0),mk(5,2),mk(6,3),mk(8,1),mk(9,2),mk(10,3),mk(11,1),mk(12,2),
  mk(3,1),mk(5,3),mk(6,2),mk(8,3),mk(9,3),mk(10,2),
];
const r1 = runFree(H1, [27,19,17,21], 2);
check('ITEM-Z1 三炸在手：炸弹候选记 bombInitiative、不被 hardLeadEarly 剪掉', () => {
  const bombs = (B.__dbg.last?.scored || []).filter(x => x.p.t === 'bomb');
  assert(bombs.length >= 1, '精算池里没有炸弹候选');
  const init = bombs.filter(x => (x.facts || []).some(f => f.k === 'bombInitiative'));
  assert(init.length >= 1, '三个炸弹在手却没记 bombInitiative');
  assert(!init.some(x => (x.facts || []).some(f => f.k === 'hardLeadEarly')),
    '多炸开路仍被 hardLeadEarly 重罚');
  assert(r1 && !r1.error, 'advise 返回异常');
});

/* ── Z2 炸弹账本按最佳组牌：同花顺拿走的 10 不再算四个 10 ── */
const seenIds = new Map();
const uq = (r, s) => {
  const d = seenIds.get(r + '-' + s) || 0;
  seenIds.set(r + '-' + s, d + 1);
  return mk(r, s, d);
};
check('ITEM-Z2 同花顺 9♠-K♠ 拿走 10♠ + 三张10♥：账本不列"4张10"', () => {
  const handA = [uq(9,0),uq(10,0),uq(11,0),uq(12,0),uq(13,0),
    uq(10,2),uq(10,2),uq(10,2),
    uq(3,1),uq(3,1),uq(4,1),uq(4,1),uq(5,1),uq(5,1),uq(6,1),uq(6,1),uq(7,1)];
  const led = bombLedger(handA, 2);
  const g = arrangeHand(handA, 2).groups;
  assert(!(led.items || []).some(it => it.kind === 'bomb' && it.rank === 10),
    '10♠ 已在同花顺里，账本却仍列 10 炸');
  assert((led.items || []).some(it => it.kind === 'tonghua' && it.high >= 13),
    '账本未列黑桃同花顺');
  assert(g.some(x => x.kind === 'tonghua'), '最佳组牌未列同花顺');
  assert(led.playable === (led.items || []).length, '账本总数与条目不一致');
});
check('ITEM-Z3 配补同花顺 10♠J♠K♠A♠+配 + 三张10♥：账本与组牌只认一门炸', () => {
  const seenB = new Map();
  const uqB = (r, s) => {
    const d = seenB.get(r + '-' + s) || 0;
    seenB.set(r + '-' + s, d + 1);
    return mk(r, s, d);
  };
  const handB = [uqB(10,0),uqB(11,0),uqB(13,0),uqB(14,0),uqB(2,2),
    uqB(10,2),uqB(10,2),uqB(10,2),
    uqB(3,1),uqB(3,1),uqB(4,1),uqB(4,1),uqB(5,1),uqB(5,1)];
  const led = bombLedger(handB, 2);
  const g = arrangeHand(handB, 2).groups;
  const hard = g.filter(x => ['bomb', 'tonghua', 'saturn'].includes(x.kind));
  assert(led.playable === 1, `只应有一门炸，实报 ${led.playable}`);
  assert(hard.length === 1, `最佳组牌硬牌应只有一门，实有 ${hard.length}`);
  assert(hard[0].kind === 'bomb' && /10/.test(hard[0].label || ''),
    `账本与组牌口径不一致：${hard[0].kind}:${hard[0].label}`);
});

/* ── Z4 慢慢来：有硬资产时不急着领大单张 ── */
const H3 = [
  mk(14,0),mk(14,1),mk(14,2),mk(14,3),
  mk(2,0), mk(3,0), mk(4,0), mk(5,0), mk(6,0),
  mk(9,0),mk(9,1), mk(10,0),mk(10,1),mk(11,0),mk(11,1),
];
const r3 = runFree(H3, [15,20,18,22], 2);
check('ITEM-Z4 有 AAAA 炸托底：领大单 A 记 bigLeadEarly（慢慢来）', () => {
  const aSingle = (B.__dbg.last?.scored || []).find(x =>
    x.p.t === 'single' && C.rankOf(x.p.cards[0]) === 14);
  assert(aSingle, '精算池里没有单 A 候选');
  assert((aSingle.facts || []).some(f => f.k === 'bigLeadEarly'),
    '领大单未记 bigLeadEarly');
  assert(r3.combo && C.rankOf(r3.combo.cards[0]) < 14, '仍推荐先领大单 A');
});

/* ── Z5 静态契约 ── */
check('ITEM-Z5 源码：三处新判据 + fix106 王出完豁免均在位', () => {
  const b = src('../coach/brain.js');
  assert(/bombInitiative/.test(b), '缺 bombInitiative');
  assert(/\|\| bombInitiative\)/.test(b) && /&& !bombInitiative\)/.test(b),
    'bombInitiative 未同时接入 must 与 hardLeadEarly 豁免');
  assert(/k: 'lvWaste'/.test(b) && /k: 'lvHoldForRecapture'/.test(b) && /k: 'bigLeadEarly'/.test(b),
    '级牌节约/大单慢出判据缺失');
  assert(/unseenBeaterCount\(p, myHand, seen, lv\) > 0/.test(b),
    '级牌节约未豁免 fix106（王出完级牌是全场最大）');
});

console.log(`probe-v130：${pass} 通过 / ${fail} 失败`);
if (fail) process.exitCode = 1;
