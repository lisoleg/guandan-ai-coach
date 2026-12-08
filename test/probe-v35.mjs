/* probe-v35.mjs —— fix27-6 回归锁定（任务 #83）
 * 用户反馈："我或者对家只剩一张单牌，而左手或右手AI居然先出还出小单张，这非常不合理"
 * 验证：敌方（seat 0/2 一方）剩 ≤2 张时，AI 自由领出必须顶最大（王/级牌/A），
 *       不能领小单张（TIER=0 且 mx<14 会被 -80 罚分 + "敌方只剩 X 张"理由）。 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText } from '../guandan-core.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const lv = 15;                       // 打2（levelIdx 0 → 级牌 rank 15）
let failed = 0;

function run(name, aiSeat, aiHand, enemyCount, expect) {
  const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });
  g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
  // 其余座位手牌随意（不会出牌），但总数要够 27 张
  const junk = [];
  for (let r = 3; r <= 14; r++) for (const s of [0, 1, 2, 3]) for (const d of [0, 1]) junk.push(mk(r, s, d));
  const pick = (n) => { const out = junk.splice(0, n); return out; };
  const enemyHand = pick(enemyCount);          // seat 0（敌方，剩 enemyCount 张）
  g.hands = [enemyHand, pick(27), pick(27), [...aiHand]];
  // 补齐 aiHand 到 27 张
  while (g.hands[aiSeat].length < 27) g.hands[aiSeat].push(...pick(1));
  g.phase = PHASE.PLAY; g.turn = aiSeat;
  g.last = null; g.lastPlayer = null; g.passCount = 0;

  const ai = g.ais[aiSeat];
  const ctx = {
    hand: g.hands[aiSeat], last: null, lastPlayer: null,
    nextSeat: g._nextAlive(aiSeat), nextCount: g.handCountOf(g._nextAlive(aiSeat)),
    counts: [0, 1, 2, 3].map(s => g.handCountOf(s)),
    totalLeft: g.hands.reduce((a, h) => a + h.length, 0),
    history: g.history, passes: g.passLog,
  };
  const play = ai.decide(ctx);
  const text = play ? comboText(play, lv) : '(pass)';
  const ord = play ? Math.max(...play.cards.map(c => {
    const s = c % 2 === c ? c : c; // placeholder
    return 0;
  })) : 0;
  // 简单判定：领出的是否是小单张（mx < 14 等价于 max ord < 14，2=ord2 级牌=16 王=17/18）
  const ordOfCard = (c) => {
    const s = Math.floor(c / 2) % 8, r = Math.floor(c / 16) % 16;
    return s === 5 ? 18 : s === 4 ? 17 : (r === lv ? 16 : (r === 15 ? 2 : r));
  };
  const mx = play ? Math.max(...play.cards.map(ordOfCard)) : 0;
  const smallSingle = play && play.t === 'single' && mx < 14 && play.cards.length === 1;
  const ok = expect === 'big' ? !smallSingle : true;
  if (!ok) failed++;
  console.log(`${ok ? '✓' : '✗'} ${name}（敌方${enemyCount}张）→ ${text}${smallSingle ? '  ← 仍在领小单张！' : ''}`);
}

/* 场景A：AI（seat 3）握小单 4/7/9 + 大王 + 级牌，敌方 seat 0 剩 1 张 → 应顶大王/级牌，不领小单 */
run('A 敌方剩1张', 3,
  [mk(4, 0), mk(7, 2), mk(9, 1), mk(15, 0), mk(15, 0, 1), mk(15, 3), mk(15, 1), mk(15, 1, 1), mk(99, 5), mk(99, 5, 1)],
  1, 'big');

/* 场景B：敌方剩 2 张 → 同样不领小单 */
run('B 敌方剩2张', 3,
  [mk(5, 0), mk(8, 2), mk(10, 1), mk(15, 0), mk(15, 0, 1), mk(15, 3), mk(15, 1), mk(15, 1, 1), mk(99, 5), mk(99, 5, 1)],
  2, 'big');

/* 场景C：敌方剩 5 张（正常局面）→ 先小后大照常，领小单是合理的 */
run('C 敌方剩5张（先小后大合法）', 3,
  [mk(4, 0), mk(7, 2), mk(9, 1), mk(15, 0), mk(15, 0, 1), mk(15, 3), mk(15, 1), mk(15, 1, 1), mk(99, 5), mk(99, 5, 1)],
  5, 'any');

console.log(failed === 0 ? '\n全部通过 ✓' : `\n${failed} 项失败 ✗`);
process.exit(failed === 0 ? 0 : 1);
