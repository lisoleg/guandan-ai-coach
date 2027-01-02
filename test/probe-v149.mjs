/* probe-v149.mjs —— fix149 头游级炸弹/同花顺：炸完只剩一手必须炸，不许用「让对家争牌权」劝不要
 * 场景来自用户 2027-01-02 实战截图（打2、A♠2♠3♠4♠5♠ + 6♦7♦8♦9♦10♦、桌上左手AI对3）。
 * 另锁 fix55-D 原口径（炸完仍剩 ≥2 手全硬牌、对手深 → 保留让牌）与对手快走完必管。
 * 用法：node test/probe-v149.mjs
 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';

const LV = 15; // 打 2 → levelRank(0)=15（rank15 即自然2，此局为级牌）
const c = (r, s) => C.mkCard(r, s, 0);
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

function run(hand, counts, last, lastPlayer, seenExtra = []) {
  const seen = new Array(196).fill(0);
  for (const id of seenExtra) seen[id] = 1;
  for (const cd of last.cards) seen[cd] = 1;
  const r = B.advise({
    myHand: hand, mySeat: 0, last, lastPlayer, partnerSeat: 2, counts,
    totalLeft: counts.reduce((a, b) => a + b, 0), log: noLog,
    mem: createMemory(LV, 0, hand), seen, level: LV, passes: [],
  });
  return { r, dbg: B.__dbg.last };
}
const allText = (r) => `${r.text || ''}|${(r.reasons || []).join('|')}|${(r.story || []).join('|')}|${r.altText || ''}`;

/* 截图手牌：黑桃 A2345(含级牌2) + 方块 6-10，两手同花顺 = 2 手走完 */
const shotHand = [
  c(14, 0), c(15, 0), c(3, 0), c(4, 0), c(5, 0),
  c(6, 2), c(7, 2), c(8, 2), c(9, 2), c(10, 2),
];
const shotLast = { t: 'pair', rank: 3, cards: [c(3, 1), c(3, 3)] };
const shotSeen = [110, 125];
for (let s = 0; s < 4; s++) {
  const id15 = c(15, s), id3 = c(3, s);
  if (!shotHand.includes(id15)) shotSeen.push(id15);
  if (!shotHand.includes(id3) && !shotLast.cards.includes(id3)) shotSeen.push(id3);
}

/* ── ITEM-1：截图场景 → 炸掉一手同花顺拿牌权，下一手直接上游（旧码劝不要） ── */
check('ITEM-1 炸完只剩一手即头游：必出同花顺，解释带 2→1 手数字账', () => {
  const { r, dbg } = run(shotHand, [10, 19, 17, 11], shotLast, 1, shotSeen);
  assert(!r.pass && r.combo && r.combo.t === 'tonghua',
    `应出同花顺压对3，实际 ${r.combo ? C.comboText(r.combo, LV) : '(pass)'}`);
  const best = (dbg.usable || [])[0];
  assert(best && best.after === 1, `选中项应炸完只剩 1 手，实际 after=${best?.after}`);
  const txt = allText(r);
  assert(txt.includes('2 手压到 1 手') || txt.includes('2 手') && txt.includes('1 手'), '解释必须带手数账');
  assert(!txt.includes('几 手'), '不许出现「几 手」模糊数字');
});

/* ── ITEM-2：fix55-D 回归保护——炸完还剩 2 手全硬牌、对手深 → 仍按「让对家争牌权」劝不要 ── */
check('ITEM-2 fix55-D 保留：炸完剩 ≥2 手全硬牌且对手深 → 不炸', () => {
  /* 三手同花顺：A2345♠ / 6-10♦ / 7-J♣（互不借牌） */
  const hand = [
    c(14, 0), c(15, 0), c(3, 0), c(4, 0), c(5, 0),
    c(6, 2), c(7, 2), c(8, 2), c(9, 2), c(10, 2),
    c(7, 3), c(8, 3), c(9, 3), c(10, 3), c(11, 3),
  ];
  const last = { t: 'pair', rank: 3, cards: [c(3, 1), c(3, 3)] };
  const { r, dbg } = run(hand, [15, 12, 12, 12], last, 1, [110, 125]);
  const best = (dbg.usable || [])[0];
  assert(r.pass || (best && (best.facts || []).some(f => f.k === 'hardRestHold')),
    `剩 2 手全硬牌且对手深时仍应留炸（fix55-D），实际 ${r.combo ? C.comboText(r.combo, LV) : '(pass)'}`);
});

/* ── ITEM-3：对手快走完（≤4 张）→ 即使炸完剩 ≥2 手也必须管 ── */
check('ITEM-3 对手剩4张：炸完剩2手也必管（oppMin>6 门控不成立）', () => {
  const hand = [
    c(14, 0), c(15, 0), c(3, 0), c(4, 0), c(5, 0),
    c(6, 2), c(7, 2), c(8, 2), c(9, 2), c(10, 2),
    c(7, 3), c(8, 3), c(9, 3), c(10, 3), c(11, 3),
  ];
  const last = { t: 'pair', rank: 3, cards: [c(3, 1), c(3, 3)] };
  const { r, dbg } = run(hand, [15, 4, 12, 12], last, 1, [110, 125]);
  assert(!r.pass && r.combo, `对手剩 4 张必须管住，实际 ${r.combo ? C.comboText(r.combo, LV) : '(pass)'}`);
  const best = (dbg.usable || [])[0];
  assert(!(best && (best.facts || []).some(f => f.k === 'hardRestHold')),
    '对手到危险线时不该挂 hardRestHold');
});

/* ── ITEM-4：对家冲游领牌不抢——fix149 不把「让对家」松绑成抢对家牌权 ── */
check('ITEM-4 对家领出冲游 → 仍让位，不因头游级炸弹松绑抢牌权', () => {
  const last = { t: 'pair', rank: 6, cards: [c(6, 0), c(6, 1)] };
  const { r, dbg } = run(shotHand, [10, 11, 3, 19], last, 2, [110, 125]);
  const best = (dbg.usable || [])[0];
  assert(r.pass || (r.yield && r.yield.text) || (best && (best.facts || []).some(f => f.k === 'yieldPartner' || f.k === 'bombOverPartner')),
    `对家剩 3 张领出时应让位，实际 ${r.combo ? C.comboText(r.combo, LV) : '(pass)'}`);
});

console.log(`\nprobe-v149: ${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
