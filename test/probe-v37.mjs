/* probe-v37.mjs —— fix37 两场景复现（2026-11-23，打2，级牌=2，癞子=红桃2）
 * S1（用户图2/3）：跟单3，教练推出10而不是8——理由是 8 在 778899 三连对/888+癞子
 *    "准炸"里。用户：最佳组牌就是 778899 用两个 8、剩一个单牌 8 打出去，
 *    出 8 手数不亏——要看最佳组牌方式，别把"存在其他组牌方式"当淘汰理由。
 * S2（用户图1）：跟对Q，教练推出对K（外面还有 6 张能压，出了守不住）。
 *    用户：出对A（守得住）或者不要都行，别出对K。
 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText } from '../guandan-core.js';
import { __dbg } from '../coach/brain.js';
import { minHands } from '../guandan-teach.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const W = (d = 0) => mk(15, 2, d);            // 红桃2 = 癞子（打2）
const JOKER = { small: [72, 180], big: [87, 195] };   // 小王/大王实际 id
const SJ = (d = 0) => JOKER.small[d];
const BJ = (d = 0) => JOKER.big[d];

function newGame() {
  const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });
  g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
  g.phase = PHASE.PLAY;
  return g;
}

function fillPool(myHand, extra = []) {
  const pool = [];
  for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
    const c = mk(r, s, d);
    if (!myHand.includes(c) && !extra.includes(c) && !pool.includes(c)) pool.push(c);
  }
  return pool;
}

function dump(g, label, expect) {
  console.log(`\n========== ${label} ==========`);
  const r = g.teach();
  console.log('headline:', r.headline);
  console.log('combo:', r.combo ? comboText(r.combo, g.level) : '【不要】');
  (r.reasons || []).forEach(l => console.log('  reason:', l));
  const d = __dbg.last;
  if (d?.scored) {
    for (const s of d.scored.slice(0, 12)) {
      const t = s.p ? comboText(s.p, g.level) : '(pass)';
      console.log(`  ${t} s=${s.s} gain=${s.gain} keep=${s.keep} brk=${s.brk ?? '-'} facts=[${(s.facts || []).map(f => f.k + (f.n !== undefined ? ':' + f.n : '')).join(',')}]`);
    }
  }
  if (expect) console.log('>> 期望：', expect);
  return r;
}

/* ── S1：跟单5（左手AI领出），手上 778899 料+第三个8+癞子同花顺料；
 *    能压单5 的最小单张就是 8（第三个8是散张，最佳组牌 778899 用两个8） ── */
{
  const myHand = [
    mk(7, 0), mk(7, 1),                                  // 7×2
    mk(8, 0), mk(8, 1), mk(8, 2),                        // 8×3（两个进三连对，一个散）
    mk(9, 0), mk(9, 1),                                  // 9×2 → 778899 三连对料
    mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0),          // ♠10 J Q K（同花顺料，缺A）
    W(),                                                 // 癞子（最佳去处：顶A配同花顺）
    mk(14, 0), mk(14, 3),                                // A×2（散）
    mk(12, 2), mk(15, 0),                                // Q 2
    mk(13, 2), mk(11, 2), mk(15, 3),                     // K J 2（≥7 的散张，不干扰"8 是最小够压"）
    SJ(), BJ(),
  ];
  const g = newGame();
  const single5 = [mk(5, 0)];
  const pool = fillPool(myHand, single5);
  g.hands = [myHand, pool.splice(0, 27), pool.splice(0, 26), pool.splice(0, 26)];
  g.turn = 0;
  g._apply(1, { t: 'single', rank: 5, cards: single5 });
  g._pass(2); g._pass(3);
  const r = dump(g, 'S1 跟单5（应出散8不该出10）');
  const ok = r.combo && r.combo.t === 'single' && r.combo.rank === 8;
  console.log(ok ? 'PASS 推荐出单8' : 'FAIL 未推荐单8');
}

/* ── S2：跟对Q（左手AI领出），对K守不住该出对A或不要 ── */
{
  const myHand = [
    mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0), mk(14, 0),   // ♠10JQKA 天然同花顺
    mk(13, 1), mk(13, 2),                                    // K♣ K♥ 散对K
    mk(14, 1), mk(14, 2),                                    // A♦ A♣ 散对A（共3个A）
    mk(5, 0), mk(5, 3), mk(6, 1), mk(6, 3),                  // 55 66
    mk(3, 1), mk(3, 2), mk(4, 1), mk(4, 3),                  // 33 44
    mk(7, 2), mk(8, 3), mk(9, 1), W(),                       // 散张 + 癞子
    mk(12, 2), SJ(),
  ];
  const g = newGame();
  const pairQ = [mk(12, 0), mk(12, 1)];
  const pool = fillPool(myHand, pairQ);
  g.hands = [myHand, pool.splice(0, 27), pool.splice(0, 26), pool.splice(0, 26)];
  g.turn = 0;
  g._apply(1, { t: 'pair', rank: 12, cards: pairQ });
  g._pass(2); g._pass(3);
  /* 小王×2、大王×2 都已出（记牌器"王 0/4"）——对A 外面只剩级牌对能压 */
  for (const c of [SJ(0), SJ(1), BJ(0), BJ(1)]) g.seen[c] = (g.seen[c] || 0) + 1;
  g.seen[mk(3, 0)] = (g.seen[mk(3, 0)] || 0) + 1;
  g.seen[pairQ[0]] = (g.seen[pairQ[0]] || 0) + 1;
  g.seen[pairQ[1]] = (g.seen[pairQ[1]] || 0) + 1;
  const r = dump(g, 'S2 跟对Q（应对A或不要，不出对K）');
  const txt = r.combo ? comboText(r.combo, g.level) : '不要';
  const ok = !r.combo || (r.combo.t === 'pair' && r.combo.rank === 14);
  console.log(ok ? `PASS 推荐 ${txt}` : `FAIL 推荐了 ${txt}（应出对A或不要）`);
}
