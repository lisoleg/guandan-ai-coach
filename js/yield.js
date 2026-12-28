/**
 * yield.js —— 让牌判定 V2.1
 * 唯一问题：桌上那手是搭档出的，我能压，该不该压？
 * 只吃真实对局状态，不猜。
 *
 * ctx: {
 *   handNo, table: { cards, owner } | null, partnerSeat, partnerLeft,
 *   partnerRole: 'lead'|'support'|'unknown', oppMin,
 *   myRest: 我出完剩几张, myPlay: { breaks: string|null, isBomb } | null,
 *   myHandCount: 我当前最少手数,
 *   myHand: [可选] 我的手牌（有就逐手估算，比手数×平均张数准）,
 *   level: [可选] 级牌（myHand 估算时必传）
 * }
 */
import { estimateHands } from '../guandan-core.js';
import { polishZeroCards } from '../coach/zero-text.js';

export const ROLE = { LEAD: 'lead', SUPPORT: 'support', UNKNOWN: 'unknown' };

const no  = (why, level = 'none') => ({ shouldYield: false, why: polishZeroCards(why), level });
const yes = (why, level = 'soft')  => ({ shouldYield: true,  why: polishZeroCards(why), level });

/** "搭档比我快"判定：把双方量纲对齐到"张"。
 *  有真实手牌 → estimateHands 逐手估算我的手数，按我的平均每手张数换算；
 *  没有手牌 → 退回 平均每手 2.2 张 的经验值。 */
export function partnerFaster(ctx) {
  const { myRest, myHandCount, myHand, level, partnerLeft } = ctx;
  const hands = (myHand && level) ? estimateHands(myHand, level) : (myHandCount ?? 0);
  const cards = myRest ?? (hands ? Math.round(hands * 2.2) : 0);
  const avg = hands > 0 ? cards / hands : 2.2;          // 我平均一手出几张
  const margin = Math.max(3, avg);                       // 搭档至少领先一整手才算"快"
  return cards >= 6 && partnerLeft <= cards - margin;
}

export function shouldYield(ctx) {
  const { table, partnerSeat, partnerLeft, partnerRole, oppMin, myRest, myPlay } = ctx;

  // ① 桌上不是搭档的牌，不存在"让"
  if (!table || table.owner !== partnerSeat) return no('不是搭档的牌');

  // ② 对手快走完：这手是搭档在钓他，我必须压死（排在一切"让"之前）
  if (oppMin <= 2) return no('对手快走完了，这手必须压', 'must');

  // ③ 我出完就赢，别让
  if (myPlay && myRest === 0) return no('这手出完就赢了', 'win');

  // ④ 压了要拆东西 → 让
  if (myPlay?.breaks) return yes(`压了要拆${myPlay.breaks}`, 'hard');

  // ⑤ 搭档是主攻，牌权归他
  if (partnerRole === ROLE.LEAD) return yes('搭档是主攻，牌权归他', 'hard');

  // ⑥ 搭档快走完，让他走（已走完＝0 张的搭档不在此列，不说"只剩0张"）
  if (partnerLeft > 0 && partnerLeft <= 3) return yes(`搭档只剩${partnerLeft}张`, 'hard');

  // ⑦ 我手数多、搭档牌少，他更快（逐手估算，量纲对齐到"张"）
  if (partnerFaster(ctx)) return yes('我这把要好几手，搭档比我快');

  return no('还没到该让的时候');
}

/**
 * 判定结果。actual: 'play' | 'pass'
 * 返回 { ok, weight, plain }；plain 为 null 表示这次不算配合事件、不进统计
 */
export function judgeYieldResult(ctx, actual) {
  const v = shouldYield(ctx);
  const h = ctx.handNo;

  if (v.shouldYield && actual === 'play') {
    return {
      ok: false, weight: -18, level: v.level,
      plain: polishZeroCards(`第${h}手：搭档剩${ctx.partnerLeft}张，这手你能压但该让——${v.why}，牌权从他手里被你拿走了`),
    };
  }
  if (v.shouldYield && actual === 'pass') {
    return { ok: true, weight: 8, level: v.level, plain: polishZeroCards(`第${h}手：让得对，${v.why}，搭档继续主导`) };
  }
  // 该压却过了：只对"对手快走完"这一种算错，其余不打扰用户
  if (!v.shouldYield && actual === 'pass' && v.level === 'must') {
    return { ok: false, weight: -10, level: 'must',
      plain: polishZeroCards(`第${h}手：对手只剩${ctx.oppMin}张，这手该压没压，等于放他走`) };
  }
  return { ok: true, weight: 0, level: v.level, plain: null };
}
