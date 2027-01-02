/**
 * coach/value.js —— 统一特征估值账本（Phase 2 第一步）
 * ============================================================================
 * 目标：把 400+ 条散落在 guandan-ai.js / coach/brain.js 里的条件特判，收敛成
 *       一份「特征向量 + 带数字的账 + 可拟合权重」的单一估值层。
 *
 * 结构：
 *   · HARD_FEATURES：不变量红线（炸完一手必炸、不拆真炸、逢人配不烧普通对子、
 *     对手≤3 必拦、禁过时不得过）——由 gate --full 的不变量闸门守住，不参与拟合。
 *   · SOFT_FEATURES：可拟合权重（手数、牌权、炸弹纪律、配合窗口、赛跑缺口等 16 维）——
 *     权重由 test/value-fit.mjs 从自博弈数据拟合，不再手写拍脑袋常数。
 *
 * 每次 score() 返回 parts + total 恒等（与决策证书同口径），每维 facts 带真数字，
 * 保证「任何一分都能摊开给玩家看」，符合可解释、可学习模仿的教练 AI 定位。
 */
import {
  rankOf, suitOf, isJoker, isWildCard, orderOfRank, estimateHands,
} from '../guandan-core.js';
import { minHands } from '../guandan-teach.js';
import { analyzeGuard, splitHard, looseUsed } from './protect.js';

const TIER = (c) => c.t === 'saturn' ? 5
  : c.t === 'bomb' ? (c.len >= 6 ? 4 : c.len === 5 ? 2 : 1)
  : c.t === 'tonghua' ? 3 : 0;

/* 依赖注入：analyzeStruct / breakCost / controlOf 由调用方传入（guandan-ai.js 的 __test），
 * 避免 value.js ↔ guandan-ai.js 循环 import；未注入时用轻量等价实现。 */
const defaults = {
  analyzeStruct: null,
  breakCost: () => 0,
  controlOf: () => false,
  buildMemory: null,
};

/** 出这手牌的火力成本（与 guandan-ai.js powerCost 同口径） */
export function powerCost(play, level) {
  let p = 0;
  for (const c of play.cards) {
    if (isJoker(c)) { p += 9; continue; }
    const r = rankOf(c);
    if (r === level) p += 7;
    else if (r === 15) p += 0.5;
    else if (r === 14) p += 4;
    else if (r === 13) p += 2.5;
    else if (r === 12) p += 1.2;
    else p += 0.4;
  }
  return p;
}

/** 硬线：不变量，权重恒定、不参与拟合 */
export const HARD_FEATURES = [
  { id: 'finishNow', cn: '出完即走', w: 900, desc: '这手出完手里 0 张' },
  { id: 'hardSplit', cn: '拆真炸/硬牌', w: -900, desc: '部分拆炸弹/同花顺/天王（仅一手出完豁免）' },
  { id: 'wildBurnPair', cn: '双配凑普通对子', w: -260, desc: '两张逢人配凑普通对子且手里有可对炸的自然对' },
  { id: 'wildBurnSingle', cn: '单配当单级牌', w: -260, desc: '单张逢人配当单级牌清出（仅一手出完/收官控场豁免）' },
  { id: 'oppDanger', cn: '对手收官必拦', w: 120, desc: '对手剩≤3 张时用炸弹/硬牌强行拦住' },
  { id: 'passForbidden', cn: '禁过红线', w: -999, desc: '手里有硬牌或被严密看住，pass 不得进入解' },
];

/** 软特征：权重由自博弈 + 局部真值标签拟合 */
export const SOFT_FEATURES = [
  { id: 'handsGain', cn: '手数下降', w: 34, desc: '这手把预估手数压低 ≥1 手' },
  { id: 'handsLoss', cn: '手数上涨', w: -16, desc: '这手让预估手数变多' },
  { id: 'structBreak', cn: '拆普通结构', w: -10, desc: '拆散对子/顺子/连对/钢板的 breakCost 之和' },
  { id: 'hardSplitSoft', cn: '抽同花顺单张', w: -130, desc: '从同花顺里只抽 1 张（软折损）' },
  { id: 'hardSplitWorth', cn: '拆硬牌但压得住', w: -40, desc: '跟牌拆硬牌且牌够大/对手≤2，值得夺牌权' },
  { id: 'powerCost', cn: '火力成本', w: -1.4, desc: '王/级牌/A/K 的消耗，按阶段系数折算' },
  { id: 'bombOpen', cn: '非必要开炸', w: -260, desc: '对手未到危险线且炸完没有一手可用时开大炸' },
  { id: 'bombSmallOpen', cn: '非必要开小炸', w: -150, desc: '同上，但为 ≤4 张小炸' },
  { id: 'bombWinNext', cn: '炸完即一手', w: 200, desc: '开炸后只剩一整手硬牌，下一手直接走完' },
  { id: 'control', cn: '拿住牌权', w: 22, desc: '出完这手按已出牌推算外面压不住' },
  { id: 'clearLoose', cn: '清散张', w: 8, desc: '用散张牵头，越小越优先' },
  { id: 'wildKeep', cn: '逢人配保养', w: -20, desc: '用逢人配凑普通牌型（非硬线部分）' },
  { id: 'partnerFeed', cn: '喂头游领单', w: 42, desc: '对家剩 1~2 张且对手深，领最小散单递牌权' },
  { id: 'partnerFeedBig', cn: '大单堵对家', w: -55, desc: '同窗口领 Q/级牌/王大单，对家接不住' },
  { id: 'partnerFeedPair', cn: '有散单却领对', w: -48, desc: '同窗口手上有散单却领对子' },
  { id: 'partnerYield', cn: '不抢对家头游', w: -80, desc: '对家剩≤2 张时压对家的领出' },
  { id: 'rushGuard', cn: '防截胡接牌', w: 15, desc: '对家剩 4~6 张冲游，零拆普通牌接住锁权' },
  { id: 'cheapFollow6', cn: '六必治便宜跟', w: 30, desc: '对手剩 6 张，零拆非火力牌跟住（相对过牌加分）' },
  { id: 'closeoutFollow', cn: '收官零拆一手', w: 45, desc: '接住后只剩≤2 张且精算只剩 1 手' },
  { id: 'forecastGap', cn: '牌权赛跑缺口', w: -3, desc: '中残局推演：出完还差几次牌权才能走完' },
];

export const FEATURES = [...HARD_FEATURES, ...SOFT_FEATURES];
export const DEFAULT_WEIGHTS = Object.fromEntries(FEATURES.map(f => [f.id, f.w]));
export const SOFT_IDS = SOFT_FEATURES.map(f => f.id);
export const HARD_IDS = HARD_FEATURES.map(f => f.id);

const FEATURE_CN = Object.fromEntries(FEATURES.map(f => [f.id, f.cn]));

const EARLY_GAIN_SCALE = 20 / 34;   // 开局领出时手数估算噪声大，收益按 20/34 折算

/** 手数口径与 scorePlay 完全一致：precise 走 minHands(rest, lv, budget 8)，否则 estimateHands */
export function handsOf(cards, level, precise) {
  if (!cards.length) return 0;
  return precise ? minHands(cards, level, { budget: 8 }) : estimateHands(cards, level);
}

/**
 * 抽取一手候选（或 pass，play === null）的全部特征与带数字的账。
 * @param {object} ctx 与 guandan-ai.js decide 传入同构的上下文，另需 seat/level/guard/struct/handsBefore/pm
 * @param {object|null} play legalPlays 的一项，或 null 表示主动过牌
 * @param {object} opts { weights, passScore, forecastGap }
 * @returns {{ vec:Object, facts:Array, hard:Object, total:number, parts:Array }}
 */
export function extract(ctx, play, opts = {}) {
  const lv = ctx.level;
  const seat = ctx.seat ?? 0;
  const partnerSeat = (seat + 2) % 4;
  const opps = [1, 3].map(d => (seat + d) % 4);
  const counts = ctx.counts || [];
  const liveOpps = opps.map(s => counts[s] ?? 27).filter(v => v > 0);
  const oppMin = liveOpps.length ? Math.min(...liveOpps) : 99;
  const partnerLeft = counts[partnerSeat] ?? 27;
  const deps = { ...defaults, ...(opts.deps || {}) };
  const guard = ctx.guard || analyzeGuard(ctx.hand, lv);
  const struct = ctx.struct || (deps.analyzeStruct ? deps.analyzeStruct(ctx.hand, lv) : { cardGroup: new Map() });
  const precise = ctx.precise ?? true;
  const isFree = !ctx.last;
  const oppMinGuard = guard.hard || [];

  const vec = Object.fromEntries(FEATURES.map(f => [f.id, 0]));
  const facts = [];
  const hard = { blocked: false, passForbidden: false };
  const add = (id, v, text) => {
    vec[id] = (vec[id] || 0) + v;
    if (v && text) facts.push({ id, cn: FEATURE_CN[id], v, text });
  };

  if (!play) {
    const pf = opts.passScore ?? 0;
    if (pf <= -999) {
      add('passForbidden', 1, `手里有 ${oppMinGuard.length} 组硬牌/对手压迫，这墩不能白让`);
      hard.passForbidden = true;
      hard.blocked = true;
    } else if (pf < 0) {
      add('cheapFollow6', pf / 30, `对手只剩 ${oppMin} 张，便宜牌能治却不治，过牌要吃亏`);
    }
  } else {
    const rest = ctx.hand.filter(c => !play.cards.includes(c));
    const before = ctx.handsBefore ?? handsOf(ctx.hand, lv, precise);
    const after = handsOf(rest, lv, precise);
    const gain = Math.min(1, before - after);
    const brk = deps.breakCost(struct.cardGroup, play.cards);
    const sp = splitHard(guard, play.cards);
    const wildN = play.cards.filter(c => isWildCard(c, lv)).length;
    const tier = TIER(play);
    const power = powerCost(play, lv);
    const phase = (ctx.totalLeft ?? 54) > 12 ? (opts.powerEarly ?? 4) : 1.4;

    if (rest.length === 0) add('finishNow', 1, '这手出完手里 0 张，直接走完');
    if (gain > 0) add('handsGain', gain * (isFree && ctx.early ? EARLY_GAIN_SCALE : 1),
      `手数 ${before}→${after}`);
    if (gain < 0) add('handsLoss', 1, `这手会让手数 ${before}→${after}`);
    if (brk) add('structBreak', brk, `要拆 ${brk} 点自有结构`);
    if (sp && rest.length > 0) {
      if (sp.soft) add('hardSplitSoft', 1, sp.text);
      else {
        const mx = Math.max(...play.cards.map(c => isJoker(c) ? 18 : orderOfRank(rankOf(c), lv)));
        const worthIt = !isFree && (mx >= 14 || oppMin <= 2);
        if (worthIt) add('hardSplitWorth', 1, `${sp.text}——但这手压得住，值得夺牌权`);
        else { add('hardSplit', 1, `${sp.text}——宁可这手不打`); hard.blocked = true; }
      }
    }

    add('powerCost', power * phase, `火力成本 ${power.toFixed(1)} × ${phase}`);
    const loose = looseUsed(guard, play.cards);
    if (loose) add('clearLoose', loose, `清掉 ${loose} 张散牌`);
    const c2 = { ...ctx, guard, struct, level: lv,
      mem: ctx.mem || (deps.buildMemory ? deps.buildMemory(ctx.history || [], lv) : null) };
    const ctrl = c2.mem ? deps.controlOf(play, c2) : false;
    if (ctrl) add('control', 1, '这手出去按已出牌推算外面压不住');

    if (tier > 0) {
      const winNext = rest.length > 0 && minHands(rest, lv, { budget: 8 }) === 1;
      const must = oppMin <= 3 || rest.length === 0 || winNext || rest.length <= 4
        || play.cards.length === ctx.hand.length;
      if (must) {
        add('oppDanger', oppMin <= 3 ? 1 : 0, `对手只剩 ${oppMin} 张，必须拦`);
        if (winNext) add('bombWinNext', 1, `炸完只剩 ${rest.length} 张＝1 手硬牌，下一手直接走完`);
      } else if (play.t === 'bomb' && play.len <= 4) add('bombSmallOpen', 1, '小炸留着抢关键牌权');
      else add('bombOpen', 1, '大炸/同花顺是定海神针，非必要不开');
    }

    /* 逢人配红线（与 fix133 / fix151 同口径）；一手出完豁免 */
    if (wildN && rest.length > 0) {
      const loneSingle = play.t === 'single' && wildN === 1 && play.cards.length === 1;
      const legitSingle = loneSingle && (oppMin === 1 && ctrl);
      if (loneSingle && !legitSingle) {
        add('wildBurnSingle', 1, '逢人配是配炸的本钱，不能当单级牌清出去');
        hard.blocked = true;
      } else if (wildN === 2 && play.t === 'pair') {
        const canPairBomb = ctx.hand.some(c => !isJoker(c) && !isWildCard(c, lv)
          && ctx.hand.filter(x => !isJoker(x) && !isWildCard(x, lv) && rankOf(x) === rankOf(c)).length === 2);
        if (canPairBomb) {
          add('wildBurnPair', 1, '两张逢人配配上自然对就是 4 张炸，不能凑普通对子');
          hard.blocked = true;
        } else add('wildKeep', wildN * 1.5, '两张逢人配留着配炸/同花顺');
      } else add('wildKeep', wildN * (play.t === 'single' || play.t === 'pair' ? 1.5 : 1),
        `${wildN} 张逢人配留着配炸/同花顺`);
    }

    /* 配合窗口（与 fix147 / fix148 同口径） */
    if (isFree && partnerLeft <= 2 && oppMin > 2 && ctx.handsBefore > 1) {
      const lone = play.t === 'single' && !brk
        && ctx.hand.filter(x => rankOf(x) === rankOf(play.cards[0])).length === 1;
      const ord0 = orderOfRank(rankOf(play.cards[0]), lv);
      if (lone) add('partnerFeed', 1, `对家只剩 ${partnerLeft} 张，领这张散单喂他冲头游`);
      else if (play.t === 'single' && ord0 >= 13) add('partnerFeedBig', 1, `对家只剩 ${partnerLeft} 张，领大单他接不住`);
      else if (play.t === 'pair') {
        const hasLone = ctx.hand.some(x => ctx.hand.filter(y => rankOf(y) === rankOf(x)).length === 1);
        if (hasLone) add('partnerFeedPair', 1, `对家只剩 ${partnerLeft} 张，有散单却领对子`);
      }
    }
    if (!isFree) {
      const lastP = ctx.lastPlayer;
      const isPartner = lastP != null && (lastP % 2) === (seat % 2);
      const cheap = tier === 0 && brk === 0
        && play.cards.every(x => !isJoker(x) && !isWildCard(x, lv) && rankOf(x) !== lv);
      if (isPartner) {
        if (partnerLeft <= 2) add('partnerYield', 1, `对家只剩 ${partnerLeft} 张，别抢他的头游`);
        else if (cheap && partnerLeft >= 4 && partnerLeft <= 6 && oppMin > 6) {
          add('rushGuard', 1, `对家只剩 ${partnerLeft} 张在冲，零拆接住防截胡`);
        }
      } else if (cheap && oppMin === 6) {
        add('cheapFollow6', 1, `对手剩 6 张，这手零拆便宜牌必须治`);
      }
      /* 收官零拆一手走完（fix150 兜底） */
      if (cheap && ctx.hand.length <= 7 && oppMin > 3
        && !(isPartner && partnerLeft <= 2) && rest.length <= 2 && after === 1) {
        add('closeoutFollow', 1, `接住后只剩 ${rest.length} 张＝1 手硬牌，下一手直接收官`);
      }
    }
    if (typeof opts.forecastGap === 'number' && opts.forecastGap > 0) {
      add('forecastGap', -opts.forecastGap, `往后还差 ${opts.forecastGap} 次牌权才能走完`);
    }
  }

  const weights = { ...DEFAULT_WEIGHTS, ...(opts.weights || {}) };
  const parts = FEATURES.map(f => ({
    id: f.id, cn: f.cn, v: vec[f.id] || 0, w: weights[f.id],
    contrib: (vec[f.id] || 0) * weights[f.id],
  })).filter(p => p.v !== 0);
  const total = parts.reduce((a, p) => a + p.contrib, 0);
  return { vec, facts, hard, total, parts };
}

/** 按权重给一组候选打分（返回与 pick 同构的 scored 数组） */
export function scoreCandidates(items, ctx, opts = {}) {
  const weights = { ...DEFAULT_WEIGHTS, ...(opts.weights || {}) };
  const scored = items.map(it => {
    const e = extract(ctx, it.p || null, { ...opts, weights });
    return { ...it, s: e.total, facts: e.facts, hard: e.hard, parts: e.parts };
  });
  const ok = scored.filter(x => !x.hard.blocked);
  return ok.length ? ok.sort((a, b) => b.s - a.s) : scored.sort((a, b) => b.s - a.s);
}

let _cached = null;
export function loadWeights() {
  if (_cached) return _cached;
  try {
    // 运行时（APK / 浏览器）用相对 import 加载 JSON 可能不被打包器纳管，默认权重即可
    return DEFAULT_WEIGHTS;
  } catch { return DEFAULT_WEIGHTS; }
}

export default { FEATURES, HARD_FEATURES, SOFT_FEATURES, DEFAULT_WEIGHTS, extract, scoreCandidates, handsOf, powerCost };
