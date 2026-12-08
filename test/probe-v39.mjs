/* fix39 探针：跟钢板 777888，教练却推荐"拆双同花顺组钢板10-J"（2026-11-23）
 *
 * 用户截图：左手AI领钢板 7-8（19 张），我 26 张手握
 *   ♥6-♥10 同花顺、♠10-♠A 同花顺、10♦10♣、J♣、癞子 2♦、双王…
 * 教练推"出钢板 10-J（手数 11→8）"，理由里写"这张本来在同花顺里，抽出来用
 * 有点可惜——只是这一手没有更好的选择"。
 *
 * 用户判断：**不要就是更好的选择**——拆两副同花顺换一次牌权，怎么算都亏。
 *
 * 期望：
 *   S1 跟钢板 7-8 → 推荐"不要"（或不动同花顺的跟法），不得推拆同花顺的钢板
 *   S2 对照：对手只剩 2 张（必须管）→ 允许拆同花顺抢牌权
 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText } from '../guandan-core.js';
import { __dbg } from '../coach/brain.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const SJ = (d = 0) => [72, 180][d];           // 小王真 id
const BJ = (d = 0) => [87, 195][d];           // 大王真 id

function newGame() {
  const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });   // 打2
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
  console.log('text:', (r.text || '').slice(0, 160));
  const d = __dbg.last;
  if (d?.scored) {
    for (const s of d.scored.slice(0, 8)) {
      const t = s.p ? comboText(s.p, g.level) : '(pass)';
      console.log(`  ${t} s=${s.s} gain=${s.gain} keep=${s.keep} brk=${s.brk ?? '-'} split=${s.split ? (s.split.soft ? 'soft:' : 'hard:') + s.split.kind : '-'} facts=[${(s.facts || []).map(f => f.k).join(',')}]`);
    }
  }
  return r;
}

/* 手牌（26 张，按截图构造）：两副天然同花顺 + 能拼出钢板10-J 的 10/J + 癞子 + 双王 */
function hand() {
  return [
    mk(6, 2), mk(7, 2), mk(8, 2), mk(9, 2), mk(10, 2),            // ♥6-♥10 同花顺
    mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0), mk(14, 0),        // ♠10-♠A 同花顺
    mk(10, 3),                                                     // 10♦（散，第三个 10）
    mk(11, 1),                                                     // J♣（散）
    mk(11, 3), mk(12, 3),                                          // J♦ Q♦（散）
    mk(15, 3),                                                     // 癞子 2♦
    mk(15, 0),                                                     // 2♠
    mk(13, 2),                                                     // K♥
    mk(14, 3), mk(4, 3), mk(3, 3),                                 // A♦ 4♦ 3♦
    mk(8, 1), mk(6, 1), mk(6, 3),                                  // 8♣ 6♣ 6♦
    SJ(0), BJ(0),                                                  // 小王 大王
    mk(9, 1),                                                      // 9♣
  ];
}

/* ── S1：左手AI领钢板 7-8 ── */
{
  const myHand = hand();
  const g = newGame();
  const lead = [mk(7, 0), mk(7, 1), mk(7, 3), mk(8, 0), mk(8, 3), mk(8, 2)];
  const pool = fillPool([...myHand, ...lead]);
  g.hands = [myHand, pool.splice(0, 27), pool.splice(0, 26), pool.splice(0, 26)];
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(1, { t: 'gangban', high: 8, len: 2, cards: lead });
  g._pass(2); g._pass(3);
  console.log('现手数(前):', __dbg.last ? '-' : '-');
  const r = dump(g, 'S1 跟钢板7-8（期望：不要，不该拆双同花顺出钢板10-J）');
  const isSplitPlay = r.combo && r.combo.cards.some(c => myHand.includes(c))
    && (() => {
      const s = __dbg.last.scored.find(x => x.p === r.combo);
      return !!(s && s.split);
    })();
  const passOk = !r.combo || !isSplitPlay;
  console.log(passOk ? 'PASS 没推荐拆同花顺' : 'FAIL 仍推荐拆同花顺的牌');
}

/* ── S2：对照——对手只剩 2 张，必须管 ── */
{
  const myHand = hand();
  const g = newGame();
  const lead = [mk(7, 0), mk(7, 1), mk(7, 3), mk(8, 0), mk(8, 3), mk(8, 2)];
  const pool = fillPool([...myHand, ...lead]);
  g.hands = [myHand, pool.splice(0, 2), pool.splice(0, 26), pool.splice(0, 26)];   // 左手剩 2 张
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(1, { t: 'gangban', high: 8, len: 2, cards: lead });
  g._pass(2); g._pass(3);
  dump(g, 'S2 对照：左手只剩 2 张（必须管，允许拆）');
}

/* ── S3：跟对9，拆同花顺只抽 1 张（soft 分支）也该判"不要" ── */
{
  const myHand = [
    mk(6, 2), mk(7, 2), mk(8, 2), mk(9, 2), mk(10, 2),   // ♥6-10 同花顺
    mk(10, 3),                                             // 10♦（凑对10）
    mk(3, 0), mk(3, 1), mk(4, 0), mk(4, 1), mk(5, 0), mk(5, 1),
    mk(8, 0), mk(9, 0), mk(12, 3), mk(13, 3),
    SJ(0), BJ(0), mk(15, 3), mk(15, 0),
  ];
  const g = newGame();
  const lead = [mk(9, 3), mk(9, 1)];
  const pool = fillPool([...myHand, ...lead]);
  g.hands = [myHand, pool.splice(0, 27), pool.splice(0, 26), pool.splice(0, 26)];
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(1, { t: 'pair', rank: 9, cards: lead });
  g._pass(2); g._pass(3);
  const r = dump(g, 'S3 跟对9（拆♥同花顺出对10 应被判不值）');
  const s = __dbg.last.scored.find(x => x.p === r.combo);
  const softHit = __dbg.last.scored.some(x => x.split?.soft && x.split.kind === 'tonghua' && !x.keep);
  console.log(softHit ? 'PASS soft 拆同花顺候选已被判为不值' : 'FAIL soft 拆同花顺候选仍可用');
}
