/* fix34 探针：三场景复现（2026-11-21）
 * S1 打3自由出牌27张：四个2真炸+J炸+K准炸+同花顺+对7 → 不该拆2炸出三个2带对7
 * S2 打3跟单4♦：应出单6（不拆结构），不该拆对级牌出单3、更不该拆同花顺出单A
 * S3 打3自由出牌26张：K×4+对级牌+JJJ+对7 → 三个J带对7（不拆），不该三个K带对级牌（拆K炸）
 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText } from '../guandan-core.js';
import { __dbg } from '../coach/brain.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const J = (big, d = 0) => mkCard(99, big ? 5 : 4, d);
const lv = 3;

function buildGame(myHand, others) {
  const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });
  g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
  g.hands = [myHand, ...others];
  g.phase = PHASE.PLAY;
  return g;
}

function dump(g, label) {
  const r = g.teach();
  console.log(`\n=== ${label} ===`);
  console.log('headline:', r.headline);
  console.log('text:', (r.text || '').slice(0, 120));
  const d = __dbg.last;
  if (d?.scored) {
    for (const s of d.scored.slice(0, 10)) {
      const t = s.combo ? comboText(s.combo, lv) : (s.p ? comboText(s.p, lv) : '?');
      console.log(`  ${t} s=${s.s} gain=${s.gain} keep=${s.keep} brk=${s.brk ?? '-'} facts=[${(s.facts || []).map(f => f.k + (f.n !== undefined ? ':' + f.n : '')).join(',')}]`);
      if (s.why?.length) for (const w of s.why) console.log('      ·', w);
    }
  }
  return r;
}

/* ── S1 打3 自由出牌 27 张 ── */
const h1 = [
  mk(3, 1),                                  // 3♥ 癞子
  mk(15, 0), mk(15, 1), mk(15, 2), mk(15, 3), // 四个2 真炸
  mk(13, 0), mk(13, 2), mk(13, 1),           // K×3（+癞子=准炸）
  mk(7, 2), mk(7, 0),                        // 对7
  mk(9, 0), mk(9, 1),                        // 对9
  mk(4, 0), mk(4, 1),                        // 对4
  mk(6, 0), mk(8, 0), mk(10, 0), mk(12, 0),  // 散单 6/8/10/Q
];
{
  const used = new Set(h1);
  const pool = [];
  for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
    const c = mk(r, s, d);
    if (!used.has(c) && !pool.includes(c)) pool.push(c);
  }
  const g = buildGame(h1, [pool.splice(0, 27), pool.splice(0, 27), pool.splice(0, 27)]);
  g.last = null; g.lastPlayer = null; g.passCount = 0; g.turn = 0;
  const r = dump(g, 'S1 打3 自由出牌（四个2+J炸+K准炸+对7）');
  console.log('期望：不拆2炸；候选里三个2带对7 应被重罚');
}

/* ── S2 打3 跟左手AI单4♦ ── */
const h2 = [
  mk(3, 1),                                  // 3♥ 癞子
  mk(3, 3), mk(3, 2),                        // 对级牌 3♦3♣
  mk(10, 2), mk(11, 2), mk(12, 2), mk(13, 2), mk(14, 2), // ♣10-A 同花顺（含A♣）
  mk(6, 0),                                  // 6♠ ← 应出这张
  mk(15, 0), mk(15, 1),                      // 对2
  mk(9, 0), mk(9, 1),                        // 对9
  mk(5, 1), mk(5, 2),                        // 对5
  mk(8, 0), mk(8, 1),                        // 对8
  mk(12, 0), mk(12, 1),                      // 对Q
  mk(4, 0),                                  // 4♠
  mk(7, 1),                                  // 7♥
  mk(10, 0),                                 // 10♠
];
{
  const used = new Set(h2);
  const pool = [];
  for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
    const c = mk(r, s, d);
    if (!used.has(c) && !pool.includes(c)) pool.push(c);
  }
  const four4 = [mk(4, 1), mk(4, 2), mk(4, 3)];
  const g = buildGame(h2, [[...four4, ...pool.splice(0, 21)], pool.splice(0, 25), pool.splice(0, 25)]);
  g._apply(1, { t: 'single', rank: 4, cards: four4 });
  g._pass(2); g._pass(3);
  const r = dump(g, 'S2 跟单4♦（应出单6，不拆对级牌/同花顺）');
  console.log('期望：单6');
}

/* ── S3 打3 自由出牌 26 张 ── */
const h3 = [
  mk(3, 1), mk(3, 3), mk(3, 2),              // 癞子 + 对级牌
  mk(11, 0), mk(11, 1), mk(11, 3),           // J♠J♥J♦ 独立三头
  mk(8, 2), mk(9, 2), mk(10, 2), mk(11, 2), mk(12, 2), // ♣8-Q 同花顺（含J♣）
  mk(13, 0), mk(13, 3), mk(13, 1),           // K♠K♦K♥ ×3（+癞子=准炸）
  mk(7, 2), mk(7, 0),                        // 对7
  mk(5, 1), mk(5, 2),                        // 对5
  mk(9, 0), mk(9, 3),                        // 对9
  mk(4, 0), mk(4, 1),                        // 对4
  mk(6, 3),                                  // 6♦
  mk(10, 0),                                 // 10♠
];
{
  const used = new Set(h3);
  const pool = [];
  for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
    const c = mk(r, s, d);
    if (!used.has(c) && !pool.includes(c)) pool.push(c);
  }
  const g = buildGame(h3, [pool.splice(0, 26), pool.splice(0, 26), pool.splice(0, 26)]);
  g.last = null; g.lastPlayer = null; g.passCount = 0; g.turn = 0;
  const r = dump(g, 'S3 打3 自由出牌（K×4+JJJ+同花顺含J♣+对7）');
  console.log('期望：三个J带对7（不拆）；三个K带对级牌（拆K炸）应被重罚');
}
