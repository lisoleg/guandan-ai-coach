/**
 * coach/protect.js —— 手牌"硬牌保护"与"散张盘点"（2026-11-11 v0.14 新增）
 * ============================================================================
 * 解决的问题（用户反馈）：
 *   "为了出牌减少手数而拆同花顺和炸弹，有点怪。"
 *
 * 根因：出牌打分把"手数下降"当成唯一硬道理，当它和"拆一组炸弹/同花顺"冲突时，
 *      旧代码只要 gain 够大就判"拆得值"。可炸弹/同花顺不是普通结构：
 *      · 炸弹是这一局唯一能强行拿回牌权的东西，拆成散牌就再也组不回来；
 *      · 同花顺比 5 张炸还大，是"定海神针"，更不该拿来换一次牌权。
 *      所以这里给出一条硬线：天然硬牌组只能整组出，不能部分拆用。
 *      （唯一例外：这一手出完就上岸——那时候赢了就结束，牌型不再重要。）
 *
 * 另一件事：判断"哪些牌是散张"。散张是开牌阶段最该先清的东西，
 *      与"一键理牌"用同一套分组（arrangeHand），提示和手牌画面永远一致。
 */
import { isWildCard, isJoker } from '../guandan-core.js';
import { arrangeHand } from './arrange.js';

/** 硬牌组：拆了就再也组不回来 */
const HARD_KIND = new Set(['saturn', 'tonghua', 'bomb']);
const KIND_CN = { saturn: '四大天王', tonghua: '同花顺', bomb: '炸弹' };

/**
 * 盘点手牌的结构：硬牌组、散张、癞子。
 * @param {number[]} hand
 * @param {number} level
 * @returns {{groups:Array, hard:Array, loose:Set<number>, wild:Set<number>,
 *            singles:number, bombs:number}}
 */
export function analyzeGuard(hand, level) {
  let groups = [];
  try { groups = arrangeHand(hand, level).groups || []; } catch { groups = []; }
  const hard = groups.filter(g => HARD_KIND.has(g.kind));
  const loose = new Set();
  const wild = new Set();
  let singles = 0;
  for (const g of groups) {
    if (g.kind === 'single') { for (const c of g.cards) loose.add(c); singles += g.cards.length; }
    else if (g.kind === 'wild') { for (const c of g.cards) wild.add(c); }
  }
  return { groups, hard, loose, wild, singles, bombs: hard.filter(g => g.kind !== 'saturn').length };
}

/**
 * 这一手有没有"部分拆用"天然硬牌组。
 * @param {object} guard analyzeGuard() 的返回值
 * @param {number[]} cards 这一手要出的牌
 * @returns {{kind:string, used:number, total:number, text:string}|null}
 */
export function splitHard(guard, cards) {
  if (!guard || !guard.hard) return null;
  for (const g of guard.hard) {
    let used = 0;
    for (const c of g.cards) if (cards.includes(c)) used++;
    if (!used || used >= g.cards.length) continue;
    const cn = KIND_CN[g.kind] || '硬牌';
    const what = g.kind === 'bomb' ? `${g.cards.length} 张${cn}` : cn;
    /* 严重程度（很多手牌里同花顺会横跨 5 个点数，几乎每一手都"碰到"它）：
     *  · 炸弹/天王：抽一张就算严重——4 张同点是硬通货，抽掉就不成套；
     *  · 同花顺：抽 2 张以上算严重；只抽 1 张算"可惜"，可以先罚分但不禁手
     *    （否则 27 张牌里能出的牌全被禁光，只剩"领同花顺"这一条荒唐路）。 */
    const soft = g.kind === 'tonghua' && used === 1;
    return {
      kind: g.kind, used, total: g.cards.length, soft,
      text: `这手要从${what}里抽 ${used} 张出来用——${cn}拆开就再也组不回来`,
    };
  }
  return null;
}

/** 这一手的牌里有多少是散张（不属于对子/三张/顺子/连对/钢板/硬牌） */
export function looseUsed(guard, cards) {
  if (!guard || !guard.loose) return 0;
  let n = 0;
  for (const c of cards) if (guard.loose.has(c)) n++;
  return n;
}

/**
 * 散张"清仓价值"：散张先走，越小越先走。
 * 用比较序（2 最小=2 → 10=10），每张散张算 13 分底，再按大小加 0~11 分。
 */
export function clearLooseValue(guard, cards, level, ordOf) {
  let v = 0;
  for (const c of cards) {
    if (!guard.loose.has(c)) continue;
    if (isJoker(c) || isWildCard(c, level)) continue;
    const o = ordOf ? ordOf(c) : 10;
    v += 13 + Math.max(0, 11 - o) * 1.0;
  }
  return v;
}

export const __test = { analyzeGuard, splitHard, looseUsed, clearLooseValue };
export default { analyzeGuard, splitHard, looseUsed, clearLooseValue };
