/* fix29 探针 B：完整对局复现（真实 teach() 链路）
 * 局面（截图）：打2 第一轮附近——对家(友)领出小对被压，左手AI用对9顶上，
 * 对家/右手都过了，轮到我（27张）。UI 提示给出"拆3个10出对10"，用户不可理解。
 * 手牌 27 张：♦6♦7♦9♦10 | 2♥癞×2 | A♥A♥A♦ | ♠4♠4 | ♣5♥5 | ♠6♣6 |
 *             ♠10♥10♠10 | J♠J♠J♥（钢板10-J）| 8♥8♥ | 2♠ | K♠ | 5♣ | 4♣ */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard } from '../guandan-core.js';
import { __dbg } from '../coach/brain.js';
import { comboText } from '../guandan-core.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);

const myHand = [
  mk(6, 3), mk(7, 3), mk(9, 3), mk(10, 3),        // ♦6♦7♦9♦10
  mk(15, 1), mk(15, 1, 1),                           // 红桃2×2 癞子（打2）
  mk(14, 1), mk(14, 1, 1), mk(14, 3),              // A♥A♥A♦
  mk(4, 0), mk(4, 0, 1),                           // ♠4♠4
  mk(5, 2), mk(5, 1),                              // ♣5♥5
  mk(6, 0), mk(6, 2),                              // ♠6♣6
  mk(10, 0), mk(10, 1), mk(10, 0, 1),              // ♠10♥10♠10
  mk(11, 0), mk(11, 0, 1), mk(11, 1),              // J♠J♠J♥
  mk(8, 1), mk(8, 1, 1),                           // 8♥8♥
  mk(15, 0),                                        // 2♠
  mk(13, 0),                                       // K♠
  mk(5, 2, 1),                                     // 5♣（另一副）
  mk(4, 2),                                        // ♣4
];

/* 其余三家手牌：左手 25（含对9）、对家 25（领出过对3）、右手 27，剩下的用小牌凑 */
const nine = [mk(9, 0), mk(9, 1)];
const pair3 = [mk(3, 0), mk(3, 0, 1)];
const used = new Set([...myHand, ...nine, ...pair3]);
const pool = [];
for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
  const c = mk(r, s, d);
  if (!used.has(c) && !pool.includes(c)) pool.push(c);
}
const h1 = [...nine, ...pool.splice(0, 23)];   // 左手 25
const h2 = [...pair3, ...pool.splice(0, 23)];  // 对家 25
const h3 = pool.splice(0, 27);                 // 右手 27

const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });
g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
g.hands = [myHand, h1, h2, h3];
g.phase = PHASE.PLAY;
g.turn = 2; g.last = null; g.passCount = 0;
console.log('手数:', g.hands.map(h => h.length).join('/'));

/* 复盘出牌序列：对家领对3 → 右手过 → 我过 → 左手对9顶上 → 对家过 → 右手过 → 轮到我 */
g._apply(2, { t: 'pair', rank: 3, cards: pair3 });
g._pass(3); g._pass(0);
g._apply(1, { t: 'pair', rank: 9, cards: nine });
g._pass(2); g._pass(3);
console.log('轮到 seat', g.turn, '| lastPlayer =', g.lastPlayer, '| last =', comboText(g.last, g.level));

const r = g.teach();
console.log('\n=== teach() 建议 ===');
console.log('headline:', r.headline, '| combo:', r.combo ? comboText(r.combo, g.level) : '【不要】');
(r.story || []).forEach((l, i) => console.log(`  story${i + 1}:`, l));
if (r.altText) console.log('  alt:', r.altText);
console.log('--- scored top12 ---');
for (const x of (__dbg.last?.scored || []).slice(0, 12)) {
  console.log(`  ${comboText(x.p, g.level)} s=${x.s} gain=${x.gain} brk=${x.brk || '-'} facts=[${(x.facts || []).map(f => f.k + (f.n != null ? ':' + f.n : '')).join(',')}]`);
}
