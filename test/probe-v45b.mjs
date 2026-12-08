/* fix45 第二批探针（2026-11-25 用户反馈 7 条）
 *
 * S4 准炸账：同花顺占掉的 J 不能算进炸弹量（用户："准炸弹JJJJ不可能组的，
 *    因为要拆同花顺非常不值"）。
 * S5 altBomb：手上有炸弹但没开 → 解释为什么没开（"没解释为什么没出9999炸弹"）。
 * S6 对家走完后的定位：文案要说"头游到手、看牌权"而不是"不让他走完"
 *    （"对家AI都走完了，现在不是压左手AI的问题"）。
 * S7 残局大牌：对手 ≤8 张时领出该转大牌夺权（"尽量出大牌夺取牌权"）。
 * S8 structHit 账目："账我算过了"要带具体手数（"账我算过了——为什么没解释"）。
 * S9 同花顺 vs 炸弹：要讲"同花顺压得过普通炸弹"（"没有具体解释"）。
 * S10 AI 喂牌：对手只剩 1 张时，AI 座位不得领出单张喂他走。
 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText } from '../guandan-core.js';
import { __dbg } from '../coach/brain.js';
import { handPower } from '../coach/tactics.js';
import { explainDecision } from '../coach/explain.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const BJ = (d = 0) => [87, 195][d];

function newGame(levelIdx = 0, stubAi = true) {
  const g = new GuandanGame({ levelIdx, auto: false, onEvent: () => {} });
  if (stubAi) { g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {}; }
  g.phase = PHASE.PLAY;
  return g;
}
function fillPool(used) {
  const pool = [];
  for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
    const c = mkCard(r, s, d);
    if (!used.includes(c) && !pool.includes(c)) pool.push(c);
  }
  return pool;
}

let pass = 0, fail = 0;
const check = (cond, msg) => { console.log(cond ? `  ✓ ${msg}` : `  ✗ ${msg}`); cond ? pass++ : fail++; };

/* ── S4：准炸账。♠9-10-J-Q-K 同花顺占掉一张 J，外面还有 ♣J♦J♥J + 红桃2(癞子) ──
 * fix56 语义升级（2026-11-30）：同花顺计入炸弹数——本手 bombs = ♠9-K 天然顺
 * 1 条 + 红桃3-6+癞子补位顺 1 条 = 2（癞子被顺吃掉，JJJ 不再算准炸，
 * 原"组 JJJJ 要拆同花顺"的防两用目标达成）。 */
{
  const hand = [
    mk(9, 0), mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0),   // ♠9-K 同花顺
    mk(11, 1), mk(11, 2), mk(11, 3),                        // ♥J♣J♦J
    mk(15, 1),                                              // 红桃2 = 癞子（打2）
    mk(3, 1), mk(4, 1), mk(5, 1), mk(6, 1),                 // 红桃3-6 散
  ];
  const p = handPower(hand, 15);
  console.log('\n=== S4 准炸账（fix56：同花顺计入炸弹数）===');
  console.log(`  牌力文本：${p.text}`);
  check(p.bombs === 1, `炸弹量应为 1（fix58-8 只数天然：♠9-K 天然同花顺，红桃3-6癞子顺不算、JJJ 不准炸），实际 ${p.bombs}`);
}

/* ── S5：altBomb。手上有 8888 炸弹 + 普通候选，领出普通牌时要讲为什么没开炸 ── */
{
  const HAND = [
    mk(8, 0), mk(8, 1), mk(8, 2), mk(8, 3),        // 8888 炸
    mk(5, 0), mk(5, 1),                            // 对5
    mk(10, 0), mk(10, 1),                          // 对10
    mk(3, 0), mk(7, 0), mk(9, 0), mk(12, 0),       // 散
    mk(13, 1), mk(14, 1),                          // K A
  ];
  const g = newGame();
  const pool = fillPool(HAND);
  g.hands = [HAND, pool.splice(0, 27), pool.splice(0, 27), pool.splice(0, 24)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? HAND.length : 27);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  const r = g.teach();
  console.log('\n=== S5 altBomb（为什么没开8888）===');
  console.log('  领出:', r.combo ? comboText(r.combo, 15) : 'pass');
  (r.story || []).forEach((l, i) => console.log(`  ${i + 1} ${l}`));
  const story = (r.story || []).join('\n');
  const noBomb = !(r.combo && (r.combo.t === 'bomb' || r.combo.t === 'tonghua'));
  const explained = story.includes('我没有动') || story.includes('炸弹留') || story.includes('开炸');
  check(noBomb && explained, noBomb
    ? (explained ? '没开炸且解释了为什么留' : '没开炸但没解释')
    : `领出的是炸弹本身（${r.combo ? comboText(r.combo, 15) : ''}），本场景不适用`);
}

/* ── S6：对家走完后的定位文案 ── */
{
  const HAND = [
    mk(5, 0), mk(9, 0), mk(12, 0), mk(14, 0), mk(15, 0),
    mk(6, 1), mk(7, 1), mk(8, 1),
    mk(13, 2), mk(10, 2),
  ];
  const g = newGame();
  const pool = fillPool([...HAND]);
  const h2 = pool.splice(0, 27);
  g.hands = [HAND, pool.splice(0, 20), [], pool.splice(0, 20)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? HAND.length : s === 2 ? 0 : s === 1 ? 20 : 20);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  const r = g.teach();
  console.log('\n=== S6 对家走完后的定位文案 ===');
  (r.story || []).forEach((l, i) => console.log(`  ${i + 1} ${l}`));
  const story = (r.story || []).join('\n');
  const ok = story.includes('对家已经走完') && story.includes('二游') && story.includes('牌权');
  check(ok, ok ? '定位正确：头游到手、看牌权拿二游' : '文案没切换到"对家走完"口径');
}

/* ── S7：残局大牌夺权。对手都 ≤8 张，领出应偏大 ── */
{
  const HAND = [mk(3, 0), mk(7, 0), mk(11, 0), mk(13, 0), mk(14, 0), mk(15, 0), BJ(0)];
  const g = newGame();
  const pool = fillPool(HAND);
  g.hands = [HAND, pool.splice(0, 7), pool.splice(0, 7), pool.splice(0, 6)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? HAND.length : s === 1 ? 7 : s === 2 ? 7 : 6);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  const r = g.teach();
  console.log('\n=== S7 残局大牌夺权 ===');
  console.log('  领出:', r.combo ? comboText(r.combo, 15) : 'pass');
  (r.story || []).forEach((l, i) => console.log(`  ${i + 1} ${l}`));
  const topOrd = r.combo ? r.combo.cards.reduce((m, c) => Math.max(m, c), 0) : 0;
  // 手牌全是单张 → 领出必须是单张；残局应领大牌（A/2/大王），不是 3/7
  const big = r.combo && r.combo.t === 'single' && r.combo.rank >= 14;
  check(big, big ? '残局领出大牌（A/2/王）' : `残局还在领小牌（${r.combo ? comboText(r.combo, 15) : 'pass'}）`);
}

/* ── S8：structHit 账目具体化（纯 explainDecision 单测） ── */
{
  const ex = explainDecision({
    lv: 15, mode: 'play', free: true, myLeft: 10, handsBefore: 5, handsAfter: 4,
    opps: [{ seat: 1, left: 20 }, { seat: 2, left: 15 }, { seat: 3, left: 18 }],
    partnerLeft: 15, chosen: { t: 'trio2', trio: 8, pair: 5, rank: 8, cards: [1, 2, 3, 4, 5] },
    brk: '炸弹', facts: [{ k: 'structHit', brk: '炸弹' }],
    bombsLeft: 0,
  });
  console.log('\n=== S8 structHit 账目 ===');
  ex.lines.forEach((l, i) => console.log(`  ${i + 1} ${l}`));
  const story = ex.lines.join('\n');
  const ok = story.includes('5 手降到 4 手');
  check(ok, ok ? '账目带具体手数' : '账目没带手数');
}

/* ── S9：同花顺 vs 普通炸弹的具体理由 ── */
{
  const ex = explainDecision({
    lv: 15, mode: 'play', free: false, myLeft: 8, handsBefore: 4, handsAfter: 3,
    opps: [{ seat: 1, left: 20 }, { seat: 2, left: 15 }, { seat: 3, left: 18 }],
    partnerLeft: 15,
    chosen: { t: 'tonghua', rank: 8, cards: [1, 2, 3, 4, 5] },
    runnerUp: { t: 'bomb', rank: 5, len: 5, cards: [6, 7, 8, 9, 10] },
    altAfter: 3, facts: [], bombsLeft: 1,
  });
  console.log('\n=== S9 同花顺 vs 炸弹 ===');
  ex.lines.forEach((l, i) => console.log(`  ${i + 1} ${l}`));
  const ok = ex.lines.join('\n').includes('压得过一切普通炸弹');
  check(ok, ok ? '讲了同花顺压炸弹的硬规则' : '没讲大小差别');
}

/* ── S10：AI 喂牌。对手位（seat1）自由领出、而其对手 seat2 只剩 1 张 ──
 * 此时不许领单张（喂他走完）。 */
{
  const g = newGame(0, false);
  const pool = fillPool([]);
  const h0 = pool.splice(0, 27), h1 = pool.splice(0, 27), h2 = [pool.pop()], h3 = pool.splice(0, 26);
  g.hands = [h0, h1, h2, h3];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? 27 : s === 1 ? 27 : s === 2 ? 1 : 26);
  g.turn = 1; g.lastPlayer = -1; g.passCount = 0;
  const before = h1.length;
  const okStep = g.aiStep();
  const played = g.last;
  console.log('\n=== S10 AI 喂牌（seat1 领出、seat2 剩 1 张）===');
  console.log('  seat1 领出:', played && played.length ? comboText(played, 15) : '（无出牌记录）', '剩', h1.length);
  const fed = played && played.t === 'single';
  check(!fed, fed ? 'AI 领了单张——喂对手走完，愚蠢' : 'AI 没有领单张（残局表生效）');
}

/* ── S11：对手剩1张、手全是单张 → 必须领最大单张（fix45-I，审计局14/17/39）── */
{
  const HAND = [mk(3, 0), mk(7, 0), mk(11, 0), mk(13, 0), mk(14, 0), mk(15, 0), BJ(0)];
  const g = newGame();
  const pool = fillPool(HAND);
  const h1 = [pool.pop()];                       // 右手AI 只剩 1 张
  g.hands = [HAND, h1, pool.splice(0, 27), pool.splice(0, 25)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? HAND.length : s === 1 ? 1 : s === 2 ? 27 : 25);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  const r = g.teach();
  console.log('\n=== S11 对手剩1张（手全单张，必须领最大单张）===');
  console.log('  领出:', r.combo ? comboText(r.combo, 15) : 'pass');
  (r.story || []).forEach((l, i) => console.log(`  ${i + 1} ${l}`));
  const ok = r.combo && r.combo.t === 'single' && r.combo.rank >= 14;
  check(ok, ok ? '领了最大单张（没喂对手）' : `还在领小单（${r.combo ? comboText(r.combo, 15) : 'pass'}）`);
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
