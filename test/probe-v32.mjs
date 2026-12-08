/* probe-v32.mjs —— 复现截图2：打4 局1/4
 * 我24张，右手AI 出单9。教练建议出单A（10→9手）。用户问：为什么不出J？
 * 牌（截图）：5♠6♣8♠9♠ 4♥(级牌癞子) Q♠Q♥Q♦Q♣ 7♥8♥9♠10♠J♠ 4♦4♣4♣
 *             9♥9♦ 7♠7♣ 3♣ A♣ 大王 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText } from '../guandan-core.js';
import { __dbg } from '../coach/brain.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const myHand = [
  mk(5, 0), mk(6, 3), mk(8, 0), mk(9, 0),          // 5♠ 6♣ 8♠ 9♠
  mk(4, 1),                                        // 4♥ 级牌癞子（打4）
  mk(12, 0), mk(12, 1), mk(12, 2), mk(12, 3),      // Q♠Q♥Q♦Q♣
  mk(7, 1), mk(8, 1), mk(9, 0, 1), mk(10, 0), mk(11, 0),  // 7♥8♥9♠10♠J♠（自然顺子7-J）
  mk(4, 2), mk(4, 3), mk(4, 2, 1),                 // 4♦4♣4♣（+级牌4♥=准炸）
  mk(9, 1), mk(9, 2),                              // 9♥9♦
  mk(7, 0), mk(7, 3),                              // 7♠7♣
  mk(3, 3),                                        // 3♣
  mk(14, 3),                                       // A♣
  195,                                             // 大王
];
/* 右手 23（出单9）、左手 19、对家 14 */
const nine = [mk(9, 3, 1)];  // 9♣（右手出的单9）
const used = new Set([...myHand, ...nine]);
const pool = [];
for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
  const c = mk(r, s, d);
  if (!used.has(c) && !pool.includes(c)) pool.push(c);
}
const h3 = [...nine, ...pool.splice(0, 22)];  // 右手 23
const h1 = pool.splice(0, 19);                // 左手 19
const h2 = pool.splice(0, 14);                // 对家 14

const g = new GuandanGame({ levelIdx: 2, auto: false, onEvent: () => {} });  // 打4
g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
g.hands = [myHand, h1, h2, h3];
g.phase = PHASE.PLAY;
g.turn = 2; g.last = null; g.passCount = 0;
console.log('手数:', g.hands.map(h => h.length).join('/'));

/* 序列：右手AI 出单9 → 直接轮到我（截图中央"9 右手AI 的牌"，你 24 张待出） */
g._apply(3, { t: 'single', rank: 9, cards: nine });
console.log('轮到 seat', g.turn, '| last =', comboText(g.last, g.level), '(lastPlayer=' + g.lastPlayer + ')');

const r = g.teach();
console.log('\n=== teach() 建议 ===');
console.log('headline:', r.headline, '| combo:', r.combo ? comboText(r.combo, g.level) : '【不要】');
(r.reasons || []).forEach(l => console.log('  reason:', l));
(r.story || []).forEach((l, i) => console.log(`  story${i + 1}:`, l));
if (r.altText) console.log('  alt:', r.altText);

/* 手数对比：单A vs 单J vs 级牌 */
const { minHands } = await import('../guandan-teach.js');
const before = minHands(myHand, g.level, { budget: 80 });
console.log('\n--- 手数对比（before=' + before + '）---');
for (const [name, cards] of [
  ['单A♣', [mk(14, 3)]],
  ['单J♠', [mk(11, 0)]],
  ['级牌4♥', [mk(4, 1)]],
  ['大王', [195]],
]) {
  const rest = myHand.filter(c => !cards.includes(c));
  const after = minHands(rest, g.level, { budget: 80 });
  console.log(`  ${name}: ${before}→${after} (gain=${before - after})`);
}

if (__dbg?.last?.scored) {
  console.log('--- top10 scored ---');
  for (const s of __dbg.last.scored.slice(0, 10)) {
    if (!s?.combo) { console.log('  (pass)', JSON.stringify(s).slice(0, 160)); continue; }
    console.log(`  ${comboText(s.combo, g.level)} s=${s.s} gain=${s.gain} brk=${s.brk ?? '-'} keep=${s.keep} facts=[${(s.facts || []).join(',')}]`);
  }
}
