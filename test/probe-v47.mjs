/* fix47 探针（2026-11-25/26 用户截图批）
 *
 * S0 规则：三个7带对4 不能压 三个7带对4（同点三带二互压非法）——
 *    引擎 legalPlays/canBeat 必须挡住（用户截图① observed AI 疑似同点互压）。
 * S1 跟三带二 三个7带对4：手 27 张（10炸 + 连对4-6 + 三连对JJQQKK + 888 + 33
 *    + 散AKQ973）——不该推"三个Q带对J（拆三连对、外面还有三个A/级牌反压）"，
 *    该推不拆结构的 三个8带对3，或按"三头不占"建议不要
 *    （用户："提示不出三个8带对3不可理解……出了三个Q或三个K都抢不到牌权"）。
 * S2 跟对3：手 24 张（双顺6-10 + AAAA + KKKK + JJJ + 散765）——
 *    出对J（拆三个J）只说"清牌"不值，剩单J难走；备选对6要讲"拆顺子"
 *    （用户："拆jjj是为了清牌不值……不选对6是因为要拆顺子-这个没解释"）。
 * S3 牌力口径：S1 的手（有炸弹+三连对+连对+三带二坯子）不该只有 8 分——
 *    百分制要能读（用户："牌力计算是不是有问题啊-才8分不太可能吧"）。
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
    console.log('  scored top6:', d.scored.slice(0, 6).map(x =>
      `${comboText(x.p, g.level)}(s=${x.s}${x.keep === false ? ',keep=false' : ''})`).join(' '));
  }
  return r;
}

let pass = 0, fail = 0;
const assert = (cond, msg) => {
  if (cond) { pass++; console.log(`  ✓ ${msg}`); }
  else { fail++; console.log(`  ✗ ${msg}`); }
};

/* ── S0：规则——同点三带二不能互压 ── */
{
  const hand = [mk(7, 0), mk(7, 1), mk(7, 2), mk(4, 0), mk(4, 1),
    mk(8, 0), mk(8, 1), mk(8, 2), mk(3, 0), mk(3, 1)];
  const last = { t: 'trio2', trio: 7, pair: 4, cards: [mk(7, 3), mk(7, 0), mk(7, 1), mk(4, 2), mk(4, 3)] };
  const cs = legalPlays(hand, last, 15);
  const bad = cs.filter(c => c.t === 'trio2' && c.trio === 7);
  assert(bad.length === 0, `S0 同点三带二被过滤（剩 ${cs.length} 个候选，无 trio=7）`);
  const ok8 = cs.some(c => c.t === 'trio2' && c.trio === 8 && c.pair === 3);
  assert(ok8, 'S0 三个8带对3 是合法压牌');
}

/* ── S1：跟三带二 三个7带对4 ── */
const HAND_S1 = [
  mk(10, 0), mk(10, 1), mk(10, 2), mk(10, 3),               // 10×4 炸
  mk(4, 2), mk(4, 4 % 4), mk(5, 2), mk(5, 3), mk(6, 2), mk(6, 4 % 4), // 连对4-6
  mk(11, 0), mk(11, 1), mk(12, 1), mk(12, 2), mk(13, 0), mk(13, 1),   // 三连对JJQQKK
  mk(8, 2), mk(8, 4 % 4), mk(8, 0),                          // 三个8
  mk(3, 1), mk(3, 2),                                        // 对3
  mk(14, 0), mk(13, 3), mk(12, 3), mk(9, 3), mk(7, 0), mk(3, 0),      // 散 A♠ K♦ Q♦ 9♦ 7♠ 3♠
];
{
  const lead = [mk(7, 3), mk(7, 4 % 4), mk(7, 1), mk(4, 0), mk(4, 3)]; // 三个7带对4（第二副牌的7/4）
  const g = newGame();
  const pool = fillPool([...HAND_S1, ...lead]);
  g.hands = [HAND_S1, [lead[0], ...pool.splice(0, 22)], pool.splice(0, 27), pool.splice(0, 27)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? HAND_S1.length : s === 1 ? 23 : 27);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(1, { t: 'trio2', trio: 7, pair: 4, cards: lead });
  g._pass(2); g._pass(3);
  const r = dump(g, 'S1 跟三个7带对4（应推三个8带对3 或 不要，不该拆三连对出QQQ带JJ）');
  const story = (r.story || []).join('\n');
  const c = r.combo;
  const isQsplit = c && c.t === 'trio2' && (c.trio === 12 || c.trio === 13);
  const is8 = c && c.t === 'trio2' && c.trio === 8;
  const isPass = !c;
  assert(!isQsplit, `不该拆三连对出三个Q/K带对（实际：${c ? comboText(c, 15) : '不要'}）`);
  assert(is8 || isPass, `该推三个8带对3 或 建议${'不要'}（实际：${c ? comboText(c, 15) : '不要'}）`);
  if (isPass) assert(story.includes('三个8') || story.includes('记牌') || story.includes('反压'),
    '不要的解释要提外面还有更大的三头（三个A/级牌）');
}

/* ── S2：跟对3 ── */
const HAND_S2 = [
  mk(6, 0), mk(7, 0), mk(8, 0), mk(9, 0), mk(10, 2),         // 顺6-10 ①
  mk(14, 0), mk(14, 1), mk(14, 2), mk(14, 3),                // AAAA 炸
  mk(13, 0), mk(13, 1), mk(13, 2), mk(13, 3),                // KKKK 炸
  mk(6, 1), mk(7, 1), mk(8, 1), mk(9, 1), mk(10, 1),         // 顺6-10 ②
  mk(11, 0), mk(11, 1), mk(11, 2),                           // JJJ
  mk(7, 2), mk(6, 2), mk(5, 0),                              // 散 7 6 5
];
{
  const lead = [mk(3, 0), mk(3, 1)];                         // 对3
  const g = newGame();
  const pool = fillPool([...HAND_S2, ...lead]);
  g.hands = [HAND_S2, [lead[0], ...pool.splice(0, 16)], pool.splice(0, 27), pool.splice(0, 27)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? HAND_S2.length : s === 1 ? 17 : 27);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(1, { t: 'pair', rank: 3, cards: lead });
  g._pass(2); g._pass(3);
  const r = dump(g, 'S2 跟对3（不该拆JJJ清牌；备选要解释拆顺子）');
  const story = (r.story || []).join('\n');
  const c = r.combo;
  const isJpair = c && c.t === 'pair' && c.rank === 11;
  assert(!isJpair, `不该拆三个J跟对3（实际：${c ? comboText(c, 15) : '不要'}）`);
  /* 备选解释：④行提到对6 时要带"为什么不值得"的解释——拆结构账
   * （fix47-D）或被压账（fix50-C 的 cheapFollow，外面还有几门更大的对）
   * 都算数，不许只提名不给理由。 */
  if (story.includes('对6')) {
    /* fix64（2026-12-05）：hex64-B 幻账排除后，♥6♣6 是 arrange 现成对子、
     * 剩余 ♠6 锁在同花顺里，出对6 不碰任何资产——按 fix49-G"拆完手数不涨
     * 是便宜夺权"的既有语义，对6 已成为选中牌（s=103）。选中牌不需要
     * "为什么不值得"的备选账，但必须有手数/整组的正向账（算牌过程可见）。 */
    assert(/最省的跟法是对6[——][^。；]+/.test(story) || story.includes('顺子')
      || /对6[^\n]*整着走|整组|手数[^。]*压到/.test(story),
      '对6被选中或作为备选时都要给出手数/整组账');
  }
}

/* ── S3：牌力口径——S1 的手不该只有 8 分 ── */
{
  const hp = handPower(HAND_S1, 15);
  console.log(`  牌力=${hp.score} 分（手：10炸+连对4-6+三连对+888+33，只有 6 张散；hands=${hp.hands} bombs=${hp.bombs} singles=${hp.singles}）`);
  assert(hp.score >= 40, `S1 这种结构牌力不该低于 40 分（实测 ${hp.score}）`);
  assert(hp.score <= 85, `S1 散张 6 张也不该虚高到主攻线（实测 ${hp.score}）`);
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
