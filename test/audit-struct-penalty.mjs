/**
 * audit-struct-penalty —— 结构罚分表全面审计（2026-11-16 用户要求"详细检查结构罚分表"）
 *
 * 对 STRUCT_PENALTY 里每种结构，验证三种抽取情形：
 *   A. 整组拿走   → 不罚（whole，现成整组）
 *   B. 部分抽取、无散张同点补位 → 按表罚分
 *   C. 部分抽取、有散张同点补位   → 豁免（罚分 0）；同花顺补位必须同花色
 * 另加 trio2 三种部位 + safe 推理口径（只有 ord≥14 才允许"外面接不住"）。
 */
import { mkCard, rankOf } from '../guandan-core.js';
import { structuralHit } from '../coach/hand-view.js';
import { advise, __dbg } from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

const mk = (r, s) => mkCard(r, s, 0);
const LV = 15;   // 打2：level = 级牌 rank = 15（本代码库约定）
let pass = 0, fail = 0;
const results = [];
function check(name, fn) {
  try { const got = fn(); results.push(`✅ ${name}${got ? ` → ${got}` : ''}`); pass++; }
  catch (e) { results.push(`❌ ${name} → ${e.message}`); fail++; }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

/** 期望 structuralHit 的 penalty 等于 want */
function expectPenalty(hand, cards, want, label) {
  const st = structuralHit(hand, cards, LV);
  assert(st.penalty === want, `${label}: penalty=${st.penalty}（期望 ${want}）text=${st.text}`);
  return `penalty=${st.penalty}`;
}

/* ── A. 整组拿走：全部不罚 ─────────────────────────── */
check('A1 同花顺整组拿走', () => {
  const hand = [mk(5,0), mk(6,0), mk(7,0), mk(8,0), mk(9,0), mk(13,1)];
  const st = structuralHit(hand, hand.slice(0, 5), LV);
  assert(st.penalty === 0 && st.whole, `penalty=${st.penalty} whole=${st.whole}`);
  return 'whole=true';
});
check('A2 炸弹整组拿走', () => {
  const hand = [mk(7,0), mk(7,1), mk(7,2), mk(7,3), mk(3,0)];
  const st = structuralHit(hand, hand.slice(0, 4), LV);
  assert(st.penalty === 0 && st.whole, `penalty=${st.penalty} whole=${st.whole}`);
  return 'whole=true';
});
check('A3 三带二整组拿走（现成整组）', () => {
  const hand = [mk(7,0), mk(7,1), mk(7,2), mk(4,0), mk(4,1), mk(13,2)];
  const st = structuralHit(hand, hand.slice(0, 5), LV);
  assert(st.penalty === 0, `penalty=${st.penalty}`);
  return 'penalty=0';
});

/* ── B. 部分抽取、无补位：按表罚分 ─────────────────── */
check('B1 拆同花顺（-130）', () =>
  expectPenalty([mk(5,0), mk(6,0), mk(7,0), mk(8,0), mk(9,0), mk(9,1)], [mk(7,0)], -130, '♠7'));
check('B2 拆炸弹（-110）', () =>
  expectPenalty([mk(7,0), mk(7,1), mk(7,2), mk(7,3), mk(3,0)], [mk(7,1)], -110, '♥7'));
check('B3 拆顺子（-55）', () =>
  expectPenalty([mk(3,0), mk(4,1), mk(5,0), mk(6,2), mk(7,3), mk(13,0)], [mk(5,0)], -55, '♠5'));
check('B4 拆钢板（-50）', () =>
  expectPenalty([mk(9,0), mk(9,1), mk(9,2), mk(10,0), mk(10,1), mk(10,2), mk(3,0)], [mk(9,0)], -50, '♠9'));
check('B5 拆三连对（-50）', () =>
  expectPenalty([mk(6,0), mk(6,1), mk(7,0), mk(7,1), mk(8,0), mk(8,1), mk(3,0)], [mk(7,0)], -50, '♠7'));
check('B6 拆三张（-35）', () =>
  expectPenalty([mk(9,0), mk(9,1), mk(9,2), mk(3,0)], [mk(9,2)], -35, '♦9'));
check('B7 拆对子（-30）', () =>
  expectPenalty([mk(9,0), mk(9,1), mk(3,0)], [mk(9,0)], -30, '♠9'));
check('B8 三带二抽"三"骨架（-35，2026-11-16 新增）', () =>
  expectPenalty([mk(7,0), mk(7,1), mk(7,2), mk(4,0), mk(4,1), mk(13,2)], [mk(7,0)], -35, '♠7'));
check('B9 三带二把"对"拆单张、无补位（-30）', () =>
  expectPenalty([mk(7,0), mk(7,1), mk(7,2), mk(4,0), mk(4,1), mk(13,2)], [mk(4,0)], -30, '♥4'));
check('B10 拆四大天王（-110）', () => {
  const hand = [mk(15,4), mk(15,5), mk(15,4), mk(15,5), mk(3,0)];
  const st = structuralHit(hand, [hand[0]], LV);
  assert(st.penalty <= -110, `penalty=${st.penalty}`);
  return `penalty=${st.penalty}`;
});
check('B11 5张炸里抽4张自然牌=合法炸弹整出（0罚）', () => {
  // 4A+癞子：出 AAAA 本身就是合法 4 张炸（不需要癞子）——整组合法牌型，不算拆
  const hand = [mk(14,0), mk(14,1), mk(14,2), mk(14,3), mk(15,1), mk(3,0)];
  const st = structuralHit(hand, [mk(14,0), mk(14,1), mk(14,2), mk(14,3)], LV);
  assert(st.penalty === 0, `penalty=${st.penalty}`);
  return 'penalty=0（合法炸弹）';
});

/* ── C. 部分抽取、有散张同点补位：豁免 ─────────────── */
check('C1 两张5场景（图2）：顺子成员+散张同点，两张都豁免', () => {
  // 顺子必须混色（♣5-9 同色=同花顺，抽♣5=永拆-130，见 C3）：
  // ♣5♦6♠7♥8♦9 顺子 + 散♣5——出顺子里的5（散♣5可补）和出散5都不该罚
  const hand = [mk(5,0), mk(6,1), mk(7,2), mk(8,3), mk(9,1), mk(5,2), mk(13,1)];
  const st1 = structuralHit(hand, [mk(5,0)], LV);
  const st2 = structuralHit(hand, [mk(5,2)], LV);
  assert(st1.penalty === 0, `出♣5 penalty=${st1.penalty}（散♣5应豁免）`);
  assert(st2.penalty === 0, `出散5 penalty=${st2.penalty}`);
  return '两张5都可出';
});
check('C2 顺子成员有散张补位 → 豁免', () =>
  expectPenalty([mk(3,0), mk(4,1), mk(5,0), mk(6,2), mk(7,3), mk(5,2), mk(13,0)], [mk(5,0)], 0, '♠5'));
check('C3 同花顺补位必须同花色（♦9 补不进 ♠ 顺）', () =>
  expectPenalty([mk(5,0), mk(6,0), mk(7,0), mk(8,0), mk(9,0), mk(9,2)], [mk(9,0)], -130, '♠9（散♦9不同花）'));
check('C4 三带二整对拿走不算拆', () => {
  const hand = [mk(9,0), mk(9,1), mk(9,2), mk(4,0), mk(4,1), mk(13,2)];
  const st = structuralHit(hand, [mk(4,0), mk(4,1)], LV);
  assert(st.penalty === 0, `整对拿走 penalty=${st.penalty}`);
  return '整对=0';
});
check('C5 癞子并入炸弹后抽张=癞子解放轻罚（fix37/fix39 口径 -44）', () => {
  // 理牌把 777+癞子组为 4 张准炸——抽走♠7后癞子解放（还能配炸/顺），
  // 按半价罚（110/2.5=44）；"准炸是潜力不是现成炸弹"与 fix58-8 口径一致。
  const hand = [mk(7,0), mk(7,1), mk(7,2), mk(4,0), mk(4,1), mk(15,1), mk(13,2)];
  return expectPenalty(hand, [mk(7,0)], -44, '出♠7（拆准炸）');
});

/* ── D. safe 推理口径（2026-11-16 修"胡说外面接不住"） ── */
function followAdvise(hand, lastRank, lv = LV) {
  const mem = createMemory(lv, 0, hand);
  const log = createMatchLog(0, lv);
  return advise({
    myHand: hand, mySeat: 0, last: { t: 'single', rank: lastRank, cards: [mk(lastRank, 1)] },
    lastPlayer: 3, partnerSeat: 2, counts: [hand.length, 27, 27, 27], totalLeft: 108,
    log, mem, seen: [mk(lastRank, 1)], level: lv, passes: [],
  });
}
check('D1 跟单3：小牌不得宣称 safe', () => {
  const hand = [mk(3,0), mk(7,2), mk(13,2), mk(14,0), mk(14,1)];
  followAdvise(hand, 4);
  const s3 = __dbg.last.scored.find(x => x.p.t === 'single' && rankOf(x.p.cards[0]) === 3);
  const kinds = (s3?.facts || []).map(f => f.k);
  assert(!kinds.includes('safe'), `单3 facts=${kinds} 不应含 safe`);
  return 'unsafe ✓';
});
check('D2 跟单7：小牌不得宣称 safe', () => {
  const hand = [mk(7,0), mk(7,2), mk(13,2), mk(14,0), mk(14,1)];
  followAdvise(hand, 6);
  const s7 = __dbg.last.scored.find(x => x.p.t === 'single' && rankOf(x.p.cards[0]) === 7);
  const kinds = (s7?.facts || []).map(f => f.k);
  assert(!kinds.includes('safe'), `单7 facts=${kinds} 不应含 safe`);
  return 'unsafe ✓';
});
check('D3 我握全部级牌+王时出A：允许 safe', () => {
  const hand = [mk(14,0), mk(14,1)];
  for (let i = 0; i < 8; i++) hand.push(mk(15, i % 4));
  hand.push(mk(15,4), mk(15,5), mk(15,4), mk(15,5));
  followAdvise(hand, 9);
  const sa = __dbg.last.scored.find(x => x.p.t === 'single' && rankOf(x.p.cards[0]) === 14);
  assert(sa, '单A候选应存在');
  const kinds = (sa.facts || []).map(f => f.k);
  assert(kinds.includes('safe'), `单A facts=${kinds} 应允许 safe（外面真没牌了）`);
  return 'safe ✓';
});

/* ── E. 汇总 ──────────────────────────────────────── */
console.log(results.join('\n'));
console.log(`\n结构罚分审计：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
