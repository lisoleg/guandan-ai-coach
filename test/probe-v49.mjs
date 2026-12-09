/* fix49 探针（2026-11-26 用户截图批）
 *
 * S1 (fix49-A) 复刻截图1：左手AI领对J，我手上 ♠10-A 天然同花顺 + 单K——
 *    跟牌唯一普通跟法是"对K"，要拆同花顺、手数 11→16、外面一堆 A/2 能压。
 *    不该推荐这种"自认亏手"，该敢于不要（放过去只丢一次小牌权）。
 * S2 (fix49-C) 跟单A推大王：低顺同花顺不该被点名"我没有动"（噪音叙事）。
 * S3 (fix49-D) 复刻截图2：开局自由领出，手上有大王、有不出结构的中单张——
 *    该优先"单X有打有收（被压大王收回）"。
 * S4 (fix49-E) 12张 778899+AAA+KK+大王 无炸——牌力不该 100 分。
 * S5 (fix49-G) 复刻截图5：左手AI领对9，对J 是 AAA带JJ 的 kicker——
 *    跟对J是便宜夺权（AAA 可改带 77），不该建议不要。
 * S6 (fix49-H) 复刻截图6：残局 7 张 ♠10-A 同花顺 + 对J——
 *    不该"出对J拆同花顺"，整组同花顺先走（剩对J直接上岸）。
 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText, legalPlays } from '../guandan-core.js';
import { __dbg } from '../coach/brain.js';
import { handPower } from '../coach/tactics.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const SJ = 15, BJ = 15, SSJ = 4, SBJ = 5;   // 小王 mk(15,4) 大王 mk(15,5)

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
    const chosen = d.scored.find(x => x.keep);
    if (chosen) console.log('  chosen facts:', JSON.stringify(chosen.facts.map(f => f.k)),
      '| why:', chosen.why.join(' | ').slice(0, 160));
  }
  return r;
}

let pass = 0, fail = 0;
const assert = (cond, msg) => {
  if (cond) { pass++; console.log(`  ✓ ${msg}`); }
  else { fail++; console.log(`  ✗ ${msg}`); }
};

/* ── S1：跟对J 只有"拆同花顺的对K"，自认亏手——敢不要 ── */
{
  const HAND = [
    mk(10, 1), mk(11, 1), mk(12, 1), mk(13, 1), mk(14, 1),   // ♥10-A 天然同花顺
    mk(13, 0),                                              // ♠K（对K必须拆同花顺）
    mk(15, 0),                                              // ♠2（级牌，打2）
    mk(15, 5),                                              // 大王
    mk(3, 0), mk(3, 1), mk(4, 0), mk(4, 1), mk(5, 0), mk(5, 1),  // 三连对 334455
    mk(6, 0), mk(6, 1), mk(6, 2),                           // 666
    mk(7, 0), mk(7, 1), mk(7, 2),                           // 777
    mk(9, 0), mk(9, 1),                                     // 对9
    mk(8, 0), mk(8, 1),                                     // 对8
    mk(10, 2), mk(10, 3),                                   // 对10
    mk(12, 2),                                              // 单Q
    mk(11, 3),                                              // 单J♣
    mk(4, 2),                                               // 单4♣
  ];
  const lead = [mk(11, 2, 1), mk(11, 3, 1)];                // 左手AI 对J
  const g = newGame(0);                                     // 本局打2
  const pool = fillPool([...HAND, ...lead]);
  g.hands = [HAND,
    [lead[0], lead[1], ...pool.splice(0, 25)],
    pool.splice(0, 27), pool.splice(0, 27)];
  if (g.mem?.countOf) g.mem.countOf = () => 27;
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(3, { t: 'pair', rank: 11, cards: lead });
  g._pass(0); g.turn = 0;
  const r = dump(g, 'S1 跟对J：唯一普通跟法对K拆同花顺+手数暴涨——该敢不要');
  const c = r.combo;
  const bad = c && c.t === 'pair' && c.rank === 13;
  assert(!bad, `不该推荐拆同花顺的对K（实际：${c ? comboText(c, g.level) : '不要'}）`);
  const d = __dbg.last;
  const kk = d?.scored?.find(x => x.p.t === 'pair' && x.p.rank === 13 && x.keep);
  if (kk) console.log('  对K(keep): s=', kk.s, 'before=', 11, 'after=', kk.after,
    'facts=', JSON.stringify((kk.facts || []).map(f => f.k)));
  if (!c) {
    const story = (r.story || []).join('');
    assert(story.includes('不要'), '建议应为"不要"');
  }
}

/* ── S2：跟单A 推大王——低顺同花顺不该被点名"我没有动" ── */
{
  const HAND = [
    mk(4, 3), mk(5, 3), mk(6, 3), mk(7, 3), mk(8, 3),        // ♣4-8 低顺同花顺
    mk(15, 5),                                              // 大王
    mk(3, 0), mk(3, 1), mk(3, 2), mk(3, 3),                  // 3333 炸
    mk(14, 0), mk(14, 1),                                   // 对A
    mk(7, 0), mk(7, 1), mk(9, 0), mk(9, 1),                 // 对7 对9
    mk(10, 0), mk(10, 1), mk(12, 0), mk(12, 1),             // 对10 对Q
    mk(5, 0), mk(6, 0),                                     // 散5 散6
  ];
  const lead = [mk(14, 2, 1)];                              // 左手AI 单A
  const g = newGame(0);
  const pool = fillPool([...HAND, ...lead]);
  g.hands = [HAND,
    [lead[0], ...pool.splice(0, 26)],
    pool.splice(0, 27), pool.splice(0, 27)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? HAND.length : 27);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(3, { t: 'single', rank: 14, cards: lead });
  g._pass(0); g.turn = 0;
  const r = dump(g, 'S2 跟单A推大王：低顺同花顺不该被点名"我没有动"');
  const story = (r.story || []).join('\n');
  const c = r.combo;
  assert(c && c.t === 'single' && c.rank === 18,
    `该推大王压单A（实际：${c ? comboText(c, g.level) : '不要'}）`);
  /* fix49-C：只禁"同花顺被点名"——炸弹的"没有动"叙事（fix45-D）保留，
   * 但它只能用炸弹自己的账，不许把选中牌的手数账张冠李戴进来。 */
  const thNoise = (r.story || []).filter(l => l.includes('我没有动') && l.includes('同花顺'));
  const bombNoise = (r.story || []).filter(l => l.includes('我没有动') && l.includes('出完这手'));
  assert(!thNoise.length, `低顺同花顺不该出现在"我没有动"叙事里${thNoise.length ? '：' + thNoise[0].slice(0, 80) : ''}`);
  assert(!bombNoise.length, `"我没有动"叙事不该借选中牌的手数账${bombNoise.length ? '：' + bombNoise[0].slice(0, 80) : ''}`);
}

/* ── S3：开局自由领出——单8有打有收（大王兜底）该优先 ── */
{
  const HAND = [
    mk(3, 0), mk(3, 1), mk(4, 0), mk(4, 1), mk(5, 0), mk(5, 1),  // 三连对 334455
    mk(6, 0), mk(6, 1), mk(6, 2),                              // 666
    mk(9, 0), mk(9, 1), mk(9, 2),                              // 999
    mk(14, 0), mk(14, 1), mk(13, 0), mk(13, 1),                // 对A 对K
    mk(11, 0), mk(11, 1),                                      // 对J
    mk(8, 0),                                                  // 单8（不出结构）
    mk(10, 2), mk(10, 3),                                      // 对10
    mk(12, 2),                                                 // 单Q
    mk(15, 5), mk(15, 4),                                      // 大王 小王
  ];
  const g = newGame(0);                                     // 打2
  const pool = fillPool(HAND);
  g.hands = [HAND, pool.splice(0, 27), pool.splice(0, 27), pool.splice(0, 27)];
  if (g.mem?.countOf) g.mem.countOf = () => 27;
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  const r = dump(g, 'S3 开局领出：单8有打有收（大王兜底）该优先于整组');
  const c = r.combo;
  assert(c && c.t === 'single' && c.rank <= 10,
    `开局该领单张探路（有大王兜底，实际：${c ? comboText(c, g.level) : '不要'}）`);
  const story = (r.story || []).join('');
  assert(story.includes('收') || story.includes('大王'),
    '解释要交代"被压了大王收回"的有打有收账');
}

/* ── S4：12张 778899+AAA+KK+大王 无炸——牌力不该 100 ── */
{
  const HAND = [
    mk(7, 0), mk(7, 1), mk(8, 0), mk(8, 1), mk(9, 0), mk(9, 1),  // 三连对 778899
    mk(14, 0), mk(14, 1), mk(14, 2),                            // AAA
    mk(13, 0), mk(13, 1),                                       // KK
    mk(15, 5),                                                  // 大王
  ];
  const p = handPower(HAND, 2);
  console.log(`\n=== S4 牌力 12 张（无炸）===\n  score=${p.score} role=${p.role} bombs=${p.bombs} hands=${p.hands}`);
  assert(p.score < 95, `无炸 12 张牌力不该逼近满分（实际 ${p.score} 分）`);
}

/* ── S5：跟对9——对J 是便宜跟法（AAA 可改带 77），不该劝不要 ── */
{
  const HAND = [
    mk(10, 0), mk(11, 1), mk(12, 0), mk(13, 0),               // ♠10 J♥ Q♠ K♠
    mk(3, 2),                                                 // 级牌3（打3，癞子）
    mk(14, 0), mk(14, 1), mk(14, 2),                          // AAA
    mk(11, 0), mk(11, 2),                                     // 对J
    mk(7, 0), mk(7, 1), mk(7, 2),                             // 777
    mk(9, 2),                                                 // 单9
  ];
  const lead = [mk(9, 0, 1), mk(9, 1, 1)];                   // 左手AI 对9
  const g = newGame(1);                                      // 本局打3
  const pool = fillPool([...HAND, ...lead]);
  g.hands = [HAND,
    [lead[0], lead[1], ...pool.splice(0, 12)],
    pool.splice(0, 14), pool.splice(0, 14)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? HAND.length : 14);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(3, { t: 'pair', rank: 9, cards: lead });
  g._pass(0); g.turn = 0;
  const r = dump(g, 'S5 跟对9：对J 是便宜跟法，不该劝不要');
  const c = r.combo;
  const d = __dbg.last;
  const jj = d?.scored?.find(x => x.p.t === 'pair' && x.p.rank === 11);
  if (jj) console.log('  对J: s=', jj.s, 'after=', jj.after, 'brk=', jj.brk,
    'facts=', JSON.stringify((jj.facts || []).map(f => f.k)));
  assert(!!c, `不该建议不要（实际：${c ? comboText(c, g.level) : '不要'}）`);
  if (c) assert(c.t === 'pair' && c.rank === 11, `该跟对J（实际：${comboText(c, g.level)}）`);
}

/* ── S6：残局 7 张 ♠10-A + 对J——先走可被压的对J，同花顺殿后锁头游 ──
 * fix78 用户明确口径（图3）："就该走三带二，然后剩同花顺随时头游"。
 * 旧断言要求先走同花顺、剩对J上岸，但那样最后一手对J会被对Q/K/A/级牌压住；
 * 先出对J、被压也能用压不住的同花顺抢回牌权直接走完。 */
{
  const HAND = [
    mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0), mk(14, 0),   // ♠10-A 同花顺
    mk(11, 1), mk(11, 2),                                     // 对J
  ];
  const g = newGame(1);
  const pool = fillPool(HAND);
  g.hands = [HAND, pool.splice(0, 20), pool.splice(0, 20), pool.splice(0, 20)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? HAND.length : 20);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  const legal = legalPlays(HAND, null, g.level);
  console.log('  合法领出型：', legal.map(c => comboText(c, g.level)).join(' | '));
  const r = dump(g, 'S6 残局7张领出：先走对J，压不住的同花顺留最后收官');
  const c = r.combo;
  assert(c && c.t === 'pair' && c.rank === 11,
    `该先走对J、同花顺殿后（实际：${c ? comboText(c, g.level) : '不要'}）`);
}

/* ── S7：5张 9999炸+级牌K——跟单5 该出K（炸弹收尾），不该劝不要 ──
 * 复刻 2026-11-27 用户截图：我 5 张，左手AI 9 张领单5，对家 13、右手 20。
 * 提示当时说"这手先不要——能压它的只有王/级牌，可外面就剩 1 张大王没露面"。
 * 用户："这里毫不犹豫该出K啊，炸弹收尾"——出K后剩整炸一手，被压也收得回。 */
{
  const HAND = [
    mk(9, 0), mk(9, 1), mk(9, 2), mk(9, 3),   // 9999 炸
    mk(13, 0),                                // ♠K（级牌，打K）
  ];
  const lead = [mk(5, 0, 1)];                 // 左手AI 单5
  const g = newGame(11);                      // 本局打K（levelIdx 11 → level 13）
  const pool = fillPool([...HAND, ...lead]);
  g.hands = [HAND,
    [lead[0], ...pool.splice(0, 8)],          // 左手 9 张
    pool.splice(0, 13),                       // 对家 13 张
    pool.splice(0, 20)];                      // 右手 20 张
  if (g.mem?.countOf) g.mem.countOf = (s) => [5, 9, 13, 20][s];
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(3, { t: 'single', rank: 5, cards: lead });
  g._pass(0); g.turn = 0;
  const r = dump(g, 'S7 跟单5：出K开路、炸弹收尾——不许劝"不要"');
  const c = r.combo;
  assert(!!c, `不该劝"不要"（实际：${c ? comboText(c, g.level) : '不要'}）`);
  if (c) {
    const isK = c.t === 'single' && c.cards.includes(HAND[4]);
    assert(isK, `该出级牌K开路、炸弹收尾（实际：${comboText(c, g.level)}）`);
  }
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
