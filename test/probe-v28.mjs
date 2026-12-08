/* fix28 探针：6 个用户截图场景（2026-11-19）
 * ①打2开局领出：推荐顺子6-10，应出对5（对A能收回）
 * ②打2跟单J：推荐拆对K出K，story 自相矛盾（应出不拆结构的跟法）
 * ③打2跟单A：握 2 炸+同花顺却建议不要（应出炸弹抢牌权）
 * ④打2自由出牌 14 张：拆同花顺出单9（应出对K）
 * ⑤打J开局领出：推荐顺子10-A（应出三个2带对5）
 * ⑥打J跟级牌单J：握 6666 炸却建议不要 */
import { mkCard, comboText } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);

function run(name, ctx) {
  const r = advise(ctx);
  console.log(`\n======== ${name} ========`);
  console.log('建议:', r.combo ? comboText(r.combo, ctx.level) : '【不要】', '| headline:', r.headline);
  (r.story || []).forEach((l, i) => console.log(`  story${i + 1}:`, l));
  if (r.altText) console.log('  alt:', r.altText);
  console.log('--- top8 scored ---');
  for (const x of __dbg.last.scored.slice(0, 8)) {
    console.log(`  ${comboText(x.p, ctx.level)} s=${x.s} gain=${x.gain} brk=${x.brk || '-'} facts=[${(x.facts || []).map(f => f.k + (f.n != null ? ':' + f.n : '')).join(',')}]`);
  }
  return r;
}
const ctx = (lv, hand, o) => ({
  mySeat: 0, partnerSeat: 2, passes: [], totalLeft: 108, level: lv,
  log: createMatchLog(0, lv), mem: createMemory(lv, 0, hand),
  ...o,
});

/* ── ①②③ 打2 ── */
const handBase = [
  mk(5, 0), mk(6, 0), mk(7, 0), mk(8, 0), mk(9, 0),          // ♠5-9 同花顺
  mk(12, 0, 0), mk(12, 0, 1), mk(12, 1), mk(12, 2),          // QQQQ
  mk(4, 1, 0), mk(4, 1, 1), mk(4, 2), mk(4, 3), mk(4, 0),    // 5张4炸
  mk(6, 1), mk(7, 1), mk(8, 1), mk(9, 1), mk(10, 1),         // ♥6-10 顺子
  mk(14, 2), mk(14, 0),                                      // A♣A♠
  mk(13, 0), mk(13, 3),                                      // K♠K♦
  mk(5, 3), mk(5, 2),                                        // 5♦5♣
];
const seen123 = [mk(2, 1, 0), mk(2, 2, 0), mk(2, 3), mk(11, 2), mk(14, 1), mk(10, 0), mk(10, 2)];

run('① 打2 自由出牌 25 张（应出对5，错出顺子6-10）', ctx(15, handBase, {
  myHand: handBase, last: null, lastPlayer: null,
  counts: [25, 26, 26, 24], seen: seen123,
}));

const hand23 = handBase.filter(c => !((c.r === 5 && c.s === 3) || (c.r === 5 && c.s === 2)));
run('② 打2 跟左手AI单J（23张：对A在手，应出不拆结构的A/K跟法）', ctx(15, hand23, {
  myHand: hand23, last: { t: 'single', rank: 11, cards: [mk(11, 3)] }, lastPlayer: 1,
  counts: [23, 26, 26, 24], seen: [...seen123, mk(11, 3)],
}));

run('③ 打2 跟左手AI单A（握QQQQ/4444炸/同花顺，应出炸弹抢牌权）', ctx(15, hand23, {
  myHand: hand23, last: { t: 'single', rank: 14, cards: [mk(14, 1)] }, lastPlayer: 1,
  counts: [23, 22, 19, 22], seen: [...seen123, mk(14, 1)],
}));

/* ── ④ 打2 自由出牌 14 张 ── */
const hand14 = [
  mk(5, 0), mk(6, 0), mk(7, 0), mk(8, 0), mk(9, 0),          // ♠5-9 同花顺
  mk(4, 1, 0), mk(4, 1, 1), mk(4, 2), mk(4, 3), mk(4, 0),    // 5张4炸
  mk(14, 3), mk(14, 2),                                      // A♦A♣
  mk(13, 0), mk(13, 3),                                      // K♠K♦
];
run('④ 打2 自由出牌 14 张（顺+炸+对A+对K，应出对K/整组，错出单9）', ctx(15, hand14, {
  myHand: hand14, last: null, lastPlayer: null,
  counts: [14, 22, 19, 22],
  seen: [mk(2, 1, 0), mk(2, 2, 0), mk(2, 3), mk(2, 0), mk(12, 0, 0), mk(12, 2), mk(12, 3), mk(6, 1), mk(7, 1), mk(8, 1), mk(9, 1), mk(10, 1)],
}));

/* ── ⑤ 打J 自由出牌 27 张 ── */
const hand27 = [
  mk(8, 0), mk(9, 0), mk(10, 0), mk(11, 0), mk(12, 0),       // ♠8-Q（♠J=级牌）
  mk(12, 1), mk(12, 2),                                      // 对Q
  mk(10, 1), mk(10, 2),                                      // 对10
  mk(13, 3), mk(13, 0),                                      // K♦K♠
  mk(14, 3), mk(14, 2),                                      // A♦A♣
  mk(15, 0, 0), mk(15, 0, 1), mk(15, 1), mk(15, 2),          // 四个2
  mk(8, 1), mk(8, 3),                                        // 对8
  mk(5, 1), mk(5, 2),                                        // 对5
  mk(7, 1),                                                  // ♥7
  mk(11, 1),                                                 // ♥J 癞子
  mk(3, 1),                                                  // ♥3 散张
  mk(13, 1),                                                 // K♥
  mk(14, 1),                                                 // A♥
];
run('⑤ 打J 自由出牌 27 张（应出三个2带对5，错出顺子10-A）', ctx(11, hand27, {
  myHand: hand27, last: null, lastPlayer: null,
  counts: [27, 27, 27, 27],
  seen: [mk(11, 2), mk(11, 3), mk(14, 0), mk(13, 2), mk(15, 3, 0), mk(15, 3, 1)],
}));

/* ── ⑥ 打J 跟左手AI级牌单J ── */
const hand24 = [
  mk(11, 1),                                                 // ♥J 癞子
  mk(6, 0, 0), mk(6, 1, 0), mk(6, 1, 1), mk(6, 2),           // 6666
  mk(3, 0), mk(3, 1), mk(3, 2),                              // 333
  mk(9, 0), mk(9, 1), mk(9, 2),                              // 999
  mk(4, 1), mk(4, 3),                                        // ♥4♦4
  mk(10, 1), mk(10, 3),                                      // 10♥10♦
  mk(11, 2), mk(11, 3),                                      // J♣J♦(级牌对)
  mk(12, 1), mk(12, 3),                                      // 对Q
  mk(8, 2), mk(8, 1),                                        // 对8
  mk(14, 0),                                                 // A♠
  mk(13, 0), mk(13, 3),                                      // K♠K♦
];
run('⑥ 打J 跟左手AI级牌单J（握6666炸，不要 vs 开炸）', ctx(11, hand24, {
  myHand: hand24, last: { t: 'single', rank: 11, cards: [mk(11, 0)] }, lastPlayer: 1,
  counts: [24, 21, 18, 24],
  seen: [mk(11, 0, 1), mk(14, 1), mk(13, 1), mk(15, 3, 0), mk(15, 3, 1), mk(12, 0), mk(12, 2), mk(15, 0, 0), mk(15, 0, 1)],
}));
