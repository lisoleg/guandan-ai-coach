/* fix43 探针（2026-11-24，用户截图"我和AI建议一致还说我拆结构偏早偏软，胡说八道"）
 *
 * 复盘 _judgeStep 的三处自相矛盾：
 * S1 拆结构但手数下降（截图原案：领出单4，手数 11→9 变薄了）→ 应判"拆得值"，
 *    不再落"只是随手拆的话，它后面只能当散牌一张张走"。
 * S2 拆结构 + 手数不降 + 打的就是 AI 建议那几手 → grade ok，批评句删除，
 *    只留"正是 AI 当时的建议"结论（2026-11-15 只降级不删句，两句话并排矛盾）。
 * S3 同 S2 但没打 AI 建议 → 批评句保留（守门：不能一刀切删掉所有提醒）。
 * S4 拆结构 + 手数上涨 + 打的就是 AI 建议 → "拆亏了"不再出现。
 * S5 mistakes()：打了 AI 建议 → 不列问题标注；没打 → 照列。
 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, rankOf } from '../guandan-core.js';
import { minHands } from '../guandan-teach.js';

let pass = 0, fail = 0;
const ok = (name, c, extra = '') => {
  if (c) { console.log('PASS', name); pass++; }
  else { console.log('FAIL', name, extra); fail++; }
};

function newGame() {
  const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });   // 打2
  g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
  g.phase = PHASE.PLAY;
  return g;
}

/* ── S1：随机找一个真实存在的"拆了结构但 minHands 下降"牌例 ── */
const g1 = newGame();
let found = null;
let seed = 20261124;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const deck = [];
for (let r = 3; r <= 14; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) deck.push(mkCard(r, s, d));
for (let t = 0; t < 4000 && !found; t++) {
  const hand = [];
  const pool = [...deck];
  while (hand.length < 13 && pool.length) hand.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
  const before = minHands(hand, g1.level, { budget: 25 });
  for (const c of hand) {
    const after = hand.filter(x => x !== c);
    const aft = minHands(after, g1.level, { budget: 25 });
    if (before - aft >= 1 && g1._brokeOf(hand, [c])) { found = { hand, c, before, aft }; break; }
  }
}
ok('S0 找到"拆结构+手数下降"真实牌例', !!found, '（搜索 4000 次未命中）');
if (found) {
  console.log(`   牌例：拆 ${g1._brokeOf(found.hand, [found.c])}，手数 ${found.before}→${found.aft}`);
  const after = found.hand.filter(x => x !== found.c);
  const prev = { hands: [found.hand, new Array(20).fill(0), new Array(20).fill(0), new Array(20).fill(0)], rest: new Array(40).fill(1) };
  const st = { hands: [after, [], [], []], cards: [found.c], combo: { t: 'single', rank: rankOf(found.c), cards: [found.c] }, hintCards: [found.c] };
  const n = g1._judgeStep(prev, st, null);   // 领出
  console.log('   点评:', n.lines.map(l => `[${l.g}] ${l.t}`).join(' ｜ '));
  ok('S1 拆结构+手数下降 → 判"拆得值"，无批评句',
    n.grade === 'good' && n.lines.some(l => l.t.includes('拆得值')) && !n.lines.some(l => l.g === 'warn' || l.g === 'bad'),
    `grade=${n.grade}`);
}

/* ── S2：拆结构 + 手数不降 + 打的就是 AI 建议 → 删批评句 ──
 * fix57-N（2026-12-01）：旧构造 4455667788 出单4 在 fix57-A brokeWhat 新口径下
 * 剩牌能重排成 34567+56789 双顺（3→3 手），本就不算拆结构（broke=null，
 * 正是用户 img11"哪里有拆什么结构啊"的判法）——探针换真拆构造：
 * 手 = 3333 44 5：出单4 拆对4（炸弹兜底，手数 2→2 不降，broke=对子4）。 */
const g2 = newGame();
const hand2 = [mkCard(3,0,0), mkCard(3,1,0), mkCard(3,2,0), mkCard(3,3,0),
               mkCard(4,0,0), mkCard(4,1,0), mkCard(5,0,0)];
const c2 = mkCard(4, 0, 0);
const b2 = minHands(hand2, g2.level, { budget: 25 });
const a2 = minHands(hand2.filter(x => x !== c2), g2.level, { budget: 25 });
console.log(`   S2 手数 ${b2}→${a2}（broke=${g2._brokeOf(hand2, [c2])}）`);
{
  const prev = { hands: [hand2, new Array(20).fill(0), new Array(20).fill(0), new Array(20).fill(0)], rest: new Array(40).fill(1) };
  const st = { hands: [hand2.filter(x => x !== c2), [], [], []], cards: [c2], combo: { t: 'single', rank: 4, cards: [c2] }, hintCards: [c2] };
  const n = g2._judgeStep(prev, st, null);
  console.log('   点评:', n.lines.map(l => `[${l.g}] ${l.t}`).join(' ｜ '));
  ok('S2 打了AI建议 → grade ok、批评句删除、有"正是AI建议"结论',
    n.grade !== 'warn' && n.grade !== 'bad'
    && n.lines.some(l => l.t.includes('正是 AI 当时的建议'))
    && !n.lines.some(l => l.t.includes('随手拆')),
    `grade=${n.grade}`);
}

/* ── S3：同 S2 但没打 AI 建议 → 批评句保留（守门） ── */
{
  const prev = { hands: [hand2, new Array(20).fill(0), new Array(20).fill(0), new Array(20).fill(0)], rest: new Array(40).fill(1) };
  const st = { hands: [hand2.filter(x => x !== c2), [], [], []], cards: [c2], combo: { t: 'single', rank: 4, cards: [c2] } };
  const n = g2._judgeStep(prev, st, null);
  ok('S3 没打AI建议 → "随手拆"提醒仍在（不一刀切）',
    n.grade === 'warn' && n.lines.some(l => l.t.includes('随手拆')), `grade=${n.grade}`);
}

/* ── S4：拆结构 + 手数上涨 + 打的就是 AI 建议 → "拆亏了"不出现 ──
 * 手 = 334455：连对1手；出单4 → 33+55 两手，gain=-1，broke=对4。 */
const g4 = newGame();
const hand4 = [mkCard(3,0,0), mkCard(3,1,0), mkCard(4,0,0), mkCard(4,1,0), mkCard(5,0,0), mkCard(5,1,0)];
const c4 = mkCard(4, 0, 0);
{
  const b = minHands(hand4, g4.level, { budget: 25 });
  const a = minHands(hand4.filter(x => x !== c4), g4.level, { budget: 25 });
  console.log(`   S4 手数 ${b}→${a}（broke=${g4._brokeOf(hand4, [c4])}）`);
  const prev = { hands: [hand4, new Array(20).fill(0), new Array(20).fill(0), new Array(20).fill(0)], rest: new Array(40).fill(1) };
  const st = { hands: [hand4.filter(x => x !== c4), [], [], []], cards: [c4], combo: { t: 'single', rank: 4, cards: [c4] }, hintCards: [c4] };
  const n = g4._judgeStep(prev, st, null);
  console.log('   点评:', n.lines.map(l => `[${l.g}] ${l.t}`).join(' ｜ '));
  ok('S4 打了AI建议+手数上涨 → 不说"拆亏了"，判"不算失误"',
    n.grade !== 'bad' && !n.lines.some(l => l.t.includes('拆亏了'))
    && n.lines.some(l => l.t.includes('正是 AI 当时的建议')), `grade=${n.grade}`);
}

/* ── S5：mistakes() 问题标注——打了 AI 建议不列，没打照列 ── */
{
  const g5 = newGame();
  g5.replay = [
    { i: 0, kind: 'deal' },
    { i: 1, kind: 'play', seat: 0, cards: [c2], combo: { t: 'single', rank: 4 }, hintCards: [c2] },
    { i: 2, kind: 'play', seat: 0, cards: [c2], combo: { t: 'single', rank: 4 } },
  ];
  g5.matchLog = { all: () => ({ plays: [
    { seat: 0, cards: [c2], breaks: '对4' },
    { seat: 0, cards: [c2], breaks: '对4' },
  ] }) };
  const m = g5.mistakes();
  ok('S5 打了AI建议 → mistakes() 不列问题；没打 → 照列',
    m.length === 1 && m[0].step === 2, `m=${JSON.stringify(m)}`);
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
