/* probe-v138.mjs — fix138（2027-01-01 全面代码审查：级牌比较口径 / 顺牌 pass 推断 / 残局两手链）
 * 审查发现的真实 bug：
 *  ① guandan-ai.js 手写 `o === 15 ? 2 : (o === lv ? 16 : o)` 在打2(level=15) 时先命中
 *     15→2，把级牌 2 当全场最小牌——controlOf 与 leftoverContestable 的"外面能压"漏算级牌。
 *  ② leftoverContestable 组对/组三/炸弹检查用 `mem.left(r, [])`，把自己手里的牌也算成
 *     外面能接的牌（应传 restCards）。
 *  ③ coach/brain.js unseenBeaterCount 对子分支：循环 rr=lv 已计一次级牌，`if (r<16)`
 *     又单独计一次 → 级牌对子重复计数。
 *  ④ guandan-ai.js cannotBeatRecorded 与 coach/brain.js cannotBeat 级牌比较裸用 rank，
 *     打非2级牌时把级牌当小牌（对手不要过 A → 误推"我的级牌他也接不住"）。
 *  ⑤ 教练层 cannotBeat 顺子比较读 rank(null) 恒 -1，且 `r.len === play.len` 对顺子
 *     null !== undefined 恒 false → 顺子"不要过"推断整段失效。
 *
 * 用法：node test/probe-v138.mjs
 */
import assert from 'node:assert/strict';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { buildMemory, __test } from '../guandan-ai.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};

function makeSeen(hand, outside) {
  const inHand = new Set(hand);
  const seen = new Array(196).fill(0);
  const byKey = new Map();
  for (const c of C.makeDeck()) {
    if (inHand.has(c)) continue;
    const s = C.suitOf(c), r = C.rankOf(c);
    const k = s === 4 ? 'SJ' : s === 5 ? 'BJ' : r;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(c);
  }
  for (const [k, cs] of byKey) {
    const keep = outside[k] ?? 0;
    for (let i = keep; i < cs.length; i++) seen[cs[i]] = 1;
  }
  return seen;
}

console.log('probe-v138');

/* ── Z1 对子级牌不重复计数：打2，对8 外面只剩 8 张级牌2 → 能压的对子门数=1 ── */
check('ITEM-Z1 对子8 外面只剩级牌2 → unseenBeaterCount=1（不重复计 2）', () => {
  const hand = [mk(8, 0), mk(8, 1), mk(3, 0)];
  const seen = new Array(196).fill(0);
  for (const c of C.makeDeck()) {
    if (hand.includes(c)) continue;
    if (C.rankOf(c) === 15 && !C.isJoker(c)) continue;   // 级牌2 全留在外面
    seen[c] = 1;
  }
  const nb = B.unseenBeaterCount({ t: 'pair', rank: 8, cards: [mk(8, 0), mk(8, 1)] }, hand, seen, 15);
  assert.equal(nb, 1, `级牌对子重复计数：nb=${nb}`);
});

/* ── Z2 打2 时级牌 ord：单A，王已出完、级牌2还在外面 → 外面能压，control 必须 false ── */
check('ITEM-Z2 打2 单A（王出完、级牌2在外）→ controlOf=false', () => {
  const hand = [mk(14, 0), mk(3, 0)];
  const hist = [];
  for (const c of C.makeDeck()) if (C.suitOf(c) >= 4) hist.push({ cards: [c] });   // 4 张王全出完
  const ctx = { hand, mem: buildMemory(hist, 15), level: 15 };
  const ctrl = __test.controlOf({ t: 'single', rank: 14, cards: [mk(14, 0)] }, ctx);
  assert.equal(ctrl, false, '打2 时把级牌2当最小牌，误判单A封顶');
});

/* ── Z3 残局两手链：自己剩对A，外面只有单9/单J（不成对）→ 外面接不住 → false ── */
check('ITEM-Z3 leftoverContestable 剩对A、外面只有单9/单J → 接不住(false)', () => {
  const rest = [mk(14, 0), mk(14, 1)];
  const hand = [...rest, mk(3, 0)];
  const hist = [];
  for (const c of C.makeDeck()) {
    if (hand.includes(c)) continue;
    if (c === mk(9, 0) || c === mk(11, 0)) continue;   // 外面只剩两张单牌
    hist.push({ cards: [c] });
  }
  const mem = buildMemory(hist, 15);
  const risky = __test.leftoverContestable(rest, 15, mem, [1, 3], [3, 1, 0, 1]);
  assert.equal(risky, false, '把自己手里的对A也算成外面能接的对子');
});

/* ── Z4 AI 层 cannotBeatRecorded 级牌比较：打5，对手不要过 A → 我出级牌5 不能推"接不住" ── */
check('ITEM-Z4 打5 对手不要过A → cannotBeatRecorded(级牌5)=false', () => {
  const pm = __test.passMemory([{ seat: 1, t: 'single', rank: 14 }]);
  const r = __test.cannotBeatRecorded(pm, 1, { t: 'single', rank: 5 }, 5);
  assert.equal(r, false, '级牌5 被裸 rank 比较当成小牌，误推对手接不住');
});

/* ── Z5 教练层 readVoid：打5，对手不要过 A → 领出单5 不得误加 readVoid ── */
check('ITEM-Z5 教练层：打5 对手不要过A → 单5 不记 readVoid', () => {
  const LV5 = 5;
  const H5 = [mk(5, 0), mk(8, 0), mk(9, 1), mk(10, 2), mk(11, 3), mk(12, 0), mk(13, 1),
    mk(6, 2), mk(7, 3), mk(4, 0), mk(3, 1), mk(9, 2), mk(10, 0), mk(3, 3)];
  const seen5 = makeSeen(H5, { SJ: 2, BJ: 2, 15: 2, 14: 2, 13: 2, 12: 2, 11: 2, 10: 2, 9: 2, 8: 2, 7: 2, 6: 2, 5: 2, 4: 2, 3: 2 });
  B.advise({ myHand: H5, mySeat: 0, last: null, lastPlayer: null, lastWon: false,
    partnerSeat: 2, counts: [14, 10, 10, 10], totalLeft: 44, log: noLog,
    mem: createMemory(LV5, 0, H5), seen: seen5, level: LV5,
    passes: [{ seat: 1, t: 'single', rank: 14 }, { seat: 3, t: 'single', rank: 14 }],
    tributeCount: 0, tributeToPartner: [], endgame: null });
  const sc = (B.__dbg.last?.scored || []).find(x => x.p.t === 'single' && C.rankOf(x.p.cards[0]) === 5);
  assert(sc, '没找到单5候选');
  assert(!(sc.facts || []).some(f => f.k === 'readVoid'), '单5 被误加 readVoid（级牌被当小牌）');
});

/* ── Z6 教练层顺子推断：passLog 有 high 但旧版读 rank(null)；len 比较 null!==undefined 恒 false ── */
check('ITEM-Z6 顺子 readVoid：对手不要过10-A → 3-7 判接不住；不要过3-7 → 10-A 不判', () => {
  const H6 = [mk(10, 0), mk(11, 1), mk(12, 0), mk(13, 0), mk(14, 0),   // J 用红桃避免 10-A 变同花顺
    mk(3, 0), mk(4, 1), mk(5, 2), mk(6, 3), mk(7, 0), mk(8, 1), mk(9, 2)];
  const seen6 = makeSeen(H6, { SJ: 2, BJ: 2, 15: 2, 14: 3, 13: 3, 12: 3, 11: 3, 10: 3, 9: 3, 8: 3, 7: 3, 6: 3, 5: 3, 4: 3, 3: 3 });
  const runAdvise = (passes) => B.advise({
    myHand: H6, mySeat: 0, last: null, lastPlayer: null, lastWon: false,
    partnerSeat: 2, counts: [12, 10, 10, 10], totalLeft: 42, log: noLog,
    mem: createMemory(15, 0, H6), seen: seen6, level: 15, passes,
    tributeCount: 0, tributeToPartner: [], endgame: null,
  });
  // 对手不要过 10-A（high=14）→ 我出 3-7（high=7）应判接不住
  runAdvise([{ seat: 1, t: 'shunzi', high: 14, len: null }, { seat: 3, t: 'shunzi', high: 14, len: null }]);
  const scLow = (B.__dbg.last?.scored || []).find(x => x.p.t === 'shunzi' && x.p.high === 7);
  assert(scLow && (scLow.facts || []).some(f => f.k === 'readVoid'), '3-7 未被判 readVoid（顺子推断失效）');
  // 对手不要过 3-7（high=7）→ 我出 10-A（high=14）不得判接不住
  runAdvise([{ seat: 1, t: 'shunzi', high: 7, len: null }, { seat: 3, t: 'shunzi', high: 7, len: null }]);
  const scHigh = (B.__dbg.last?.scored || []).find(x => x.p.t === 'shunzi' && x.p.high === 14);
  assert(scHigh && !(scHigh.facts || []).some(f => f.k === 'readVoid'), '10-A 被误判 readVoid');
});

console.log(`probe-v138 结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
