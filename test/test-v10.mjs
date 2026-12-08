/**
 * test/test-v10.mjs —— v0.10 回归（用户 2026-11-11 三项反馈）
 *  1) 提示/AI 建议充分考虑对手剩牌数：对手剩 1 张时压牌不被残局表封杀，建议"顶住"
 *  2) 提示与一键理牌口径对齐：天然同花顺不被提示拆掉（structuralHit）
 *  3) 战术层自检（新口径断言）
 */
import { endgameAdjust, __selfTest as tacticsSelfTest } from '../coach/tactics.js';
import { structuralHit, brokeWhat } from '../coach/hand-view.js';
import { advise as brainAdvise } from '../coach/brain.js';
import { mkCard } from '../guandan-core.js';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name}: ${e.message}`); }
};
// readPartner 需要的最小 matchLog stub（对家还没出过牌的空样本）
const emptyLog = { partnerPlays: () => [] };
const emptyMem = { level: 3, countOf: () => 0 };

console.log('战术层自检（含 v10 新口径）');
t('tactics __selfTest 全 PASS', () => {
  const r = tacticsSelfTest();
  if (r.some(x => !x.startsWith('PASS'))) throw new Error(r.filter(x => x.startsWith('FAIL')).join('; '));
});

console.log('修复1：对手剩牌数感知');
t('截图场景复现：左手AI剩1张出了级牌，我手里大王 → 建议必须出（不劝"不要"）', () => {
  // 手牌：♠K ♥K ♠2 ♦A 大王（5 张）；左手AI(seat3) 剩 1 张、出了级牌单张（打3）
  const myHand = [mkCard(13, 0, 0), mkCard(13, 1, 0), mkCard(15, 0, 0), mkCard(14, 2, 0), 87];
  const last = { t: 'single', rank: 3, cards: [mkCard(3, 2, 0)] };
  const r = brainAdvise({
    myHand, mySeat: 0, last, lastPlayer: 3, partnerSeat: 2,
    counts: [5, 10, 11, 1], totalLeft: 27, log: emptyLog, mem: emptyMem,
    seen: new Array(196).fill(0), level: 3, endgame: null,
  });
  if (!r.combo) throw new Error(`advise 劝过牌：${r.text}`);
  if (!r.combo.cards.includes(87)) throw new Error(`建议的不是大王：${r.text}`);
  if (r.pass) throw new Error('pass=true');
});
t('压牌时对手剩 1 张：单张不封杀（hard=false）', () => {
  const r = endgameAdjust({ t: 'single', rank: 14, cards: [mkCard(14, 0, 0)] },
    { oppLeft: 1, isFree: false, seen: new Array(196).fill(0), myHand: [mkCard(14, 0, 0)], level: 3 });
  if (r.hard) throw new Error(JSON.stringify(r));
});
t('领出时对手剩 1 张：封顶大单（大王）该出且加分', () => {
  const r = endgameAdjust({ t: 'single', rank: 15, cards: [87] },
    { oppLeft: 1, isFree: true, seen: new Array(196).fill(0), myHand: [87], level: 3 });
  if (r.hard || r.delta <= 0) throw new Error(JSON.stringify(r));
});
t('领出时对手剩 1 张：小单仍封杀', () => {
  const c = mkCard(6, 0, 0);
  const r = endgameAdjust({ t: 'single', rank: 6, cards: [c] },
    { oppLeft: 1, isFree: true, seen: new Array(196).fill(0), myHand: [c], level: 3 });
  if (!r.hard) throw new Error(JSON.stringify(r));
});
t('领出时对手剩 1 张且手里只有大王 → 建议出大王而不是过牌', () => {
  const r = brainAdvise({
    myHand: [87], mySeat: 0, last: null, lastPlayer: 0, partnerSeat: 2,
    counts: [1, 9, 9, 1], totalLeft: 19, log: emptyLog, mem: emptyMem,
    seen: new Array(196).fill(0), level: 3, endgame: null,
  });
  if (!r.combo || r.pass) throw new Error(`advise: ${r.text}`);
});

console.log('修复2：提示与一键理牌口径对齐');
t('structuralHit：从天然同花顺里抽一张 → 重罚并说明', () => {
  const hand = [mkCard(10, 0, 0), mkCard(11, 0, 0), mkCard(12, 0, 0), mkCard(13, 0, 0), mkCard(14, 0, 0), mkCard(14, 2, 0), 72];
  const spadeA = mkCard(14, 0, 0);
  const r = structuralHit(hand, [spadeA], 3);
  if (r.penalty > -100) throw new Error(`penalty=${r.penalty}`);
  if (!r.text.includes('同花顺')) throw new Error(r.text);
});
t('structuralHit：整组同花顺拿走 → whole=true 不罚', () => {
  const hand = [mkCard(10, 0, 0), mkCard(11, 0, 0), mkCard(12, 0, 0), mkCard(13, 0, 0), mkCard(14, 0, 0), mkCard(14, 2, 0), 72];
  const tonghua = [mkCard(10, 0, 0), mkCard(11, 0, 0), mkCard(12, 0, 0), mkCard(13, 0, 0), mkCard(14, 0, 0)];
  const r = structuralHit(hand, tonghua, 3);
  if (r.penalty !== 0 || !r.whole) throw new Error(JSON.stringify(r));
});
t('structuralHit：对子抽一张 → 罚分并说明', () => {
  const hand = [mkCard(9, 0, 0), mkCard(9, 1, 0), mkCard(5, 2, 0)];
  const r = structuralHit(hand, [mkCard(9, 0, 0)], 3);
  if (r.penalty >= 0 || !r.text.includes('对子')) throw new Error(JSON.stringify(r));
});
t('structuralHit：散牌单张 → 无罚', () => {
  const hand = [mkCard(5, 0, 0), mkCard(9, 2, 0)];
  const r = structuralHit(hand, [mkCard(5, 0, 0)], 3);
  if (r.penalty !== 0) throw new Error(JSON.stringify(r));
});
t('提示不拆天然同花顺：领出建议是整组同花顺而不是♠A单张', () => {
  const hand = [mkCard(10, 0, 0), mkCard(11, 0, 0), mkCard(12, 0, 0), mkCard(13, 0, 0), mkCard(14, 0, 0), mkCard(14, 2, 0), 72];
  const r = brainAdvise({
    myHand: hand, mySeat: 0, last: null, lastPlayer: 0, partnerSeat: 2,
    counts: [7, 10, 9, 10], totalLeft: 36, log: emptyLog, mem: emptyMem,
    seen: new Array(196).fill(0), level: 3, endgame: null,
  });
  if (!r.combo) throw new Error(`advise: ${r.text}`);
  if (r.combo.cards.length !== 5) throw new Error(`建议拆了同花顺：${r.text}`);
});

console.log('brokeWhat 回归（复盘文案不受影响）');
t('brokeWhat：顺子抽一张仍识别为拆顺', () => {
  const hand = [mkCard(5, 0, 0), mkCard(6, 1, 0), mkCard(7, 2, 0), mkCard(8, 3, 0), mkCard(9, 0, 0), mkCard(13, 1, 0)];
  const r = brokeWhat(hand, [mkCard(5, 0, 0)], 3);
  if (!r || !r.includes('顺')) throw new Error(String(r));
});

console.log(`\n${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
