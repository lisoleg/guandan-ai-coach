/* v0.18 场景探针：用户 2026-11-12 反馈的复现验证 */
import { mkCard, rankOf, comboText, legalPlays } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { createMatchLog } from '../guandan-log.js';
import { createMemory } from '../guandan-partner.js';

const LV = 8;
const mk = (r, s, d = 0) => mkCard(r, s, d);
const JK = (big, d = 0) => mkCard(99, big ? 5 : 4, d);

function freeAdvise(hand, level = LV) {
  const mem = createMemory(level, 0, hand);
  const log = createMatchLog(0, level);
  return advise({
    myHand: hand, mySeat: 0, last: null, lastPlayer: null,
    partnerSeat: 2, counts: [hand.length, 20, 22, 19], totalLeft: 108,
    log, mem, seen: [], level, passes: [],
  });
}
function followAdvise(hand, last, lastPlayer, counts, level = LV) {
  const mem = createMemory(level, 0, hand);
  const log = createMatchLog(0, level);
  return advise({
    myHand: hand, mySeat: 0, last, lastPlayer,
    partnerSeat: 2, counts, totalLeft: 108,
    log, mem, seen: [], level, passes: [],
  });
}

/* ── 场景A：压对家的小三带二（不能太绝对）── */
{
  const hand = [mk(8, 0), mk(8, 2), mk(8, 3), mk(5, 0), mk(5, 2), mk(3, 0), mk(4, 2), JK(0), JK(1), mk(10, 0), mk(11, 0), mk(13, 0), mk(14, 0)];
  const last = { t: 'trio2', trio: 7, pair: 15, cards: [mk(7, 0), mk(7, 2), mk(7, 3), JK(1, 1), JK(1, 2)] };
  const r = followAdvise(hand, last, 2, [hand.length, 14, 9, 16]);
  console.log('A 压对家小三带二 →', r.pass ? '过（✗ 太绝对）' : comboText(r.combo, LV), '|', (r.text || '').slice(0, 60));
}

/* ── 场景B：对手只剩 4 张，只有炸弹能压 → 必须炸 ── */
{
  const hand = [mk(3, 0), mk(3, 2), mk(3, 3), mk(3, 1), mk(6, 0), mk(7, 0), mk(9, 2), JK(0), JK(1), mk(13, 0), mk(14, 0)];
  const last = { t: 'trio2', trio: 12, pair: 4, cards: [mk(12, 0), mk(12, 2), mk(12, 3), mk(4, 0), mk(4, 2)] };
  const r = followAdvise(hand, last, 1, [hand.length, 4, 20, 22]);
  console.log('B 对手4张只有炸能压 →', r.pass ? '过（✗ 该炸不炸）' : comboText(r.combo, LV), '|', (r.text || '').slice(0, 60));
}

/* ── 场景C：领出——结构里的 3 让位给真散张 6 ── */
{
  // A-2-3-4-5 结构占住 3（打8 时 2 是最小的自然牌，组 A2345 低顺），另有真散张 6
  const hand = [mk(3, 0), mk(15, 0), mk(14, 0), mk(4, 0), mk(5, 0), mk(6, 2), mk(9, 0), mk(10, 2), mk(11, 0), mk(13, 3), JK(0), JK(1)];
  const r = freeAdvise(hand);
  const singles = r.combo && r.combo.t === 'single' ? rankOf(r.combo.cards[0]) : null;
  console.log('C 领出（3在A2345结构里、6是散张）→', r.combo ? comboText(r.combo, LV) : 'null',
    singles === 6 ? '✓ 出6' : singles === 3 ? '✗ 出3' : '');
}

/* ── 场景D：跟单张不再只有王——天然牌优先 ── */
{
  const hand = [mk(5, 2), mk(9, 0), JK(0), JK(1), mk(3, 0), mk(4, 0), mk(6, 0), mk(7, 0)];
  const last = { t: 'single', rank: 4, cards: [mk(4, 2)] };
  const r = followAdvise(hand, last, 1, [hand.length, 20, 22, 19]);
  console.log('D 跟单4 →', r.combo ? comboText(r.combo, LV) : '过', '|', (r.text || '').slice(0, 50));
}

console.log('probe-v18 done');
