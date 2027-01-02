/* probe-v150.mjs —— fix150 收官零拆接住：对手还深时，零拆非火力接住后只剩一手直接收官必须接
 * 场景来自 feed-breakdown 诊断局 n=15（打6/级牌5、seat3 红桃5逢人配+对A、对手领对3）。
 * 另锁三条保护：对家剩≤2 让头游、拆结构才接得住仍不许拆、教练引擎同场景决策一致。
 * 用法：node test/probe-v150.mjs
 */
import * as C from '../guandan-core.js';
import * as A from '../guandan-ai.js';
import * as B from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';

const LV = 5; // 打 6 → levelRank(2)=5（rank5 即级牌，红桃5 为逢人配）
const c = (r, s, d = 0) => C.mkCard(r, s, d);
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

function aiDecide(seat, hand, counts, last, lastPlayer) {
  const ai = A.createAI(seat, LV, 'hard');
  return ai.decide({
    hand, last, lastPlayer, nextSeat: (seat + 1) % 4,
    nextCount: counts[(seat + 1) % 4], counts,
    totalLeft: counts.reduce((a, b) => a + b, 0), history: [], passes: [],
  });
}
function coachAdvise(seat, hand, counts, last, lastPlayer) {
  const seen = new Array(196).fill(0);
  for (const cd of last.cards) seen[cd] = 1;
  return B.advise({
    myHand: hand, mySeat: seat, last, lastPlayer, partnerSeat: (seat + 2) % 4, counts,
    totalLeft: counts.reduce((a, b) => a + b, 0), log: noLog,
    mem: createMemory(LV, seat, hand), seen, level: LV, passes: [],
  });
}

/* 诊断局 n=15 精确手牌：红桃5(逢人配) + 方块A(二副) + 梅花A(一副) */
const hA2 = [c(5, 1), c(14, 2, 1), c(14, 3, 0)];
const lA2 = { t: 'pair', rank: 3, cards: [c(3, 0), c(3, 2, 1)] };
const cntA2 = [0, 7, 11, 3];

/* ── ITEM-1：收官零拆接住即一手走完（旧码 pass，新码出对A） ── */
check('ITEM-1 对手领对3、我握逢人配+对A → 零拆接住，解释带「只剩 1 张」数字账', () => {
  const p = aiDecide(3, hA2, cntA2, lA2, 2);
  assert(p && p.t === 'pair' && C.rankOf(p.cards[0]) === 14,
    `应出对A零拆接住，实际 ${p ? C.comboText(p, LV) : '(pass)'}`);
  const txt = (p.why || []).join('|');
  assert(/只剩 1 张/.test(txt) && /零拆/.test(txt), `解释必须带真数字与零拆账，实际：${txt}`);
});

/* ── ITEM-2：对家剩 2 领对3 → 仍让头游，不因我能收官而抢对家牌权 ── */
check('ITEM-2 对家剩2领对3 → 必须让位（旧码新码都 pass）', () => {
  const p = aiDecide(0, hA2, [3, 11, 2, 11], lA2, 2);
  assert(p === null, `对家剩2必须让，实际 ${p ? C.comboText(p, LV) : '(pass)'}`);
});

/* ── ITEM-3：拆结构才接得住的牌 → 仍不许拆（breakCost>0 不进新分支） ── */
check('ITEM-3 接对3必须拆同花顺4567 → 绝不拆整组出对4', () => {
  /* 3♠4♠5♠6♠7♠ + 4♥：4♠ 锁在 5 连同花顺里，出对4 breakCost=10 */
  const hand = [c(3, 0), c(4, 0), c(5, 0), c(6, 0), c(7, 0), c(4, 1)];
  const last = { t: 'pair', rank: 3, cards: [c(3, 0), c(3, 2, 1)] };
  const p = aiDecide(0, hand, [6, 11, 9, 11], last, 1);
  const st = A.__test.analyzeStruct(hand, LV);
  const pair4 = C.legalPlays(hand, last, LV).find(x => x.t === 'pair' && C.rankOf(x.cards[0]) === 4);
  assert(pair4 && A.__test.breakCost(st.cardGroup, pair4.cards) > 0, '构造前提：对4 必须拆结构');
  assert(!(p && p.t === 'pair' && C.rankOf(p.cards[0]) === 4),
    `拆同花顺的对4不该接（可 pass 或整手同花顺反制），实际 ${p ? C.comboText(p, LV) : '(pass)'}`);
});

/* ── ITEM-4：教练引擎同场景决策一致（两套 AI 不打架） ── */
check('ITEM-4 教练引擎同场景也出对A（教学一致性）', () => {
  const r = coachAdvise(3, hA2, cntA2, lA2, 2);
  assert(r.combo && r.combo.t === 'pair' && C.rankOf(r.combo.cards[0]) === 14,
    `教练应同出对A，实际 ${r.combo ? C.comboText(r.combo, LV) : '(pass)'}`);
});

/* ── ITEM-5：对手只剩 3 张 → 仍走「最小代价压住」兜底，不被新文案覆盖 ── */
check('ITEM-5 对手剩3张必管：仍走最小代价压住口径', () => {
  const p = aiDecide(3, hA2, [0, 11, 3, 3], lA2, 2);
  assert(p && p.t === 'pair', `对手剩3张必须压住，实际 ${p ? C.comboText(p, LV) : '(pass)'}`);
  assert((p.why || []).some(w => /对手只剩 3 张/.test(w)), '应保留对手危险线专属文案');
});

console.log(`\nprobe-v150: ${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
