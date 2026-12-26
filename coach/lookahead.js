/**
 * coach/lookahead.js —— 最佳组牌 + 后续 N 步前瞻（fix108）
 * ---------------------------------------------------------------
 * 解决的问题：旧决策只看「出完这一手，手数从 before 降到 after」，
 * 于是为一手当下少走一手去拆炸弹/同花顺、把后续要用的硬牌提前烧掉。
 *
 * 本模块不枚举对手手牌（不作弊），而是把出完这手之后的牌按【最佳组牌】
 * 摊开，顺着这条路线往后推演 N 步，评估：
 *   ① 这手是否消耗了硬资产（真炸/同花顺/天王）；
 *   ② 最佳组牌是否被破坏（理牌分组数明显多于精确最优手数）；
 *   ③ 后续 N 步能否顺着整组走，还是被迫提前开硬牌 / 打小牌丢牌权；
 *   ④ 走完 N 步后手里还剩多少能拿回牌权的控制资产。
 *
 * 纯函数、有硬上限（beam × depth），单次决策微秒~毫秒级，不阻塞主线程。
 */
import { arrangeHand } from './arrange.js';
import { estimateHands, isJoker, rankOf } from '../guandan-core.js';
import { minHands } from '../guandan-teach.js';

const HARD = new Set(['tonghua', 'bomb', 'saturn']);

function safeGroups(hand, lv) {
  try { return arrangeHand(hand, lv).groups || []; } catch { return []; }
}
function safeHands(hand, lv, budget) {
  /* fix117：原来把 4ms 墙钟直接传给 minHands，机器负载一抖就中途超时返回
   * ceil(n/4) 启发值（实测 11 张算成 3 手而非精确 5 手），planGap 随之抖动，
   * 同一局面两次建议可能不同。改为确定性 nodeCap=3000 + 10000ms 慢机兜底。 */
  return hand.length <= 14 ? minHands(hand, lv, { budget: 10000, nodeCap: 3000 }) : Math.max(1, estimateHands(hand, lv));
}

/** 控制资产：硬牌/王/级牌/A 合计的"能拿回牌权"存量 */
function controlScore(groups, lv) {
  let s = 0;
  for (const g of groups) {
    const cs = g.cards || [];
    if (HARD.has(g.kind)) s += g.kind === 'saturn' ? 6 : g.kind === 'tonghua' ? 5 : 4;
    else if (cs.some(isJoker)) s += 3;
    else if (cs.every(c => rankOf(c) === lv)) s += 3;
    else if (cs.every(c => rankOf(c) === 14)) s += 2;
  }
  return s;
}

/** 下一步候选：按最佳组牌的整组，小牌先走、硬牌殿后 */
function nextMoves(hand, lv, beam) {
  const groups = safeGroups(hand, lv).filter(g => g.cards && g.cards.length);
  const ord = (g) => HARD.has(g.kind) ? 2 : (g.kind === 'single' || g.kind === 'pair') ? 0 : 1;
  return groups.sort((a, b) => ord(a) - ord(b) || a.cards.length - b.cards.length).slice(0, beam);
}

/**
 * @param {number[]} hand 出牌前手牌
 * @param {object} play 本次候选（带 cards）
 * @param {number} lv 级牌
 * @param {object} opts { depth=3, beam=4, budget=6, oppMin=27, seen=[] }
 */
export function lookahead(hand, play, lv, opts = {}) {
  const rest = hand.filter(c => !play.cards.includes(c));
  if (!rest.length) return { score: 0, steps: [], ahead: 0, asset: 0, risk: 0, tornHard: 0, planGap: 0 };
  const depth = opts.depth ?? 3;
  const beam = opts.beam ?? 4;
  const budget = opts.budget ?? 6;
  const oppMin = opts.oppMin ?? 27;

  const gBefore = safeGroups(hand, lv);
  const gAfter = safeGroups(rest, lv);
  const assetBefore = controlScore(gBefore, lv);
  const exactHands = safeHands(rest, lv, budget);
  const greedyHands = gAfter.length;

  /* 这一手本身是不是从真炸/同花顺/天王里【抽牌】——整组开炸不算拆 */
  const used = new Set(play.cards);
  const tornHard = gBefore.filter(g => HARD.has(g.kind)
    && g.cards.some(c => used.has(c)) && g.cards.some(c => !used.has(c))).length;

  /* Beam 推演后续 N 步（每步按最佳组牌走一手） */
  let states = [{ hand: rest, risk: 0, steps: [] }];
  for (let d = 0; d < depth; d++) {
    const next = [];
    for (const st of states) {
      if (!st.hand.length) { next.push(st); continue; }
      for (const g of nextMoves(st.hand, lv, beam)) {
        const remain = st.hand.filter(c => !g.cards.includes(c));
        let stepRisk = 0;
        if (HARD.has(g.kind) && remain.length >= 5) {
          // 后面还有好几手就提前开硬牌：这一次牌权未必够把剩余手数走完
          stepRisk -= 14;
        }
        /* 不罚"先走小牌"：小牌留着更难走，后面 N 步先清小牌是掼蛋正着。 */
        next.push({ hand: remain, risk: st.risk + stepRisk,
          steps: [...st.steps, g.label || g.kind] });
      }
    }
    if (!next.length) break;
    /* 风险分越高越好（0 优于 -14，扣分是负数），所以按风险【降序】取前 beam；
     * 若按升序会把"早点开炸清张数"这条风险最高的路径当成最优路线。 */
    next.sort((a, b) => (b.risk - a.risk)
      || (a.hand.length - b.hand.length)
      || (a.steps.length - b.steps.length));
    states = next.slice(0, beam);
  }
  const best = states[0] || { hand: rest, risk: 0, steps: [] };
  const assetEnd = controlScore(safeGroups(best.hand, lv), lv);
  const planGap = Math.max(0, greedyHands - exactHands);

  /* 只罚「真实的长期损害」，不因 3 步内正常消耗硬牌而重复扣分：
   * 收官阶段用炸是正经打法，已有 G1/G3/逢五要管负责开炸时机。 */
  let score = 0;
  score -= 18 * tornHard;                                    // 拆硬资产的长期代价
  score -= 10 * Math.max(0, planGap - 1);                    // 组牌比精确最优差 ≥2 手
  score += Math.max(-16, Math.min(8, best.risk));            // N 步内被迫提前烧硬牌
  if (!best.hand.length) score += 20;                        // N 步内直接走完
  else if (exactHands >= 4 && assetEnd === 0 && assetBefore >= 2 && oppMin > 8) {
    score -= 8;                                              // 后续还长却已无控制资产
  }

  return {
    score: Math.round(Math.max(-45, Math.min(30, score))),
    steps: best.steps, ahead: depth, asset: assetEnd, risk: best.risk,
    tornHard, planGap, exactHands, greedyHands,
  };
}

export default { lookahead };
