/* probe-v31.mjs —— 复现截图1：打2 局2/4
 * 我18张=min4手（顺子5-9wild + 炸4 + 炸3 + 三带二A带KK）
 * 左手AI 领出 顺子9→K，对家不要、右手不要，轮到我。教练给了"不要"，用户认为该开炸。
 * 牌（截图）：5♠6♣8♠9♠ 2♥(级牌癞子) 4♠4♦4♣4♦ 3♥3♦3♣3♠ A♥A♦A♣ K♠K♥ */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText } from '../guandan-core.js';
import { __dbg } from '../coach/brain.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const myHand = [
  mk(5, 0), mk(6, 3), mk(8, 0), mk(9, 0),          // 5♠ 6♣ 8♠ 9♠
  mk(15, 1),                                        // 2♥ 级牌癞子
  mk(4, 0), mk(4, 2), mk(4, 3), mk(4, 2, 1),        // 4♠4♦4♣4♦
  mk(3, 1), mk(3, 2), mk(3, 3), mk(3, 0),           // 3♥3♦3♣3♠
  mk(14, 1), mk(14, 2), mk(14, 3),                  // A♥A♦A♣
  mk(13, 0), mk(13, 1),                             // K♠K♥
];
/* 左手 20（领出顺子9-K）、对家 27、右手 27 */
const straight9K = [mk(9,0), mk(10,1,1), mk(11,2), mk(12,0,1), mk(13,2,1)]; // 9♠10♥J♦Q♠K♦
const used = new Set([...myHand, ...straight9K]);
const pool = [];
for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
  const c = mk(r, s, d);
  if (!used.has(c) && !pool.includes(c)) pool.push(c);
}
const h1 = [...straight9K, ...pool.splice(0, 15)]; // 左手 20
const h2 = pool.splice(0, 27);                     // 对家 27
const h3 = pool.splice(0, 27);                     // 右手 27

const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });  // 打2
g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
g.hands = [myHand, h1, h2, h3];
g.phase = PHASE.PLAY;
g.turn = 2; g.last = null; g.passCount = 0;
console.log('手数:', g.hands.map(h => h.length).join('/'));

g._apply(1, { t: 'straight', rank: 9, high: 13, cards: straight9K });
g._pass(2); g._pass(3);
console.log('轮到 seat', g.turn, '| last =', comboText(g.last, g.level), '(lastPlayer=' + g.lastPlayer + ')');

const r = g.teach();
console.log('\n=== teach() 建议 ===');
console.log('headline:', r.headline, '| combo:', r.combo ? comboText(r.combo, g.level) : '【不要】');
(r.reasons || []).forEach(l => console.log('  reason:', l));
(r.story || []).forEach((l, i) => console.log(`  story${i + 1}:`, l));
if (r.altText) console.log('  alt:', r.altText);
if (__dbg?.last?.scored) {
  console.log('--- top12 scored ---');
  for (const s of __dbg.last.scored.slice(0, 12)) {
    if (!s?.combo) { console.log('  (pass)', JSON.stringify(s).slice(0, 200)); continue; }
    console.log(`  ${comboText(s.combo, g.level)} s=${s.s} gain=${s.gain} brk=${s.brk ?? '-'} keep=${s.keep} facts=[${(s.facts || []).join(',')}]`);
  }
  console.log('--- pass 分数与 top 对比 ---');
  console.log('top =', JSON.stringify(__dbg.last.top)?.slice(0, 300));
  console.log('usable 数 =', __dbg.last.usable?.length, '| isFree =', __dbg.last.isFree, '| before =', __dbg.last.before);
}
