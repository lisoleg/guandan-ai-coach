/* probe-v30.mjs —— 复现：对王在手，左手AI领出单K，教练为什么不出单大王
 * 局面（截图）：打2 第2局——左手AI 领出 单K♦，对家不要、右手不要，轮到我（26张）。
 * 手牌（按截图牌行）：5♠6♣8♠9♠ 2♥(级牌癞子) 4♠4♦4♣4♦ 3♣3♠ 8♥ 9♥10♥J♥Q♥
 *                     A♠A♥A♦A♣ K♥K♠ 6♦ 小王 大王 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText } from '../guandan-core.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);

const myHand = [
  mk(5, 0), mk(6, 3), mk(8, 0), mk(9, 0),          // 5♠ 6♣ 8♠ 9♠
  mk(15, 1),                                        // 2♥ 级牌癞子
  mk(4, 0), mk(4, 2), mk(4, 3), mk(4, 2, 1),        // 4♠4♦4♣4♦（两副）
  mk(3, 3), mk(3, 0),                               // 3♣ 3♠
  mk(8, 1),                                         // 8♥
  mk(9, 1), mk(10, 1), mk(11, 1), mk(12, 1),        // 9♥ 10♥ J♥ Q♥
  mk(14, 0), mk(14, 1), mk(14, 2), mk(14, 3),       // A♠A♥A♦A♣
  mk(13, 1), mk(13, 0),                             // K♥ K♠
  mk(6, 2),                                         // 6♦
  72, 87,                                           // 小王 大王
];

/* 其余三家：左手 26（领出K♦）、对家 27、右手 27，用小牌凑 */
const kK = [mk(13, 2)];                              // K♦（左手领出）
const used = new Set([...myHand, ...kK]);
const pool = [];
for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
  const c = mk(r, s, d);
  if (!used.has(c) && !pool.includes(c)) pool.push(c);
}
const h1 = [...kK, ...pool.splice(0, 25)];   // 左手 26
const h2 = pool.splice(0, 27);               // 对家 27
const h3 = pool.splice(0, 27);               // 右手 27

const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });  // 打2
g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
g.hands = [myHand, h1, h2, h3];
g.phase = PHASE.PLAY;
g.turn = 2; g.last = null; g.passCount = 0;
console.log('手数:', g.hands.map(h => h.length).join('/'));

/* 复盘出牌序列：左手领出 单K♦ → 对家不要 → 右手不要 → 轮到我 */
g._apply(1, { t: 'single', rank: 13, cards: kK });
g._pass(2); g._pass(3);
console.log('轮到 seat', g.turn, '| last =', comboText(g.last, g.level), '(lastPlayer=' + g.lastPlayer + ')');

const r = g.teach();
console.log('\n=== teach() 建议 ===');
console.log('headline:', r.headline, '| combo:', r.combo ? comboText(r.combo, g.level) : '【不要】');
(r.reasons || []).forEach(l => console.log('  reason:', l));
(r.story || []).forEach((l, i) => console.log(`  story${i + 1}:`, l));
if (r.altText) console.log('  alt:', r.altText);
if (r.window) console.log('  window:', comboText(r.window.play, g.level));
if (r.scored) {
  console.log('--- top10 scored ---');
  for (const s of r.scored.slice(0, 10))
    console.log(`  ${comboText(s.combo, g.level)} s=${s.s} gain=${s.gain} brk=${s.brk ?? '-'} keep=${s.keep} facts=[${(s.facts || []).join(',')}]`);
}
