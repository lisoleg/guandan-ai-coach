/* fix29 探针：跟左手AI对9（2026-11-19）
 * 手牌 27 张（打2，红桃2×2 癞子）：
 *   ♦6♦7♦9♦10 | 2♥癞 2♥癞 | A♥A♥A♦ | ♠4♠4 | ♣5♥5 | ♠6♣6
 *   ♠10♥10♠10 | J♠J♠J♥（钢板10-J）| 8♥8♥ | 2♠ | K♠ | 5♣ | 4♣
 * 用户反馈：提示建议拆3个10出对10，不可理解（有现成对A，钢板10-J不该乱拆）
 */
import { mkCard, comboText } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);

const hand = [
  mk(6, 3), mk(7, 3), mk(9, 3), mk(10, 3),               // ♦6♦7♦9♦10
  mk(15, 1), mk(15, 1, 1),                                  // 红桃2×2 癞子（打2）
  mk(14, 1), mk(14, 1, 1), mk(14, 3),                     // A♥A♥A♦
  mk(4, 0), mk(4, 0, 1),                                  // ♠4♠4
  mk(5, 2), mk(5, 1),                                     // ♣5♥5
  mk(6, 0), mk(6, 2),                                     // ♠6♣6
  mk(10, 0), mk(10, 1), mk(10, 0, 1),                     // ♠10♥10♠10
  mk(11, 0), mk(11, 0, 1), mk(11, 1),                     // J♠J♠J♥
  mk(8, 1), mk(8, 1, 1),                                  // 8♥8♥
  mk(15, 0),                                               // 2♠
  mk(13, 0),                                              // K♠
  mk(5, 2, 1),                                            // 5♣
  mk(4, 2),                                               // ♣4
];
const nine = [mk(9, 0), mk(9, 0, 1)];

const ctx = {
  mySeat: 0, partnerSeat: 2, passes: [], totalLeft: 108, level: 15,
  log: createMatchLog(0, 15), mem: createMemory(15, 0, hand),
  myHand: hand,
  last: { t: 'pair', rank: 9, cards: nine }, lastPlayer: 1,
  counts: [27, 25, 25, 27],
  // 真实局面：刚开局，桌面只出过左手AI的对9（seen 是按牌 id 的计数数组）
  seen: (() => { const s = new Array(196).fill(0); for (const c of nine) s[c]++; return s; })(),
};

const r = advise(ctx);
console.log('建议:', r.combo ? comboText(r.combo, 15) : '【不要】', '| headline:', r.headline);
(r.story || []).forEach((l, i) => console.log(`  story${i + 1}:`, l));
if (r.altText) console.log('  alt:', r.altText);
console.log('--- scored top12 ---');
for (const x of __dbg.last.scored.slice(0, 12)) {
  console.log(`  ${comboText(x.p, 15)} s=${x.s} gain=${x.gain} brk=${x.brk || '-'} facts=[${(x.facts || []).map(f => f.k + (f.n != null ? ':' + f.n : '')).join(',')}]`);
}
