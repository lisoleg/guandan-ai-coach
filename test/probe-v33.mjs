/* probe-v33.mjs —— 复现 fix31 截图1：打2，左手AI 领出三个4
 * 我23张：同花顺♠10JQKA + 钢板10-J-Q三连对 + 顺子7♥8♠9♥10♠J♥ + 级牌对2♥2♣ + 对8♣8♦ + 单9♥5♥3♥
 * 教练建议"出三个8"（拆顺子8♠+8♣8♦），用户认为该"不要"（对手三个4没威胁，过牌损失小）
 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText } from '../guandan-core.js';
import { __dbg } from '../coach/brain.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const myHand = [
  // 同花顺 ♣10 J Q K A
  mk(10, 2), mk(11, 2), mk(12, 2), mk(13, 2), mk(14, 2),
  // 连对 10-J-Q：10♠10♠ J♥J♥ Q♠Q♦
  mk(10, 0), mk(10, 0, 1), mk(11, 1), mk(11, 1, 1), mk(12, 0), mk(12, 3),
  // 顺子 7♦8♠9♥10♣J♦（10♣第二副）
  mk(7, 3), mk(8, 0), mk(9, 1), mk(10, 2, 1), mk(11, 3),
  // 级牌对 2♣2♣（打2，双癞子）
  mk(15, 2), mk(15, 2, 1),
  // 对8 + 单张
  mk(8, 1), mk(8, 2),
  mk(9, 3),     // 9♦
  mk(5, 1),     // 5♥
  mk(3, 1),     // 3♥
];
/* 左手 19（领出三个4）、对家 21、右手 23 */
const trio4 = [mk(4, 0), mk(4, 2), mk(4, 3)];
const used = new Set([...myHand, ...trio4]);
const pool = [];
for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
  const c = mk(r, s, d);
  if (!used.has(c) && !pool.includes(c)) pool.push(c);
}
const h1 = [...trio4, ...pool.splice(0, 16)];  // 左手 19
const h2 = pool.splice(0, 21);                 // 对家 21
const h3 = pool.splice(0, 23);                 // 右手 23

const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });  // 打2
g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
g.hands = [myHand, h1, h2, h3];
g.phase = PHASE.PLAY;
g.turn = 2; g.last = null; g.passCount = 0;
console.log('手数:', g.hands.map(h => h.length).join('/'));

g._apply(1, { t: 'triple', rank: 4, cards: trio4 });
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
  console.log('usable 数 =', __dbg.last.usable?.length, '| isFree =', __dbg.last.isFree, '| before =', __dbg.last.before);
}

/* 手数对比：三个8（拆顺子） vs 三个J vs 不要 */
const { minHands } = await import('../guandan-teach.js');
const before = minHands(myHand, g.level, { budget: 80 });
console.log('\n--- 手数对比（before=' + before + '）---');
for (const [name, cards] of [
  ['三个8（8♠+8♥8♣，拆顺子）', [mk(8, 0), mk(8, 1), mk(8, 2)]],
  ['三个8（8♥8♣+癞子，不拆顺子）', [mk(8, 1), mk(8, 2), mk(15, 2)]],
  ['三个J（J♥J♥+J♣同花顺）', [mk(11, 1), mk(11, 1, 1), mk(11, 2)]],
  ['三个Q（Q♠Q♦+Q♣同花顺）', [mk(12, 0), mk(12, 3), mk(12, 2)]],
  ['三个10（10♠10♠+10♣同花顺）', [mk(10, 0), mk(10, 0, 1), mk(10, 2)]],
]) {
  const rest = myHand.filter(c => !cards.includes(c));
  const after = minHands(rest, g.level, { budget: 80 });
  console.log(`  ${name}: ${before}→${after} (gain=${before - after})`);
}
