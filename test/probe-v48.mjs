/* fix48 探针（2026-11-26 用户截图批）
 *
 * S1 复刻截图：左手AI 开局领单张小王，我 20 张（♠9-K 同花顺 + 2222 + AAAA
 *    两个炸弹 + 双王外的散牌，无大王）——不该推荐"同花顺接小王抢牌权"
 *    （用户："刚开局就用最大的同花顺拿一手牌权，而还有两个炸弹可以出，似乎
 *    没必要"）。该推炸弹（他打大牌我管牌）或"不要"；解释里必须交代
 *    "同花顺为什么按着不动"+ 各家剩牌（对手最少几张、对家几张）——
 *    精细算牌过程要看得见。
 * S2 紧急豁免：同样一手，但右手AI 只剩 3 张——省弹药规则必须让位，
 *    该压就压（炸弹/同花顺都行），不能建议不要。
 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText, legalPlays } from '../guandan-core.js';
import { __dbg } from '../coach/brain.js';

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

/* 截图同款手牌：♠9-10-J-Q-K 同花顺 + 2222 + AAAA 两个炸弹 + 小王 + 散牌 */
const HAND_S1 = [
  mk(9, 0), mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0),    // ♠9-K 同花顺
  mk(15, 0), mk(15, 1), mk(15, 2), mk(15, 3),              // 2222 炸
  mk(14, 0), mk(14, 1), mk(14, 2), mk(14, 3),              // AAAA 炸
  mk(17, 4),                                              // 小王
  mk(8, 1), mk(8, 2),                                     // 对8
  mk(5, 1), mk(5, 2),                                     // 对5
  mk(6, 1), mk(7, 2), mk(10, 2), mk(12, 2), mk(9, 3),     // 散 6♥ 7♣ 10♣ Q♣ 9♦
];

/* ── S1：左手AI 开局领单张小王（截图场景）── */
{
  const lead = [mk(17, 4, 1)];                              // 左手AI 的小王（第二副）
  const g = newGame();
  const pool = fillPool([...HAND_S1, ...lead]);
  const n1 = 26, n2 = 26, n3 = 26;
  g.hands = [HAND_S1,
    [lead[0], ...pool.splice(0, n1 - 1)],
    pool.splice(0, n2), pool.splice(0, n3)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? HAND_S1.length : n1);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(3, { t: 'single', rank: 17, cards: lead });
  g._pass(0 === g.turn ? 0 : 0); // 占位，turn 归 0
  g.turn = 0;
  const r = dump(g, 'S1 左手AI开局领小王（不该烧同花顺；解释要交代各家剩牌）');
  const story = (r.story || []).join('\n');
  const c = r.combo;
  const isTH = c && c.t === 'tonghua';
  assert(!isTH, `刚开局不该拿同花顺接单张小王（实际：${c ? comboText(c, g.level) : '不要'}）`);
  assert(c || story.includes('不要'), `应推炸弹或"不要"（实际：${c ? comboText(c, g.level) : '不要'}）`);
  assert(story.includes('同花顺'), `解释必须交代同花顺为什么没动（story 是否含"同花顺"）`);
  assert(story.includes('对手最少') || story.includes('剩'), '解释要算到对手剩牌');
  assert(story.includes('对家'), '解释要算到对家的牌（配合视角）');
  const d = __dbg.last;
  const thCand = d?.scored?.find(x => x.p.t === 'tonghua');
  assert(thCand && thCand.keep === false, '同花顺候选应被"开局省弹药"规则挡住(keep=false)');
  if (c && c.t === 'bomb') {
    assert(story.includes('风险账') || story.includes('管牌') || story.includes('牌权'),
      '炸弹出法的解释要带风险账/管牌理由');
  }
}

/* ── S2：右手AI 只剩 3 张——紧急局面省弹药规则必须让位 ── */
{
  const lead = [mk(17, 4, 1)];
  const g = newGame();
  const pool = fillPool([...HAND_S1, ...lead]);
  g.hands = [HAND_S1,
    [lead[0], ...pool.splice(0, 2)],          // seat1 剩 3 张（含领出的小王）
    pool.splice(0, 26), pool.splice(0, 26)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? HAND_S1.length : s === 1 ? 3 : 26);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(1, { t: 'single', rank: 17, cards: lead });
  g._pass(2); g._pass(3);
  g.turn = 0;
  const r = dump(g, 'S2 对手只剩3张领小王（紧急：该炸/该压就压，规则让位）');
  const c = r.combo;
  assert(!!c, `紧急局面必须给出一手压牌（实际：${c ? comboText(c, g.level) : '不要'}）`);
  assert(c && (c.t === 'bomb' || c.t === 'tonghua'), '压单张小王只能是炸弹或同花顺');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
