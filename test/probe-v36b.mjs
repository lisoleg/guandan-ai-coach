/* probe-v36b.mjs —— fix36 建议类四场景复现（2026-11-22，打2，级牌=2，癞子=红桃2）
 * S2 自由出牌（开局27张）：教练推钢板9-10，用户认为该领单6（小牌+有王可收）
 * S3 跟左手AI单7：教练推单Q，用户认为该出单8（最小够压，8有冗余）
 * S4 跟三个10带对4：教练推三个A带对级牌2，用户认为该带对5（级牌不该拆去带牌）
 * S5 跟左手AI单A（外面还有1个王）：教练推出级牌2说"账我算过了"，用户认为出2必被王压没意义
 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText } from '../guandan-core.js';
import { __dbg } from '../coach/brain.js';
import { minHands } from '../guandan-teach.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const W = (d = 0) => mk(15, 2, d);            // 红桃2 = 癞子（打2）
const SJ = (d = 0) => mkCard(99, 4, d);       // 小王
const BJ = (d = 0) => mkCard(99, 5, d);       // 大王

function newGame() {
  const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });
  g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
  g.phase = PHASE.PLAY;
  return g;
}

function dump(g, label, expect) {
  console.log(`\n========== ${label} ==========`);
  console.log('[debug] turn =', g.turn, '| last =', g.last ? comboText(g.last, g.level) : null, '| lastPlayer =', g.lastPlayer);
  const r = g.teach();
  console.log('headline:', r.headline);
  console.log('combo:', r.combo ? comboText(r.combo, g.level) : '【不要】');
  (r.reasons || []).forEach(l => console.log('  reason:', l));
  if (r.altText) console.log('  alt:', r.altText);
  const d = __dbg.last;
  if (d?.scored) {
    for (const s of d.scored.slice(0, 10)) {
      const t = s.combo ? comboText(s.combo, g.level) : '(pass)';
      console.log(`  ${t} s=${s.s} gain=${s.gain} keep=${s.keep} brk=${s.brk ?? '-'} facts=[${(s.facts || []).map(f => f.k + (f.n !== undefined ? ':' + f.n : '')).join(',')}]`);
    }
  }
  if (expect) console.log('>> 期望：', expect);
  return r;
}

/* ── S2：自由出牌（开局，27 张，钢板9-10 vs 单6） ── */
{
  const myHand = [
    mk(4, 1), mk(5, 2), mk(6, 0), mk(8, 3), W(),           // 4♥5♣6♠8♦ + 癞子（4-8 逢人配同花顺料）
    mk(9, 0), mk(9, 1), mk(9, 2),                          // 9×3
    mk(10, 0), mk(10, 1), mk(10, 2),                       // 10×3
    mk(12, 0), mk(12, 3),                                  // Q×2
    mk(15, 0), mk(15, 3),                                  // 2×2（级牌对）
    mk(7, 1), mk(7, 2), mk(7, 3),                          // 7×3
    mk(5, 0), mk(5, 3),                                    // 5×2
    mk(14, 0), mk(13, 0), mk(11, 0),                       // A K J
    mk(6, 1), mk(6, 3),                                    // 6×2
    SJ(), BJ(),
  ];
  const g = newGame();
  const pool = [];
  for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
    const c = mk(r, s, d);
    if (!myHand.includes(c) && !pool.includes(c)) pool.push(c);
  }
  g.hands = [myHand, pool.splice(0, 27), pool.splice(0, 27), pool.splice(0, 27)];
  g.turn = 0; g.last = null; g.lastPlayer = -1; g.passCount = 0;
  const before = minHands(myHand, g.level, { budget: 80 });
  console.log('\n========== S2 自由出牌（开局27张）==========');
  console.log('before =', before, '手');
  for (const [name, cards] of [
    ['钢板9-10（用癞子？不用）', [mk(9,0),mk(9,1),mk(9,2),mk(10,0),mk(10,1),mk(10,2)]],
    ['单6（6♠）', [mk(6,0)]],
    ['单4', [mk(4,1)]],
    ['对6', [mk(6,0),mk(6,3)]],
  ]) {
    const rest = myHand.filter(c => !cards.includes(c));
    const after = minHands(rest, g.level, { budget: 80 });
    console.log(`  ${name}: ${before}→${after} (gain=${before - after})`);
  }
  dump(g, 'S2 teach()');
}

/* ── S3：跟左手AI 单7（27 张） ── */
{
  const myHand = [
    mk(8, 0), mk(8, 1), mk(8, 2), mk(8, 3),               // 8×4（冗余）
    mk(9, 0), mk(9, 1),                                    // 9×2
    mk(10, 0), mk(10, 1), mk(10, 2),                       // 10×3
    mk(11, 0), mk(11, 2),                                  // J×2
    mk(12, 0), mk(12, 2),                                  // Q×2
    mk(14, 0), mk(14, 1), mk(14, 2),                       // A×3
    W(), mk(15, 0), mk(15, 2),                             // 癞子 + 级牌对
    mk(7, 1), mk(7, 2), mk(7, 3),                          // 7×3
    mk(5, 0), mk(5, 2),                                    // 5×2
    mk(13, 0), mk(6, 1), mk(3, 1), SJ(),                   // K 6 3 小王
  ];
  const g = newGame();
  const single7 = [mk(7, 0)];
  const pool = [];
  for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
    const c = mk(r, s, d);
    if (!myHand.includes(c) && !single7.includes(c) && !pool.includes(c)) pool.push(c);
  }
  g.hands = [myHand, pool.splice(0, 26), pool.splice(0, 27), pool.splice(0, 26)];
  g.turn = 0;
  g._apply(1, { t: 'single', rank: 7, cards: single7 });
  g._pass(2); g._pass(3);
  console.log('\n========== S3 跟单7（左手AI领出）==========');
  const before = minHands(myHand, g.level, { budget: 80 });
  for (const [name, cards] of [
    ['单8', [mk(8,0)]],
    ['单9', [mk(9,0)]],
    ['单Q', [mk(12,0)]],
    ['单K', [mk(13,0)]],
  ]) {
    const rest = myHand.filter(c => !cards.includes(c));
    const after = minHands(rest, g.level, { budget: 80 });
    console.log(`  ${name}: ${before}→${after} (gain=${before - after})`);
  }
  dump(g, 'S3 teach()');
}

/* ── S4：跟三个10带对4（26 张），三个A带对5 vs 三个A带对级牌 ── */
{
  const myHand = [
    mk(10, 0), mk(10, 1), mk(10, 2), mk(10, 3),           // 10×4
    mk(11, 0), mk(11, 2),                                  // J×2
    mk(12, 0), mk(12, 2),                                  // Q×2
    mk(14, 0), mk(14, 1), mk(14, 2),                       // A×3
    W(), mk(15, 0), mk(15, 2),                             // 癞子 + 级牌对
    mk(8, 0), mk(8, 1),                                    // 8×2
    mk(9, 0), mk(9, 1),                                    // 9×2
    mk(7, 1), mk(7, 2), mk(7, 3),                          // 7×3
    mk(5, 0), mk(5, 2),                                    // 5×2
    mk(13, 0), mk(6, 1), mk(3, 1),                         // K 6 3
  ];
  const g = newGame();
  const last10 = [mk(4, 0), mk(4, 1), mk(4, 3), mk(6, 0), mk(6, 2)];
  const pool = [];
  for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
    const c = mk(r, s, d);
    if (!myHand.includes(c) && !last10.includes(c) && !pool.includes(c)) pool.push(c);
  }
  g.hands = [myHand, pool.splice(0, 25), pool.splice(0, 26), pool.splice(0, 25)];
  g.turn = 0;
  g._apply(1, { t: 'trio2', rank: 10, cards: last10 });
  g._pass(2); g._pass(3);
  console.log('\n========== S4 跟三个10带对4（左手AI领出）==========');
  const before = minHands(myHand, g.level, { budget: 80 });
  for (const [name, cards] of [
    ['三个A带对5', [mk(14,0),mk(14,1),mk(14,2),mk(5,0),mk(5,2)]],
    ['三个A带对级牌(2♠2♦)', [mk(14,0),mk(14,1),mk(14,2),mk(15,0),mk(15,2)]],
    ['三个10带对8（不拆，直接压）', [mk(10,0),mk(10,1),mk(10,2),mk(8,0),mk(8,1)]],
  ]) {
    const rest = myHand.filter(c => !cards.includes(c));
    const after = minHands(rest, g.level, { budget: 80 });
    console.log(`  ${name}: ${before}→${after} (gain=${before - after})`);
  }
  dump(g, 'S4 teach()');
}

/* ── S5：跟左手AI 单A（20 张，外面还有1个王） ── */
{
  const myHand = [
    mk(10, 0), mk(10, 1),                                  // 10×2
    mk(11, 0), mk(12, 0), mk(14, 0),                       // J Q A
    W(), mk(15, 0),                                        // 癞子 + 级牌2♦
    mk(8, 0), mk(8, 1),                                    // 8×2
    mk(9, 0), mk(9, 1),                                    // 9×2
    mk(7, 0), mk(7, 1), mk(7, 2),                          // 7×3
    mk(13, 0), mk(6, 1), mk(3, 1),                         // K 6 3
    mk(12, 2), mk(11, 2),                                  // Q J（第二副）
  ];
  // 手里没有王；已出的牌里 3 个王 + 6 张级牌 → 外面王剩 1
  const played = [SJ(), SJ(1), BJ(), mk(15,1), mk(15,3), mk(15,2,1), mk(14,1), mk(14,3), mk(13,1), mk(13,2)];
  const g = newGame();
  const singleA = [mk(14, 2)];
  const pool = [];
  for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
    const c = mk(r, s, d);
    if (!myHand.includes(c) && !singleA.includes(c) && !played.includes(c) && !pool.includes(c)) pool.push(c);
  }
  const left = 27 - 9;   // 左手AI 18张（领出单A前27，出1张后26？截图：左手18张含已出的A→领出前19）
  g.hands = [myHand, pool.splice(0, 18), pool.splice(0, 18), pool.splice(0, 18)];
  g.turn = 0;
  for (const c of played) g.seen[c] = (g.seen[c] || 0) + 1;
  g._apply(1, { t: 'single', rank: 14, cards: singleA });
  g._pass(2); g._pass(3);
  console.log('\n========== S5 跟单A（左手AI领出，外面还有1个王）==========');
  const before = minHands(myHand, g.level, { budget: 80 });
  for (const [name, cards] of [
    ['级牌单2♦', [mk(15,0)]],
    ['不要(pass)', []],
  ]) {
    if (!cards.length) { console.log(`  ${name}: 过`); continue; }
    const rest = myHand.filter(c => !cards.includes(c));
    const after = minHands(rest, g.level, { budget: 80 });
    console.log(`  ${name}: ${before}→${after} (gain=${before - after})`);
  }
  dump(g, 'S5 teach()');
}
