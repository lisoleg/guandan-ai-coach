/* probe-v148.mjs —— fix148 教练引擎与实战 AI fix147 三教义同口径（行为锁定）：
 *   ① R1 喂头游领单：对家剩 1~2 张、对手 >2、有孤立散单 → 自由领出必领最小单
 *      （旧码 fix58-2 推对子/对10，两套 AI 口径相反——旧码必挂）；
 *   ② 对子让位：对家剩 2 + 手上有孤立散单 → 对子/多张候选让位（旧码推对55）；
 *   ③ 防截胡：对家剩 4~6 领出不硬 + 我零拆普通牌 → 接住且文案带「截胡」数字账
 *      （旧码文案只说"主攻抢节奏"，无截胡口径——旧码必挂）；
 *   ④ 防截胡不越界：对家剩 ≤2 仍让（收官让位优先，与实战 AI 一致）；
 *   ⑤ smallPress 文案去自相矛盾：推荐小单时不再说"要么不要"（旧码必挂）；
 *   ⑥ 无散单豁免：手上全是成组时不强制领单（fix58-2 教义豁免口径，回归保护）。
 * 用法：node test/probe-v148.mjs
 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';

const LV = 2;
const c = (r, s) => C.mkCard(r, s, 0);
const c2 = (r, s) => C.mkCard(r, s, 1);
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

function run(hand, counts, last = null, lastPlayer = null) {
  const seen = new Array(196).fill(0);
  for (const cd of last ? last.cards : hand) seen[cd] = 1;
  const r = B.advise({
    myHand: hand, mySeat: 0, last, lastPlayer, partnerSeat: 2, counts,
    totalLeft: counts.reduce((a, b) => a + b, 0), log: noLog,
    mem: createMemory(LV, 0, hand), seen, level: LV, passes: [],
  });
  return { r, dbg: B.__dbg.last };
}
const comboName = (r) => (r.combo ? C.comboText(r.combo, LV) : '(pass)');
const allText = (r) => `${r.text || ''}|${(r.reasons || []).join('|')}|${(r.story || []).join('|')}|${r.altText || ''}`;

/* ── ITEM-1：R1 喂头游领单——对家剩 2、有孤立散单 → 领最小单（旧码推对10） ── */
check('ITEM-1 R1：对家剩2+孤立散单3 → 领单3，解释带喂牌优先级', () => {
  const hand = [
    c(3, 0), c(9, 0),
    c(13, 0), c(13, 1),
    c(14, 0), c(14, 2),
    c(8, 0), c(8, 1), c(8, 2),
    c(7, 0), c(7, 1), c(7, 2), c(7, 3),
    c(6, 0), c(6, 1), c(6, 2), c(6, 3),
    c(10, 0), c(10, 1), c(10, 2), c(10, 3),
    c2(4, 0), c2(5, 1), c2(9, 2), c2(12, 0), c2(14, 3),
  ];
  const { r } = run(hand, [hand.length, 12, 2, 10]);
  assert(r.combo && r.combo.t === 'single' && C.rankOf(r.combo.cards[0]) === 3,
    `应领最小散单3，实际 ${comboName(r)}`);
  assert(allText(r).includes('对家只剩 2 张'), '解释应带对家剩牌数字');
  const s3 = (dbg0(r).scored || []).find(x => x.p.t === 'single' && x.p.cards[0] === hand[0]);
  assert(s3 && s3.facts.some(f => f.k === 'partnerFeedPlan' && f.n === 2),
    '选中候选应带 partnerFeedPlan(n=2) fact');
});
/* helper：拿最近一次 __dbg */
function dbg0() { return B.__dbg.last; }

/* ── ITEM-2：对子让位——对家剩2、手里同时有孤立散单3 与小对55 → 推单3 不推对55 ── */
check('ITEM-2 对子让位：对家剩2+散单3+小对55 → 出单3（旧码出对55）', () => {
  const hand = [
    c(3, 0), c(5, 0), c(5, 1),
    c(13, 0), c(13, 1),
    c(14, 0), c(14, 2),
    c(8, 0), c(8, 1), c(8, 2),
    c(7, 0), c(7, 1), c(7, 2), c(7, 3),
    c2(4, 0), c2(5, 2), c2(9, 2), c2(12, 0), c2(14, 3),
  ];
  const { r } = run(hand, [hand.length, 12, 2, 10]);
  assert(r.combo && r.combo.t === 'single' && C.rankOf(r.combo.cards[0]) === 3,
    `有散单时对子应让位，应领单3，实际 ${comboName(r)}`);
});

/* ── ITEM-3：防截胡——对家剩4领对6、我有零拆对8 → 接住且文案带「截胡」 ── */
check('ITEM-3 防截胡：对家剩4领对6+零拆对8 → 接住，文案带截胡账', () => {
  const hand = [
    c(5, 0), c(5, 1),
    c(13, 0), c(13, 1),
    c(14, 0), c(14, 2),
    c(8, 0), c(8, 1), c(8, 2),
    c(10, 0), c(10, 1), c(10, 2), c(10, 3),
    c2(4, 0), c2(5, 2), c2(9, 2), c2(12, 0), c2(14, 3),
  ];
  const last = { t: 'pair', rank: 6, cards: [c(6, 0), c(6, 1)] };
  const { r } = run(hand, [hand.length, 12, 4, 10], last, 2);
  assert(!r.pass && r.combo, `应接住防截胡，实际 ${comboName(r)}`);
  assert(allText(r).includes('截胡'), '文案应带防截胡口径');
});

/* ── ITEM-4：防截胡不越界——对家剩2领小对 → 不挂截胡文案（收官让位优先） ── */
check('ITEM-4 对家剩2领出 → 不触发防截胡加分（剩≤2 让位口径不变）', () => {
  const hand = [
    c(5, 0), c(5, 1),
    c(13, 0), c(13, 1),
    c(14, 0), c(14, 2),
    c(8, 0), c(8, 1), c(8, 2),
    c(10, 0), c(10, 1), c(10, 2), c(10, 3),
    c2(4, 0), c2(5, 2), c2(9, 2), c2(12, 0), c2(14, 3),
  ];
  const last = { t: 'pair', rank: 3, cards: [c(3, 2), c(3, 3)] };
  const { r, dbg } = run(hand, [hand.length, 12, 2, 10], last, 2);
  const best = (dbg.usable || [])[0];
  const hasGuard = best && (best.facts || []).some(f => f.k === 'guardRush');
  assert(!hasGuard, '对家剩2时不应触发 guardRush（收官让位优先）');
});

/* ── ITEM-5：smallPress 文案——推荐小单时不再说"要么不要" ── */
check('ITEM-5 smallPress：出9 时文案不再自相矛盾（无"要么不要"）', () => {
  const hand = [
    c(9, 0), c(14, 2),
    c(6, 0), c(6, 1), c(6, 2), c(6, 3),
    c(12, 0), c(12, 1), c(12, 2), c(12, 3),
    c(7, 0), c(7, 1), c(10, 0), c(10, 1),
    c2(5, 0), c2(5, 1), c2(11, 0), c2(11, 1),
    c2(13, 0), c2(13, 1), c2(9, 2), c2(4, 0),
  ];
  const last = { t: 'single', rank: 7, cards: [c(7, 3)] };
  const { r } = run(hand, [hand.length, 6, 15, 14], last, 1);
  assert(!r.pass && r.combo && C.rankOf(r.combo.cards[0]) === 9,
    `应出散单9，实际 ${comboName(r)}`);
  const txt = allText(r);
  assert(!txt.includes('要么不要'), '推荐小单却挂"要么不要"——自相矛盾');
});

/* ── ITEM-6：无散单豁免——对家剩2、手上全是成组 → 不强制领单 ── */
check('ITEM-6 R1b 豁免：无孤立散单 → 允许领对子/整组（旧口径保留）', () => {
  const hand = [
    c(13, 0), c(13, 1), c(14, 0), c(14, 2),
    c(8, 0), c(8, 1), c(8, 2),
    c(7, 0), c(7, 1), c(7, 2), c(7, 3),
    c(6, 0), c(6, 1), c(6, 2), c(6, 3),
    c(10, 0), c(10, 1), c(10, 2), c(10, 3),
    c2(13, 2), c2(13, 3), c2(5, 0), c2(5, 1),
    c2(12, 0), c2(12, 1), c2(11, 0), c2(11, 1),
  ];
  const { r, dbg } = run(hand, [hand.length, 12, 2, 10]);
  /* 无散单时领对/多张都合法——只断言没有"喂他"文案自相矛盾（领非单张却劝喂单） */
  if (r.combo && r.combo.t === 'single') {
    assert(allText(r).includes('对家只剩 2 张'), '领单张必须带喂牌说明');
  }
  const best = (dbg.usable || [])[0];
  assert(!!best, '应有推荐');
});

console.log(`\nprobe-v148: ${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
