/* fix29 探针 C：截图2 复现——跟左手AI对Q，UI 曾建议"拆A炸弹出对A"（2026-11-20）
 * 手牌 26 张（同截图1 手牌，K♠ 已打出）：♦6♦7♦9♦10 | 2♥癞×2 | A♥A♥A♦ |
 *   ♠4♠4 | ♣5♥5 | ♠6♣6 | ♠10♥10♠10+♦10（四张10）| J♠J♠J♥ | 8♥8♥ | 2♠ | 5♣ | 4♣
 * 记牌条：王1/4（3张王已出）、A3/8、K7/8（我的K已出） */
import { mkCard, comboText } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);

const hand = [
  mk(6, 3), mk(7, 3), mk(9, 3), mk(10, 3),          // ♦6♦7♦9♦10
  mk(15, 1), mk(15, 1, 1),                           // 红桃2×2 癞子（打2）
  mk(14, 1), mk(14, 1, 1), mk(14, 3),                // A♥A♥A♦
  mk(4, 0), mk(4, 0, 1),                             // ♠4♠4
  mk(5, 2), mk(5, 1),                                // ♣5♥5
  mk(6, 0), mk(6, 2),                                // ♠6♣6
  mk(10, 3, 1), mk(10, 0), mk(10, 1), mk(10, 0, 1),  // ♦10♠10♥10♠10（四张10）
  mk(11, 0), mk(11, 0, 1), mk(11, 1),                // J♠J♠J♥
  mk(8, 1), mk(8, 1, 1),                             // 8♥8♥
  mk(15, 0),                                         // 2♠
  mk(5, 2, 1),                                       // 5♣
  mk(4, 2),                                          // ♣4
];
const pairQ = [mk(12, 0), mk(12, 1)];

/* seen（近似真实）：对Q 在桌 + 对家/左手此前出过的散牌 + 3 张王 + 2 张A + 1 张K */
const seen = new Array(196).fill(0);
for (const c of [...pairQ, mk(15, 4), mk(15, 4, 1), mk(15, 5), mk(14, 0), mk(14, 2), mk(13, 1),
  mk(3, 0), mk(3, 0, 1), mk(3, 1), mk(3, 2), mk(7, 0), mk(7, 1), mk(7, 2), mk(7, 0, 1),
  mk(8, 0), mk(8, 2), mk(8, 0, 1), mk(9, 0), mk(9, 1), mk(12, 2), mk(12, 3)]) seen[c]++;

const ctx = {
  mySeat: 0, partnerSeat: 2, passes: [], totalLeft: 108, level: 15,
  log: createMatchLog(0, 15), mem: createMemory(15, 0, hand),
  myHand: hand,
  last: { t: 'pair', rank: 12, cards: pairQ }, lastPlayer: 1,
  counts: [26, 19, 18, 26],
  seen,
};

const r = advise(ctx);
console.log('建议:', r.combo ? comboText(r.combo, 15) : '【不要】', '| headline:', r.headline);
(r.story || []).forEach((l, i) => console.log(`  story${i + 1}:`, l));
if (r.altText) console.log('  alt:', r.altText);
console.log('--- scored top12 ---');
for (const x of __dbg.last.scored.slice(0, 12)) {
  console.log(`  ${comboText(x.p, 15)} s=${x.s} gain=${x.gain} brk=${x.brk || '-'} keep=${x.keep} facts=[${(x.facts || []).map(f => f.k + (f.n != null ? ':' + f.n : '')).join(',')}]`);
}
