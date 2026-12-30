/**
 * test-invariants.mjs —— fix73 结构不变量守卫（2026-12-08）
 *
 * 为什么要有它：逐张截图补规则永远补不完。真正能收敛的是"不变量"——
 * 不管局面怎么变，下面三条都不许被选中项违反：
 *   I1 开局/中盘不烧"手上最大那门炸/同花顺"（除非反制、对手≤6张、打完剩一手）
 *   I2 不为一手单张/对子/三张去拆真炸（≥4 张天然）或同花顺
 *   I3 残局（≤8 张）不空放炸/同花顺而让剩下 ≥2 手要靠牌权走
 *   I4 手数基础函数 estimateHands 不得比精确解更乐观（误差 ≤2 手）
 *   I5 被选中项不得让手数真实增量 ≥3 手（除非收官 / 对手≤2 张 / 反制）
 *      ——fix76：旧版把亏手封顶成 1 档，"多花 5 手"和"多花 1 手"同罚 12 分，
 *      于是提示能写出"多花 5 手…仍推荐它"（用户 img2）。
 * 断言不看具体某局，而是随机发牌 N 局后"没有任何被选中的方案带否决标记"。
 * 用法：node test/test-invariants.mjs [局数]
 */
import { makeDeck, mkCard, comboText, estimateHands } from '../guandan-core.js';
import { minHands } from '../guandan-teach.js';
import { advise, __dbg } from '../coach/brain.js';

const N = +(process.argv[2] || 200);
const VETO = new Set(['bigBombEarly', 'assetTear', 'emptyBombEnd']);
const LEVELS = [15, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
const rnd = (n) => Math.floor(Math.random() * n);
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };

let checks = 0, viol = [];
for (let g = 0; g < N; g++) {
  const lv = LEVELS[rnd(LEVELS.length)];
  const deck = shuffle(makeDeck());
  const myHand = deck.slice(0, 13 + rnd(15));            // 13~27 张
  const counts = [myHand.length, 27 - rnd(20), 27 - rnd(20), 27 - rnd(20)];
  const free = Math.random() < 0.5;
  let last = null;
  if (!free) {
    /* 随机造一个桌上牌型（合法跟牌由 legalPlays 兜底，这里只要能算出方向） */
    const shapes = [
      { t: 'single', rank: 3 + rnd(12) },
      { t: 'pair', rank: 3 + rnd(12) },
      { t: 'triple', rank: 3 + rnd(10) },
      { t: 'trio2', trio: 3 + rnd(9), pair: 3 + rnd(9) },
      { t: 'shunzi', len: 5, rank: 3 + rnd(8) },
    ];
    const sh = shapes[rnd(shapes.length)];
    last = { ...sh, cards: myHand.slice(0, sh.t === 'pair' ? 2 : sh.t === 'triple' ? 3 : 1) };
    last.cards = last.cards.map(c => c);   // 仅用于"桌上已有这手"的方向判断
  }
  const ctx = {
    myHand, mySeat: 0, partnerSeat: 2, level: lv, counts, totalLeft: 108,
    last, lastPlayer: last ? 1 : null, seen: [], passes: [],
    log: { partnerPlays: () => [] },
    mem: { countOf: (s) => (s === undefined ? counts[2] : counts[s] || 0), level: lv },
    endgame: null,
  };
  let r;
  try { r = advise(ctx); } catch { continue; }          // 造牌不合法就跳过这局
  const best = __dbg.last?.usable?.[0];
  if (!best) continue;
  checks++;
  const keys = (best.facts || []).map(f => f.k);
  const bad = keys.filter(k => VETO.has(k));
  if (bad.length) {
    viol.push(`第 ${g} 局：${best.p ? comboText(best.p, lv) : '?'} 带否决标记 ${bad.join(',')}（手牌 ${myHand.length} 张，after=${best.after}）`);
  }
  /* I5：手数真实增量 ≥3 手的方案不许被选中（收官/对手≤2张/反制/整组三带二有回本对除外） */
  if (Number.isFinite(best.handsDelta) && best.handsDelta >= 3) {
    const oppMin5 = Math.min(...[1, 3].map(s => counts[s]));
    const pbTrio2 = best.p && best.p.t === 'trio2' && best.payback !== null;
    const okJump = best.after <= 1 || oppMin5 <= 2 || pbTrio2
      || (best.facts || []).some(f => f.k === 'bombCounter');
    if (!okJump) {
      viol.push(`第 ${g} 局：手数 +${best.handsDelta} 手仍被选中 ${best.p ? comboText(best.p, lv) : '?'}（${__dbg.last.before}→${best.after}，oppMin=${oppMin5}）`);
    }
  }
  /* 交叉校验：选中项若是炸/同花顺，必须满足"收官 / 危险线 / 反制"之一 */
  if (best.p && (best.p.t === 'bomb' || best.p.t === 'tonghua')) {
    const oppMin = Math.min(...[1, 3].map(s => counts[s]));
    /* fix133：同步 fix130 的"多炸开路"豁免（3 门炸在手、中盘领出、手数不涨），
     * 与 coach/brain.js 的 bombInitiative 同口径；禁掉逢人配单出后这条路线更容易
     * 浮到 usable[0]，旧 I3 校验不认它就误报烧炸。 */
    const okBomb = best.after <= 1 || oppMin <= 6
      || (best.facts || []).some(f => f.k === 'bombCounter')
      || (best.facts || []).some(f => f.k === 'bombInitiative');
    if (!okBomb) viol.push(`第 ${g} 局：烧炸 ${comboText(best.p, lv)} after=${best.after} oppMin=${oppMin}`);
  }
}

/* I4 手数基础函数：estimateHands（>14 张走它）不得比精确解更乐观，误差 ≤2 手。
 * 2026-12-08：旧版末尾 `n -= min(wild, n)` 让每张癞子无条件省一手，9 张带 2 张
 * 癞子的牌被算成 1 手（精确 3 手）——"打完还剩几手"全跟着偏乐观。 */
let hc = 0;
for (let t = 0; t < 200; t++) {
  const lvh = LEVELS[rnd(LEVELS.length)];
  const hand = shuffle(makeDeck()).slice(0, 6 + rnd(3));   // 6~8 张：精搜必然算完，基准可信
  const ex = minHands(hand, lvh, { budget: 60000 });
  const es = estimateHands(hand, lvh);
  hc++;
  if (es < ex || es - ex > 2) {
    viol.push(`手数基础：估 ${es} / 精 ${ex}（级牌 ${lvh}，${hand.length} 张）`);
  }
}

console.log(`随机 ${N} 局，实际检查 ${checks} 个决策 + ${hc} 手手数基准`);
if (viol.length) {
  viol.slice(0, 12).forEach(v => console.log('❌', v));
  console.log(`结果：${checks + hc - viol.length} 通过 / ${viol.length} 失败`);
  process.exit(1);
}
console.log('✅ 五条不变量无违反（I1 不烧最大炸 / I2 不拆真炸同花顺出小牌 / I3 残局不空炸 / I4 手数估算不乐观 / I5 手数不实涨 ≥3 手）');
console.log(`结果：${checks + hc} 通过 / 0 失败`);
