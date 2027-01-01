/**
 * coach/forecast.js —— 牌权赛跑推演（fix140）
 * ---------------------------------------------------------------
 * 解决的问题：AI 之前只会「静态打分」——看当下这一手赚不赚，
 * 不会往后推「出完这手之后我离走完还差几次牌权、对手几手能走完、
 * 这手出出去外面接不接得住」。
 *
 * 本模块把一局牌抽象成两条赛跑线（纯公开信息，不作弊）：
 *   我：剩余手数 N（minHands/estimateHands）与控制牌 C（封顶能拿回牌权的组），
 *       缺口 gap = max(0, N - 1 - C) —— 还需要从外面抢几次牌权才能走完；
 *   对手：剩余张数 oppN 换算的手数（一手约 2.6 张）。
 *
 * 对每个候选出牌，给出：
 *   - gapBefore / gapAfter / delta：出这手是推进（>0）还是原地/倒退（<=0）
 *   - beaters：外面未见牌里还有多少张能压这手（0 = 封顶拿牌权）
 *   - winNow：出完这手直接走完
 *   - myTurns / oppTurns / ahead：推演谁先走完（ahead>0 我领先）
 *
 * 纯函数、有上限（分组 + 手数预算），单次决策毫秒级。
 */
import { makeDeck, isJoker, isWildCard, rankOf, suitOf, orderOfRank, estimateHands } from '../guandan-core.js';
import { minHands } from '../guandan-teach.js';
import { arrangeHand } from './arrange.js';

const HARD = new Set(['bomb', 'tonghua', 'saturn']);

/** 比较序：2 最小(2)、级牌 16、小王 17、大王 18 */
const ordOf = (c, lv) => isJoker(c) ? (suitOf(c) === 5 ? 18 : 17) : orderOfRank(rankOf(c), lv);

/** 剩余手数：≤14 精搜，>14 估算（与 lookahead 同口径） */
export function handsOf(hand, lv) {
  if (!hand || !hand.length) return 0;
  return hand.length <= 14
    ? minHands(hand, lv, { budget: 10000, nodeCap: 3000 })
    : Math.max(1, estimateHands(hand, lv));
}

/** 外面未见牌：全牌堆 - 我的手牌 - 已出（seen 按牌 id 索引） */
export function unseenPool(hand, seen) {
  const mine = new Set(hand || []);
  const out = [];
  for (const c of makeDeck()) {
    if (mine.has(c)) continue;
    if (seen && seen[c]) continue;
    out.push(c);
  }
  return out;
}

/** 外面还能压住这组牌的「张数」（0 = 封顶）；顺子/连对/钢板保守返回 1 */
/* fix143：bomb/tonghua 的大小基准改用 combo 的 rank/high——旧版拿 cards[0]，
 * 同花顺的 cards[0] 是顺子最低张，比如我方 9-K 同花顺（大小应为 K），
 * 外面一张 10×5 的炸会被误算成"能压"（10>低张9），其实 K 大它压不了；
 * 反过来 5-9 同花顺外面 6×5 的炸也被误算。比较必须用同花顺的 high。 */
function beatersCount(play, pool, lv) {
  const t = play.t;
  const cards = play.cards || [];
  const n = cards.length;
  if (t === 'saturn') return 0;
  if (t === 'single') {
    const me = ordOf(cards[0], lv);
    let k = 0;
    for (const c of pool) if (ordOf(c, lv) > me) k++;
    return k;
  }
  if (t === 'pair' || t === 'triple') {
    const need = t === 'pair' ? 2 : 3;
    const me = ordOf(cards[0], lv);
    const cnt = new Map();
    for (const c of pool) {
      if (isJoker(c)) continue;
      const r = rankOf(c);
      cnt.set(r, (cnt.get(r) || 0) + 1);
    }
    let k = 0;
    for (const [r, v] of cnt) {
      if (v >= need && orderOfRank(r, lv) > me) k += v;
    }
    if (need === 2) {
      for (const j of [4, 5]) {
        const c = pool.filter(x => isJoker(x) && suitOf(x) === j).length;
        if (c >= 2 && (j === 5 ? 18 : 17) > me) k += 2;
      }
    }
    return k;
  }
  if (t === 'bomb' || t === 'tonghua') {
    const me = t === 'tonghua'
      ? orderOfRank(play.high ?? Math.max(...cards.filter(c => !isWildCard(c, lv)).map(c => rankOf(c))), lv)
      : orderOfRank(play.rank ?? rankOf(cards[0]), lv);
    const cnt = new Map();
    for (const c of pool) {
      if (isJoker(c)) continue;
      const r = rankOf(c);
      cnt.set(r, (cnt.get(r) || 0) + 1);
    }
    let k = 0;
    for (const [r, v] of cnt) {
      if (v >= 4 && (v > n || (v === n && orderOfRank(r, lv) > me))) k += v;
    }
    return k;
  }
  return 1;
}

/** 外面还可能有几组炸弹（自然 4+ 张同点 + 双王火箭；公开信息保守估计）。
 * fix143：新增——单/对/三张"外面压不住=拿牌权"的说法要打个问号，
 * 外面有炸时领出封顶牌也只是"逼对手交炸"，不是稳拿。 */
export function bombsOutCount(pool, lv) {
  const cnt = new Map();
  let js = 0;
  for (const c of pool) {
    if (isJoker(c)) { js++; continue; }
    const r = rankOf(c);
    cnt.set(r, (cnt.get(r) || 0) + 1);
  }
  let n = 0;
  for (const [, v] of cnt) if (v >= 4) n++;
  if (js >= 2) n++;
  return n;
}

/** 控制牌：按最佳组牌分组，数「封顶能拿回牌权」的组（炸/同花顺/天王 记 1，天王 2） */
export function controlTally(hand, lv, seen) {
  if (!hand || !hand.length) return 0;
  let groups;
  try { groups = arrangeHand(hand, lv).groups || []; } catch { return 0; }
  const pool = unseenPool(hand, seen);
  let c = 0;
  for (const g of groups) {
    const cs = g.cards || [];
    if (!cs.length) continue;
    if (HARD.has(g.kind)) { c += g.kind === 'saturn' ? 2 : 1; continue; }
    if (g.kind === 'single' || g.kind === 'pair' || g.kind === 'triple') {
      if (beatersCount({ t: g.kind, cards: cs, rank: g.rank, high: g.high }, pool, lv) === 0) c++;
    }
  }
  return c;
}

/** 赛跑状态：我剩余手数 / 控制牌 / 缺口；对手手数估计 */
export function raceState(hand, lv, ctx = {}) {
  const hands = handsOf(hand, lv);
  const ctrl = controlTally(hand, lv, ctx.seen);
  const gap = Math.max(0, hands - 1 - ctrl);
  const oppN = ctx.oppMin ?? 27;
  const oppHands = oppN <= 0 ? 0 : Math.max(1, Math.ceil(oppN / 2.6));
  return { hands, ctrl, gap, oppN, oppHands };
}

/**
 * 推演一个候选出牌：出完这手之后我的缺口变化、外面能压几张、谁先走完。
 * @param {number[]} hand 出牌前手牌
 * @param {object} play 候选（含 cards 与 t）
 * @param {number} lv 级牌
 * @param {object} ctx { seen, oppMin }
 */
export function forecastPlay(hand, play, lv, ctx = {}) {
  const cards = play.cards || [];
  const rest = hand.filter(c => !cards.includes(c));
  const before = ctx.before ?? raceState(hand, lv, ctx);
  /* fix142：出完这手之后，这几张牌已经进了弃牌堆，不能再当成"外面的牌"。
   * 旧版直接拿原 seen 算 after 态，unseenPool(rest, seen) 会把刚打出去的牌
   * 重新算回外面——例如手里 7 张 K 打掉一对 K，剩 5 张 K + 对 Q 时，旧版
   * 把打掉的 2 张 K 计入 K 的外部张数（3 张 ≥2），误判对 Q 还能被对 K 压，
   * 少算一个控制牌、缺口虚高。 */
  const seenAfter = ctx.seen ? ctx.seen.slice() : new Array(196).fill(0);
  for (const c of cards) seenAfter[c] = 1;
  const after = raceState(rest, lv, { seen: seenAfter, oppMin: ctx.oppMin });
  const pool = unseenPool(hand, ctx.seen);
  const beaters = beatersCount(play, pool, lv);
  const bombsOut = bombsOutCount(pool, lv);
  const winNow = rest.length === 0;
  const delta = before.gap - after.gap;        // 正 = 推进（缺口缩小）
  const ahead = after.oppHands - (after.hands - after.ctrl);  // >0 我领先对手
  return {
    handsBefore: before.hands, handsAfter: after.hands,
    ctrlBefore: before.ctrl, ctrlAfter: after.ctrl,
    gapBefore: before.gap, gapAfter: after.gap,
    delta, beaters, bombsOut, winNow, oppHands: after.oppHands, ahead,
    myTurns: after.hands, oppTurns: after.oppHands,
  };
}

export default { forecastPlay, raceState, controlTally, handsOf, unseenPool, bombsOutCount };
