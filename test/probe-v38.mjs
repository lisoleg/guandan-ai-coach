/* probe-v38.mjs —— fix38 复现（2026-11-23，打2，级牌=2，癞子=红桃2）
 * 用户截图：跟单4（左手AI领出），教练推荐走A而不是散7，altLine 还说
 * "我没有选7：它出完你还要多花一手（11 手 vs 现在 9 手）"——用户手算
 * 都是从 11 手到 10 手。
 * 根因：大手（27张）minHands 走 estimateHands 贪心粗排，贪心把散7排进
 * 顺子 → 出散7"手数+1"假象；出散A被算 -1 →"出A gain=1"顶翻最小够压。
 * fix38：大手改"理牌分解+残余精算"口径——出散张必 -1，出7 与出A 同账，
 * 排序交回"最小够压"罚分 → 出7 胜出。
 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText } from '../guandan-core.js';
import { __dbg } from '../coach/brain.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const JOKER = { small: [72, 180], big: [87, 195] };
const SJ = (d = 0) => JOKER.small[d];
const BJ = (d = 0) => JOKER.big[d];

function newGame() {
  const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });
  g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
  g.phase = PHASE.PLAY;
  return g;
}

/* ── 用户图1：跟单4（左手AI领出），手 27 张 ──
 * ♥6-10 同花顺 + 黑桃 10JQKA 同花顺 + JQK 连对 + 10/8/6 对 + 散张
 * （A 只有一张散的——黑桃顺子里那张 A 之外没有第二张 A，用户场景出A是散A） */
{
  const myHand = [
    mk(6, 0), mk(7, 0), mk(8, 0), mk(9, 0), mk(10, 0),      // ♥6-10 同花顺
    mk(10, 1), mk(11, 1), mk(12, 1), mk(13, 1), mk(14, 1),  // 花色1 10-A 同花顺
    mk(11, 2), mk(11, 3), mk(12, 2), mk(12, 3), mk(13, 2), mk(13, 3), // J×2 Q×2 K×2 连对
    mk(10, 2), mk(10, 3),                                    // 10×2
    mk(8, 2), mk(8, 3),                                      // 8×2
    mk(6, 2), mk(6, 3),                                      // 6×2
    mk(15, 0),                                               // 级牌 2（散）
    mk(14, 0),                                               // A（散——候选"出A"就是它）
    mk(7, 2),                                                // 散 7（用户要出的）
    mk(4, 1), mk(3, 1),                                      // 4 3 散
    mk(15, 1),                                               // 级牌 2×2 → 对级牌
    SJ(0), BJ(0),
  ];
  console.log('手牌数:', myHand.length);
  const g = newGame();
  const single4 = [mk(4, 2)];
  const pool = [];
  for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
    const c = mk(r, s, d);
    if (!myHand.includes(c) && !single4.includes(c) && !pool.includes(c)) pool.push(c);
  }
  g.hands = [myHand, pool.splice(0, 27), pool.splice(0, 26), pool.splice(0, 26)];
  g.turn = 0;
  g._apply(1, { t: 'single', rank: 4, cards: single4 });
  g._pass(2); g._pass(3);
  const r = g.teach();
  console.log('headline:', r.headline);
  console.log('combo:', r.combo ? comboText(r.combo, g.level) : '【不要】');
  (r.reasons || []).forEach(l => console.log('  reason:', l));
  if (r.altText) console.log('  alt:', r.altText);
  const d = __dbg.last;
  if (d?.scored) {
    for (const s of d.scored.slice(0, 8)) {
      const t = s.p ? comboText(s.p, g.level) : '(pass)';
      console.log(`  ${t} s=${s.s} gain=${s.gain} after=${s.after} brk=${s.brk ?? '-'} facts=[${(s.facts || []).map(f => f.k + (f.n !== undefined ? ':' + f.n : '')).join(',')}]`);
    }
  }
  const ok = r.combo && r.combo.t === 'single' && r.combo.rank === 7;
  console.log(ok ? 'PASS 推荐出散7（最小够压）' : `FAIL 推荐了 ${r.combo ? comboText(r.combo, g.level) : '不要'}（应出散7）`);
}
