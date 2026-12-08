/* v0.18b 场景探针：2026-11-14 用户反馈复现
 * 场景A：领出——手上有三连对 556677，看解释里有没有"为什么拆/不拆三连对"的权衡
 * 场景B：手上同花顺（含天然全同花 5 张），确认不会标成"顺子" */
import { mkCard, comboText, suitOf, rankOf } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { createMatchLog } from '../guandan-log.js';
import { createMemory } from '../guandan-partner.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);

function freeAdvise(hand, level) {
  const mem = createMemory(level, 0, hand);
  const log = createMatchLog(0, level);
  return advise({
    myHand: hand, mySeat: 0, last: null, lastPlayer: null,
    partnerSeat: 2, counts: [hand.length, 20, 22, 19], totalLeft: 108,
    log, mem, seen: [], level, passes: [],
  });
}

/* ── 场景A（截图1，打9）：♦5♥6♥7♥8♥9(癞) ♠Q♥Q♣K♥K♠A♥A ♣5♠5♠6♥6♣7♠7 ♣6 ── */
{
  const LV = 9;
  const hand = [
    mk(5, 0), mk(6, 1), mk(7, 1), mk(8, 1), mk(9, 1),      // 9♥=级牌癞子
    mk(12, 3), mk(12, 1), mk(13, 2), mk(13, 1), mk(14, 3), mk(14, 1),
    mk(5, 2), mk(5, 3), mk(6, 3), mk(6, 1), mk(7, 2), mk(7, 3),
    mk(6, 2),
  ];
  const r = freeAdvise(hand, LV);
  const dbg = __dbg.last;
  const whyAll = (r.text || '') + ' ' + (dbg?.why || []).join(' ');
  console.log('A 领出建议 →', comboText(r.combo, LV));
  (dbg?.why || []).forEach(w => console.log('   ·', w));
  const mentioned = whyAll.includes('三连对') || whyAll.includes('连对') || whyAll.includes('拆');
  console.log(mentioned ? 'A ✓ 解释里分析了拆三连对/结构' : 'A ✗ 没有拆结构分析');
}

/* ── 场景B（回放截图）：右手AI 全梅花 ♣9♣10♣J♣Q♣K —— 分类器应报同花顺 ── */
{
  const { enumerateCombos } = await import('../guandan-core.js');
  const hand = [mk(9, 3), mk(10, 3), mk(11, 3), mk(12, 3), mk(13, 3)];
  const all = enumerateCombos(hand, null, 5);
  const hasT = all.some(c => c.t === 'tonghua' && c.high === 13 && c.suit === 3);
  const hasS = all.some(c => c.t === 'shunzi' && c.high === 13);
  console.log(hasT && !hasS ? 'B ✓ 全梅花 9-K 只按同花顺出（不降级为顺子）' : `B ✗ tonghua=${hasT} shunzi=${hasS}`);
}
