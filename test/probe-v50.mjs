/* fix50 探针（2026-11-27 用户截图批）
 *
 * S1 (fix50-B) 复刻图2：右手AI领顺子4→8，我手上 ♣9~K 同花顺 + 9999炸 +
 *    连对QQ KK AA——推荐了顺子10→A：拆同花顺、手数 8→10。该敢于不要，
 *    且不许再说没数字的"外面压它的牌有限、放过去的损失算下来更大"。
 * S2 (fix50-A) 复刻图1：打5，手上 ♥4★5♥6♥7♥8 同花顺（级牌★占位）+ 2222真炸
 *    + 三个K——"4个炸弹"虚高：癞子已被同花顺占用，不能再当准炸的料。
 * S3 (fix50-C) 复刻图3：左手AI领单J，对家只剩11张是主攻——提示"不要"
 *    却不提最省的跟法单Q。要么推荐单Q，要么把"为什么不出单Q"讲出来。
 * S4 (fix50-D) 复刻图4：自由领出，对A vs 对J 手数一样——备选叙事不许说
 *    "先稳住这一轮"（级牌对还能压对A，级牌外面还多着）。
 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText, legalPlays } from '../guandan-core.js';
import { __dbg } from '../coach/brain.js';
import { handPower } from '../coach/tactics.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);

function newGame(levelIdx = 0) {
  const g = new GuandanGame({ levelIdx, auto: false, onEvent: () => {} });
  g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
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

function dump(g, label) {
  const r = g.teach();
  console.log(`\n=== ${label} ===`);
  console.log('headline:', r.headline);
  (r.story || []).forEach((l, i) => console.log(`  ${i + 1} ${l}`));
  const d = __dbg.last;
  if (d?.scored?.length) {
    console.log('  scored top8:', d.scored.slice(0, 8).map(x =>
      `${comboText(x.p, g.level)}(s=${x.s}${x.keep === false ? ',keep=F' : ''},after=${x.after})`).join(' '));
  }
  return r;
}

let pass = 0, fail = 0;
const assert = (cond, msg) => {
  if (cond) { pass++; console.log(`  ✓ ${msg}`); }
  else { fail++; console.log(`  ✗ ${msg}`); }
};

/* ── S1：跟顺子4→8 推顺子10→A（拆同花顺+手数8→10）——敢不要 ── */
{
  const HAND = [
    mk(9, 0), mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0),   // ♣9~K 同花顺
    mk(9, 3, 0), mk(9, 3, 1), mk(9, 1), mk(9, 2),           // 9999 炸
    mk(12, 1), mk(12, 3), mk(13, 1), mk(13, 2), mk(14, 1), mk(14, 3),  // 连对 QQ KK AA
    mk(8, 0), mk(8, 1),                                     // 对8
    mk(15, 5),                                              // 大王
    mk(5, 0), mk(3, 0), mk(4, 0),                           // 散5 散3 散4
  ];
  const lead = [mk(4, 2, 1), mk(5, 2, 1), mk(6, 2, 1), mk(7, 2, 1), mk(8, 2, 1)];  // 右手AI 顺子4→8
  const g = newGame(5);                                     // 本局打7
  const pool = fillPool([...HAND, ...lead]);
  g.hands = [HAND,
    pool.splice(0, 27),
    pool.splice(0, 27),
    [lead[0], lead[1], lead[2], lead[3], lead[4], ...pool.splice(0, 22)]];
  if (g.mem?.countOf) g.mem.countOf = () => 27;
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(3, { t: 'shunzi', rank: 8, cards: lead });
  g._pass(0); g._pass(1); g.turn = 0;
  const r = dump(g, 'S1 跟顺子4→8推顺子10→A：拆同花顺+手数8→10——敢不要');
  const c = r.combo;
  const story = (r.story || []).join('');
  assert(!c || !(c.t === 'shunzi' && c.cards.length === 5),
    `不该推荐拆同花顺的顺子10→A（实际：${c ? comboText(c, g.level) : '不要'}）`);
  assert(!story.includes('放过去的损失算下来更大'),
    '不许再说没数字的"放过去的损失算下来更大"');
}

/* ── S2：癞子被同花顺占用后不能再当准炸——"还有N个炸弹"不许虚高 ── */
{
  const HAND = [
    mk(4, 1), mk(5, 1), mk(6, 1), mk(7, 1), mk(8, 1),       // ♥4~8 同花顺（♥5=级牌癞子占位）
    mk(15, 0), mk(15, 1), mk(15, 2), mk(15, 3),             // 2222 真炸
    mk(13, 0), mk(13, 0, 1), mk(13, 1),                     // 三个K
    mk(4, 2), mk(4, 3),                                     // 对4
    mk(15, 5),                                              // 大王
    mk(10, 0), mk(3, 0),                                    // 散10 散3
  ];
  const g = newGame(3);                                     // 本局打5
  const pool = fillPool(HAND);
  g.hands = [HAND, pool.splice(0, 27), pool.splice(0, 27), pool.splice(0, 27)];
  if (g.mem?.countOf) g.mem.countOf = () => 27;
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  const r = dump(g, 'S2 打5：癞子在♥4~8同花顺里占位——fix56 口径炸弹数=2（2222真炸+♥4~8顺），KKK不许算准炸');
  const story = (r.story || []).join('');
  const p = handPower(HAND, g.level);
  console.log('  handPower.bombs =', p.bombs, '| story 炸弹句:', (story.match(/[^。；]*炸弹[^。；]*/) || [''])[0].slice(0, 80));
  /* fix56 语义升级：同花顺计入炸弹数 → 2222真炸 + ♥4★5♥6♥7♥8 顺 = 2 */
  assert(p.bombs === 1, `handPower 炸弹数应为 1（fix58-8 只数天然：2222真炸，癞子顺不算），实际 ${p.bombs}`);
  assert(!/还压着 [2-9] 个炸弹|还有 [2-9] 个炸弹/.test(story),
    `提示不许报 2 个以上炸弹（癞子被同花顺占用）`);
}

/* ── S3：左手AI领单J、对家主攻只剩11张——"不要"要提最省的跟法单Q ── */
{
  const HAND = [
    mk(9, 0), mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0),   // ♣9~K 同花顺（♣J ♣Q ♣K 在内）
    mk(9, 3, 0), mk(9, 3, 1), mk(9, 1), mk(9, 2),           // 9999 炸
    mk(12, 1), mk(12, 3), mk(13, 1), mk(13, 2), mk(14, 1), mk(14, 3),  // 连对 QQ KK AA
    mk(8, 0), mk(8, 1),                                     // 对8
    mk(5, 0), mk(3, 0),                                     // 散5 散3
  ];
  const lead = [mk(11, 2, 1)];                              // 左手AI 单J
  const g = newGame(5);
  const pool = fillPool([...HAND, ...lead]);
  g.hands = [HAND,
    [lead[0], ...pool.splice(0, 26)],
    pool.splice(0, 11),
    pool];
  if (g.mem?.countOf) g.mem.countOf = () => 27;
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(1, { t: 'single', rank: 11, cards: lead });
  g._pass(0); g.turn = 0;
  const r = dump(g, 'S3 跟单J（对家主攻剩11张）：该考虑最省的跟法单Q（或解释为什么不出）');
  const c = r.combo;
  const story = (r.story || []).join('');
  const d = __dbg.last;
  const qCand = d?.scored?.find(x => x.p.t === 'single' && x.p.rank === 12);
  console.log('  单Q 候选:', qCand ? `s=${qCand.s} keep=${qCand.keep} after=${qCand.after} facts=${JSON.stringify((qCand.facts||[]).map(f=>f.k))}` : '(不在 scored 里)');
  if (qCand && qCand.keep && c && c.t === 'single' && c.rank === 12) {
    assert(true, '推荐了最省的跟法单Q');
  } else if (!c) {
    assert(/最省的跟法是(单|张)?Q/.test(story),
      '建议不要时必须把"单Q"这条最省跟法讲出来（为什么不出）');
  } else {
    assert(!qCand || !qCand.keep || /最省的跟法是(单|张)?Q/.test(story),
      `推荐了${comboText(c, g.level)}时，单Q若更省也该被点名或解释`);
  }
}

/* ── S4：自由领出 对A vs 对J——不许说"先稳住这一轮"（级牌对还在外面） ── */
{
  const HAND = [
    mk(14, 0), mk(14, 1),                                   // 对A
    mk(11, 0), mk(11, 1),                                   // 对J
    mk(13, 0), mk(13, 1),                                   // 对K
    mk(15, 5),                                              // 大王
    mk(8, 2), mk(8, 3),                                     // 级牌对（打8）
    mk(5, 0), mk(3, 0),                                     // 散5 散3
  ];
  const g = newGame(6);                                     // 本局打8
  const pool = fillPool(HAND);
  g.hands = [HAND, pool.splice(0, 27), pool.splice(0, 27), pool.splice(0, 27)];
  if (g.mem?.countOf) g.mem.countOf = () => 27;
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  const r = dump(g, 'S4 自由领出：对A vs 对J 平手叙事——不许宣称"稳住这一轮"');
  const story = (r.story || []).join('');
  const altLines = (r.story || []).filter(l => l.includes('另一个选择') && l.includes('手数一样'));
  console.log('  备选叙事:', altLines[0] || '(无)');
  assert(!altLines.some(l => l.includes('先稳住这一轮')),
    '级牌对还能压对A时，不许说"先稳住这一轮"');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
