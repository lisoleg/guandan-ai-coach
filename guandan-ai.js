/**
 * guandan-ai.js —— 掼蛋 AI（结构感知 + 队友配合 + 四档难度）
 * ============================================================================
 * 信息纪律：AI 只能通过 ctx 里的公开信息做决策，拿不到别人的手牌。
 *
 * 本版重写要点（对应反馈："各家都喜欢一下子出炸弹""水平都不行"）：
 *  1) 结构感知：先把手牌拆成"天然结构"（炸/三张/对子/顺子/单张），
 *     出牌时如果拆了自己的结构就重罚——不再为了压一张小牌把对子拆烂。
 *  2) 炸弹纪律：炸弹只在三种情况下出——对手快走完、这手出完就能走、手上只剩炸。
 *     其余一律重罚，绝不"一上手就炸"。
 *  3) 最小代价压牌：跟牌时优先用"刚够压住"的牌，大牌留到残局；
 *     只有对手/对家进入收尾才把大牌和炸弹拿出来。
 *  4) 控场判断：这一手出去外面还有没有人压得住（按已出的牌推算），
 *     压得住就加价值，压不住就不浪费大牌。
 *  5) 四档难度：easy 会犯错 / normal 稳健 / hard 记牌+控场 / master 用精确手数搜索。
 */
import {
  legalPlays, comboText, suitOf, rankOf, isWildCard, isJoker, estimateHands, orderOfRank,
  enumerateCombos, canBeat, RANK_NAME,
} from './guandan-core.js';
import { minHands, deduceOppHand, solveEndgameExact } from './guandan-teach.js';
import { isPartnerHardPlay, endgameRule, PARTNER_TABLE } from './coach/tactics.js';
import { analyzeGuard, splitHard, looseUsed, clearLooseValue } from './coach/protect.js';
import { raceState, forecastPlay } from './coach/forecast.js';
import { lookahead } from './coach/lookahead.js';
import { pimcWinRates } from './coach/pimc.js';

const TIER = (c) => c.t === 'saturn' ? 5
  : c.t === 'bomb' ? (c.len >= 6 ? 4 : c.len === 5 ? 2 : 1)
  : c.t === 'tonghua' ? 3 : 0;

/** 提示文案里用得到座位名（读牌结论要说清楚"谁接不住"） */
const SEAT_NAME = { 0: '你', 1: '右手AI', 2: '对家', 3: '左手AI' };
const seatName = (s) => SEAT_NAME[s] ?? `座位${s}`;

export const SKILLS = ['easy', 'normal', 'hard', 'master'];
/** "主动过牌"的基准分：过牌要付 10 分的机会成本——只有"这手明显亏"（拿 A/级牌/王
 *  压一张小牌、或压了也守不住牌权）才过，手数真能推进的牌照压。
 *  基准测试可用 GD_PASS_SCORE 覆盖（0 = 只要不亏就压；-14 = 更惜牌）。 */
const PASS_SCORE = (typeof process !== 'undefined' && process.env && process.env.GD_PASS_SCORE != null)
  ? Number(process.env.GD_PASS_SCORE) : 0;
export const SKILL_CN = { easy: '新手', normal: '普通', hard: '熟练', master: '高手' };

/** 比较序：2(rank15) 最小，级牌压 A，小王 17、大王 18 */
const ordOf = (c, level) => {
  const s = suitOf(c);
  if (s === 5) return 18;
  if (s === 4) return 17;
  const r = rankOf(c);
  if (r === level) return 16;
  return r === 15 ? 2 : r;
};
/** 合法点数枚举（3..15）——rank 0/1/2 不是牌点，绝不进点数循环（fix139） */
const RANKS_3_15 = Array.from({ length: 13 }, (_, i) => i + 3);

/* ── 残局"两手链"（v0.18）──────────────────────────────────────────
 * 出完这手只剩一手时，剩的那手能不能被外面接住，决定收官打法：
 *  - 接得住 → 必须先出大牌拿一手牌权，把"最后一手"变成打完就上游的领出；
 *  - 接不住 → 两手链必胜，怎么出都行（清散张/喂对家优先，已有逻辑覆盖）。
 * 只用公开信息（已出的牌 + 自己手牌），不偷看对手手牌。 */
function leftoverContestable(restCards, lv, mem, oppSeats, counts) {
  const combos = enumerateCombos(restCards, null, lv).filter(c => c.cards.length === restCards.length);
  if (!combos.length) return true;                    // 说不清就按有风险处理
  const alive = oppSeats.filter(s => (counts?.[s] ?? 27) > 0);
  if (!alive.length) return false;
  const biggerThan = (ord) => {
    let n = 0;
    for (let o = 3; o <= 15; o++) {
      const vo = orderOfRank(o, lv);   // fix138: 打2时 2 是级牌(16)，旧手写公式先判 15->2
      /* fix109：手里的牌不是"外面"的牌——旧版传 [] 把自己剩下的牌也算成对手能接的，
       * 明明自己捏着唯一的大牌，还判"接得住"而抢着先出大牌。 */
      if (vo > ord) n += mem.left(o, restCards);
    }
    return n + mem.jokerLeft(restCards, false) + mem.jokerLeft(restCards, true);
  };
  /* fix143：对子/三张"外面能接"的口径修正——
   * ① 对子必须外面真有 ≥2 张同点（旧版把两张散单 K♠+A♦ 加起来也算"凑成一对能接"，
   *    单张小王更不可能接对子，却按 +1 计入 ≥2）；三张同理要 ≥3 张同点。
   * ② trio2 的比较基准用三头的点（c.trio），旧版从全部实体牌取最大——555+QQ 会被
   *    当成"Q 大小"，外面 666 带什么都接不住它却误判"接得住"。
   * ③ 双王火箭能压一切非炸牌型、也能压炸弹——各分支补上这条（旧版漏算，炸弹
   *    两手链会被误判"外面接不住"而随便走，其实对手双王一压就翻盘）。 */
  const higherRankLeft = (need, ord) =>
    RANKS_3_15.some(r => orderOfRank(r, lv) > ord && mem.left(r, restCards) >= need);
  const rocketOut = () =>
    mem.jokerLeft(restCards, false) + mem.jokerLeft(restCards, true) >= 2;
  return combos.every((c) => {
    const high = ordOf(c.cards.reduce((a, b) => (ordOf(b, lv) > ordOf(a, lv) ? b : a)), lv);
    if (c.t === 'single') return biggerThan(high) > 0;
    if (c.t === 'pair') return higherRankLeft(2, high) || rocketOut();
    if (c.t === 'triple') return higherRankLeft(3, high) || rocketOut();
    if (c.t === 'trio2') return higherRankLeft(3, orderOfRank(c.trio ?? c.rank ?? 0, lv)) || rocketOut();
    if (c.t === 'bomb') {
      /* fix139：旧版 `[...Array(16).keys()].some(r => mem.left(r) >= c.len)` 含
       * r=0/1/2——不存在的点数 mem.left 返回 8 → 任何炸都恒判"接得住"；
       * 且没比点数：外面 4 张 3 的小炸也会被当成能压 4 张 5 的炸。
       * 正确口径：同张数比点数更大，或多一张的更大炸；fix143 补双王火箭。 */
      const myOrd = orderOfRank(c.rank, lv);
      return RANKS_3_15.some(r => {
        const n = mem.left(r, restCards);
        return n >= c.len + 1 || (n >= c.len && orderOfRank(r, lv) > myOrd);
      }) || rocketOut();
    }
    /* 顺子/连对/钢板/同花顺：外面只要有更大的散牌就可能接得住（宽松估计）；fix143 补火箭 */
    return biggerThan(high) > 0 || rocketOut();
  });
}

/** 从公开历史统计每张牌已出的数量（只用来算"外面还剩什么"） */
export function buildMemory(history, level) {
  const seen = new Array(196).fill(0);
  for (const h of history) for (const c of h.cards || []) seen[c] = (seen[c] || 0) + 1;
  const left = (rank, myCards) => {
    /* fix139（2027-01-01）：rank 越界（0/1/2 不是任何牌的点数）旧版算成 8-0-0=8，
     * 把"不存在的点数"当成 8 张牌在外面——leftoverContestable 的炸弹分支
     * `[...Array(16).keys()].some(r => mem.left(r) >= c.len)` 因 r=0 恒 8 而
     * 永远判"接得住"，残局两手链对炸弹的封顶判断整段失效。越界一律 0。 */
    if (!(rank >= 3 && rank <= 15)) return 0;
    const mine = myCards.filter(c => !isJoker(c) && rankOf(c) === rank).length;
    const out = seen.reduce((n, k, c) => n + (k && !isJoker(c) && rankOf(c) === rank ? 1 : 0), 0);
    return Math.max(0, 8 - mine - out);
  };
  const jokerLeft = (myCards, big) => {
    const mine = myCards.filter(c => isJoker(c) && (big ? suitOf(c) === 5 : suitOf(c) === 4)).length;
    const out = seen.reduce((n, k, c) => n + (k && isJoker(c) && (big ? suitOf(c) === 5 : suitOf(c) === 4) ? 1 : 0), 0);
    return Math.max(0, 2 - mine - out);
  };
  return { seen, left, jokerLeft };
}

/* ══════════════════════════════════════════════════════════════════
 * 结构分析：把 27 张牌拆成"天然结构"，用于判断一手牌有没有拆东西
 * ══════════════════════════════════════════════════════════════════ */
function analyzeShape(hand, level) {
  const byRank = new Map();
  const sj = [], bj = [];
  for (const c of hand) {
    if (isWildCard(c, level)) continue;
    if (isJoker(c)) { (suitOf(c) === 5 ? bj : sj).push(c); continue; }
    const r = rankOf(c);
    if (!byRank.has(r)) byRank.set(r, []);
    byRank.get(r).push(c);
  }
  const groups = [];
  const cardGroup = new Map();
  const add = (kind, cards) => {
    if (!cards.length) return;
    const g = { kind, cards };
    groups.push(g);
    for (const c of cards) cardGroup.set(c, g);
  };
  // 炸（4 张以上同点）
  for (const [r, list] of [...byRank]) {
    if (list.length >= 4) { add('bomb', list); byRank.delete(r); }
  }
  // 三张 / 对子
  for (const [r, list] of [...byRank]) {
    if (list.length === 3) { add('triple', list); byRank.delete(r); }
    else if (list.length === 2) { add('pair', list); byRank.delete(r); }
  }
  // 顺子（只认单张连号，≥5 张；2 不参与常规顺子）
  const singles = [...byRank.keys()].filter(r => r !== 15).sort((a, b) => a - b);
  let run = [];
  const flushRun = () => {
    if (run.length >= 5) add('run', run.flatMap(r => byRank.get(r)));
    run = [];
  };
  for (const r of singles) {
    if (!run.length || r === run[run.length - 1] + 1) run.push(r);
    else { flushRun(); run = [r]; }
  }
  flushRun();
  // 剩下的全是单张
  for (const c of hand) {
    if (cardGroup.has(c) || isWildCard(c, level) || isJoker(c)) continue;
    add('single', [c]);
  }
  const wilds = hand.filter(c => isWildCard(c, level)).length;
  return { groups, cardGroup, wilds, jokers: sj.length + bj.length, pairCount: groups.filter(g => g.kind === 'pair').length };
}

/** 拆结构代价：用了某个结构的一部分却没用完 */
function breakCost(cardGroup, used) {
  const hit = new Map();
  for (const c of used) {
    const g = cardGroup.get(c);
    if (!g) continue;
    hit.set(g, (hit.get(g) || 0) + 1);
  }
  let cost = 0;
  for (const [g, n] of hit) {
    if (n >= g.cards.length) continue;
    cost += g.cost ?? (g.kind === 'bomb' ? 10
      : g.kind === 'run' ? 7 : g.kind === 'triple' ? 5 : g.kind === 'pair' ? 3 : 0);
  }
  return cost;
}

/* fix109：座位 AI 以前用手写 analyzeShape（只认同点炸/三张/对子/单色顺），
 * 不认同花顺、钢板、连对、三带二与逢人配补成的结构，拆这些牌的代价算成 0。
 * 改用与教练层、一键理牌同一份 arrangeHand 组牌来算拆结构代价。 */
const STRUCT_COST = {
  saturn: 10, tonghua: 10, bomb: 10,
  gangban: 7, liandui: 7, shunzi: 7,
  trio2: 5, triple: 5, pair: 3,
};
function analyzeStruct(hand, level) {
  const cardGroup = new Map();
  let groups = [];
  try { groups = analyzeGuard(hand, level).groups || []; } catch { groups = []; }
  for (const g of groups) {
    const cost = STRUCT_COST[g.kind];
    if (!cost) continue;
    /* 双王对不是普通对子：对手剩 2 张时拆出一张大王顶住是正着，
     * 不能按"拆对子 -30"锁死（probe-v35 B 抓出）。 */
    if (g.kind === 'pair' && g.cards.every(c => isJoker(c))) continue;
    const entry = { kind: g.kind, cards: g.cards, cost };
    for (const c of g.cards) cardGroup.set(c, entry);
  }
  return { cardGroup };
}

/** 出这手牌的"火力成本"：王/级牌/2/A 都很贵 */
function powerCost(play, level) {
  let p = 0;
  for (const c of play.cards) {
    if (isJoker(c)) { p += 9; continue; }
    const r = rankOf(c);
    if (r === level) p += 7;
    else if (r === 15) p += 0.5;      // 自然 2 是全场最小的牌（官方序 …3>2），最不值钱
    else if (r === 14) p += 4;
    else if (r === 13) p += 2.5;
    else if (r === 12) p += 1.2;
    else p += 0.4;
  }
  return p;
}

/** 这一手出去，外面还有没有人压得住（按已出的牌推算，只看同型） */
function controlOf(play, ctx) {
  const { hand, mem, level } = ctx;
  const t = play.t;
  if (t === 'saturn') return true;
  if (t === 'bomb' || t === 'tonghua') {
    // 炸弹只要外面还有 4 张同点的可能性就保守当压得住（不额外加分）
    return false;
  }
  const need = t === 'single' ? 1 : t === 'pair' ? 2 : t === 'triple' ? 3 : 0;
  if (!need) {
    /* fix109 技巧《顺牌封顶》：同长更高窗口一家都不存在时，这手顺子/连对/钢板
     * 同类里没人压得住——和单张级牌封顶一样该拿"能控场"的奖励。旧版对所有
     * 多张牌型一律 return false，10-J-Q-K-A 的顺子也被当成没牌权。 */
    if (['shunzi', 'liandui', 'gangban'].includes(t)) {
      const len = t === 'shunzi' ? 5 : t === 'liandui' ? 3 : 2;
      const per = t === 'liandui' ? 2 : t === 'gangban' ? 3 : 1;
      for (let hi = (play.high ?? 0) + 1; hi <= 14; hi++) {
        let live = true;
        for (let r = hi - len + 1; r <= hi; r++) {
          /* fix139：窗口低端会扫到 r=2（23456 / 223344 的 2 在编码里是 rank 15）——
           * 旧版 mem.left(2) 返回 8（越界默认值），把 2 当成永远凑得齐；
           * 修后越界返回 0，这里必须把 2 映射回真实 rank 15。 */
          const rr = r < 3 ? 15 : r;
          if (mem.left(rr, hand) < per) { live = false; break; }
        }
        if (live) return false;                 // 外面还能凑出同长更高的窗口
      }
      return true;
    }
    return false;
  }
  /* fix109：这里原来是裸 rank，导致全场最小的自然2(rank15)被当成 15 档封顶牌、
   * 级牌(rank=lv)被当成 lv 档。比较必须走与 canBeat 同一套 orderOfRank：
   * 2<3<…<A<级牌<小王<大王。 */
  const myOrd = orderOfRank(play.rank ?? 0, level);
  // 王：小王只有大王能压；大王无解
  if (myOrd === 18) return true;
  if (myOrd === 17) return mem.jokerLeft(hand, true) === 0;
  // 读牌优先：两个还在场的对手都"不要过这一型这一档"→ 这手基本安全，不用再数牌
  // fix133：任一活对手只剩 1 张时禁用这条捷径——他手里那唯一一张牌随时能
  // 接走非封顶单张，之前"不要过"不代表现在压不住；必须继续按 mem 数牌确认
  // 外面真没有更大的牌（真封顶）才算 control，避免"下家剩1张还领小单"。
  const opps = ctx.opps || [1, 3];
  const alive = opps.filter(s => (ctx.counts?.[s] ?? 27) > 0);
  const oneLeftDanger = alive.some(s => (ctx.counts?.[s] ?? 27) === 1);
  if (!oneLeftDanger && alive.length && alive.every(s => cannotBeatRecorded(ctx.pm, s, play, level))) return true;
  let bigger = 0;
  for (let o = 3; o <= 15; o++) {
    const ord = orderOfRank(o, level);   // fix138: 同上，level=15(打2) 时级牌 2 的 ord 必须是 16
    if (ord <= myOrd) continue;
    bigger += mem.left(o, hand);
  }
  bigger += mem.jokerLeft(hand, false) + mem.jokerLeft(hand, true);
  return bigger < need;
}

/* ══════════════════════════════════════════════════════════════════
 * 不要牌推断（2026-11-11 新增）：某家在哪一手上"不要"，就是公开信息——
 * 他连这一型这一档都压不住，比这档更小的牌更压不住。高手的读牌八成靠这个。
 * 注意：只在"同牌型、同长度、同三张档"里比较；炸弹/同花顺不作推断（可能攥着不炸）。
 * ══════════════════════════════════════════════════════════════════ */
function passMemory(passes) {
  const m = new Map();
  for (const p of passes || []) {
    if (!p || !p.t) continue;
    if (!m.has(p.seat)) m.set(p.seat, []);
    m.get(p.seat).push(p);
  }
  return m;
}

/** 这一家是否已被记录为"这一型这一档压不住" */
function cannotBeatRecorded(pm, seat, play, level) {
  if (!pm) return false;
  const recs = pm.get(seat);
  if (!recs || !recs.length) return false;
  if (play.t === 'saturn') return false;
  if (play.t === 'bomb' || play.t === 'tonghua') return false;
  const seq = ['shunzi', 'liandui', 'gangban', 'tonghua'].includes(play.t);
  /* fix109：顺牌的牌点在 high 而不是 rank；长度用实际张数（shunzi 固定 5 张、
   * liandui/gangban 的 len 是"几连/几组"不是张数），只有同型同长才能推断档位。 */
  const defaultTotal = (t) => t === 'shunzi' || t === 'tonghua' ? 5
    : t === 'liandui' || t === 'gangban' ? 6 : null;
  const myRank = play.t === 'trio2' ? (play.trio ?? -1) : (play.rank ?? play.high ?? -1);
  /* 张数优先取实体牌；没有实体牌时（历史探针/旧日志）才退回 len 或牌型默认张数。
   * liandui/gangban 的 len 是"几连/几组"（3/2），有 cards 时绝不能用 len 当张数。 */
  const totalOf = (x) => x.total ?? (x.cards ? x.cards.length : (x.len ?? defaultTotal(x.t)));
  const myTotal = totalOf(play);
  /* fix138（2027-01-01）：级牌比较必须走 orderOfRank——旧版裸比 rank，打非2级牌时
   * 级牌原始 rank 很小（如打5时级牌=5），对手不要过 A 会被误推成"我的级牌5他也不要"
   * → 错误加分/送牌判断。顺牌（high）保持自然点比较（顺子不按级牌大小）。 */
  const ordOfRank = (x) => seq ? x : orderOfRank(x, level ?? 15);
  for (const r of recs) {
    if (r.t !== play.t) continue;
    if (seq && totalOf(r) !== myTotal) continue;
    const theirRank = r.t === 'trio2' ? (r.trio ?? -1) : (r.rank ?? r.high ?? -1);
    if (ordOfRank(theirRank) >= ordOfRank(myRank)) return true;   // 他连更大的都没要 → 这手更接不住
  }
  return false;
}

/**
 * 创建 AI
 * @param {number} seat 座位 1/2/3
 * @param {number} level 级牌
 * @param {'easy'|'normal'|'hard'|'master'} skill
 */
export function createAI(seat, level, skill = 'normal', opts = {}) {
  /* fix109：火力成本的早期权重可调（默认沿用 4，A/B 标定用）；
   * 通过 opts 传入而非全局状态，保证同进程对比不串味。 */
  const powerEarly = Number.isFinite(opts.powerEarly) ? opts.powerEarly : 4;
  /* Phase 2：多步前瞻接进主决策的增益系数，默认 0（现役出牌完全不变），
   * 由候选 AI 通过 opts.lookaheadGain > 0 启用做 A/B 标定。 */
  const lookaheadGain = Number.isFinite(opts.lookaheadGain) ? opts.lookaheadGain : 0;
  /* fix153：结果真值采样搜索（coach/pimc.js）。默认 0 = 完全关闭，现役决策零回归；
   * 由候选 AI 通过 opts.pimcSamples > 0 启用做 A/B 判决。 */
  const pimcSamples = Number.isFinite(opts.pimcSamples) ? opts.pimcSamples : 0;
  const pimcWeight = Number.isFinite(opts.pimcWeight) ? opts.pimcWeight : 60;
  const pimcMaxHands = Number.isFinite(opts.pimcMaxHands) ? opts.pimcMaxHands : 7;
  const partner = (seat + 2) % 4;
  const oppA = (seat + 1) % 4, oppB = (seat + 3) % 4;
  const lv = level;
  /* 诊断出口（test/probe-*）：记录最近一次 pick 的打分明细 */
  const __dbg = { last: null };

  /** 对家的惯用牌型（从公开历史统计，属于合法信息） */
  function partnerShape(history) {
    const cnt = {};
    for (const h of history) {
      if (h.seat !== partner) continue;
      const t = h.combo?.t;
      if (!t || TIER(h.combo) > 0) continue;
      cnt[t] = (cnt[t] || 0) + 1;
    }
    let best = null, n = 0;
    for (const [t, k] of Object.entries(cnt)) if (k > n) { n = k; best = t; }
    return n >= 2 ? best : null;
  }

  function scorePlay(play, ctx) {
    const { hand, isFree, lastPlayer, counts, totalLeft, shape, handsBefore } = ctx;
    const rest = hand.filter(c => !play.cards.includes(c));
    const after = ctx.precise ? minHands(rest, lv, { budget: 8 }) : estimateHands(rest, lv);
    /* 一手牌最多只能让手数降 1（v0.14）：旧版直接用 handsBefore-after，
     * 而手数估算本身有 ±2 手噪声，于是三带二/连对常算出"10 手→7 手"的假收益，
     * 把所有小单张都压死，也把炸弹拆得"很划算"。 */
    const gain = Math.min(1, handsBefore - after);
    let s = 0;
    const why = [];
    let blocked = false;
    // 场上还活着的对手（0 张 = 已走完，不构成威胁）
    const oppLive = [oppA, oppB].map(x => counts[x] ?? 27).filter(v => v > 0);
    const oppMin = oppLive.length ? Math.min(...oppLive) : 99;

    // ① 手数下降是硬道理（开局领出时降权：手数估算的噪声比真实差异还大）
    s += gain * (isFree && ctx.early ? 20 : 34);
    if (rest.length === 0) { s += 900; why.push('这手出完就走完了'); }
    else if (gain > 0) why.push(`手数 ${handsBefore}→${after}`);
    if (gain < 0) { s -= 16; why.push('这手会拆散自己的结构'); }

    // ② 拆结构/硬牌红线（2026-11-14：文案改为权衡口径——拆了换手数下降要说明值得，
    // 拆了还变慢要明说不划算。用户反馈"不要破坏结构优先级过高"）
    /* ②b 硬牌红线（v0.14）：天然炸弹/同花顺/天王只能整组出——
     * 抽一张出来换个"手数更少"是假账，拆了就再也组不回来。
     * v0.15 第二例外（"能压住才拆炸"）：跟牌时拆出来的牌够大（A/级牌/王）
     * 或对手快走完必须顶住，拆炸压牌夺回牌权是对的（提示引擎同口径）。
     * 2026-11-15：brk 与 sp 常是同一次拆的两本账，只记 sp 这本（避免双重罚）； */
    const sp = splitHard(ctx.guard, play.cards);
    const brk = breakCost(ctx.struct.cardGroup, play.cards);
    if (brk && !sp) {
      s -= brk * 10;
      if (brk >= 5) why.push(gain > 0
        ? `拆自己的对子/顺子换手数（${handsBefore}→${after}）——拆完立刻少走一手，值得`
        : '为了这手要拆自己的对子/顺子，手数还变多——不划算，不值得拆');
    }
    if (sp && rest.length > 0) {
      if (sp.soft) { s -= 130; why.push(sp.text); }
      else {
        const mx = Math.max(...play.cards.map(c => {
          const ss = suitOf(c); if (ss >= 4) return 18;
          return orderOfRank(rankOf(c), lv);
        }));
        const worthIt = !isFree && (mx >= 14 || oppMin <= 2);
        if (worthIt) { s -= 40; why.push(`${sp.text}——但这手压得住、牌也够大，拆炸夺牌权是对的`); }
        else { s -= 900; blocked = true; why.push(`${sp.text}——宁可这手不打`); }
      }
    }

    // ③ 火力成本：大牌留着打残局
    s -= powerCost(play, lv) * (totalLeft > 12 ? powerEarly : 1.4);

    // ④ 炸弹纪律（非必要不开炸；但"小炸及时用，大炸留收官"——4 张小炸抢牌权代价可接受，
    //    6 张以上大炸/同花顺是定海神针，重罚；对手第一手顺子值得拦（枪打第一顺））
    if (TIER(play) > 0) {
      // 2026-11-11：已走完（0 张）的对手不参与威胁判断；对手剩 3 张（三张可一手走完）
      // 也算"非炸不可"；炸完剩一手（winNext）直接 +200——炸完领出就上游
      const finishSoon = rest.length <= 4;
      const winNext = rest.length > 0 && minHands(rest, lv, { budget: 8 }) === 1;
      const must = oppMin <= 3 || rest.length === 0 || winNext || finishSoon || play.cards.length === hand.length;
      if (must) {
        s += 12;
        if (winNext) { s += 200; why.push('炸完剩下的正好是一整手——下一手领出直接走完'); }
        else if (oppMin <= 3) why.push(`对手只剩 ${oppMin} 张，随时可能一手走完——这时候开炸值得`);
        else why.push('你只剩几手牌，炸了就能收');
      }
      else {
        const pen = (play.t === 'bomb' && play.len <= 4) ? 150 : ctx.firstShun ? 60 : 260;
        s -= pen;
        if (play.t === 'bomb' && play.len <= 4 && !ctx.firstShun) {
          /* fix151：手里有硬牌被禁止过牌（passScore=-999）时才把炸弹放进候选池，
           * 此时 4 张炸是"不能白让这墩"的正当解法，别再挂"小炸留着别交出去"。 */
          why.push(oppMin > 5 && ctx.guard?.hard?.length
            ? `手里有硬牌，这墩不能白让：这手配成 4 张炸直接压住，手数 ${handsBefore}→${after}`
            : '小炸留着抢关键牌权用，别一次就交出去');
        }
        else if (ctx.firstShun) why.push('枪打第一顺：对手第一手顺子值得拦');
        else why.push('炸弹先留着——现在开了只是换一张牌权，收不回来');
      }
      if (isFree) s -= 40;      // 主动领出炸弹更亏
    }

    // ⑤ 队友：不压自家人的牌（唯一例外：出完就赢）
    if (!isFree && lastPlayer === partner) {
      if (rest.length === 0) s += 700;
      else if (TIER(play) > 0) s -= 360;
      else if (isPartnerHardPlay(ctx.last, lv)) s -= 300;
      else s -= 70;
    }

    /* ⑤b fix109 技巧《炸完不送小单——白炸》：座位 AI 以前根本没读 ctx.lastWon，
     * 教练层罚了、实战 AI 照送小单——炸弹换来的牌权又原样还回去。口径与
     * coach/brain.js 一致：单张 ≤J、对子 ≤10 算"下家顺手就接走的小牌"；
     * 下家是对家＝正经喂牌不罚；对手已到危险线是抢牌权场，交给别的规则管。 */
    const lastWonBomb = !!ctx.lastWon && ['bomb', 'tonghua', 'saturn'].includes(ctx.lastWon.t);
    if (isFree && lastWonBomb && rest.length >= 4 && oppMin > 2
        && ctx.nextSeat !== partner
        && (play.t === 'single' || play.t === 'pair')
        && orderOfRank(play.rank ?? play.high ?? 0, lv) <= (play.t === 'single' ? 11 : 10)) {
      s -= 50;
      why.push('bombThenFeed：上一手炸弹换来的牌权，领小牌会被下家顺手接走——炸弹白炸；要么走整组，要么顶大牌卡住下家');
    }

    // ⑥ 自由领出：先小后大清小牌；有鬼打一张 / 无鬼打一夯；情况不明对子先行
    if (isFree) {
      s += play.cards.length * (ctx.early ? 1.6 : 3);
      if (['shunzi', 'liandui', 'gangban', 'tonghua'].includes(play.t)) s += 8;
      // 先小后大：小牌先清干净（比较序用 orderOfRank：级牌>A>…>3；王/级牌最不该领出）
      const mx = Math.max(...play.cards.map(c => {
        const ss = suitOf(c); if (ss >= 4) return 18;
        return orderOfRank(rankOf(c), lv);
      }));
      if (TIER(play) === 0) s += Math.max(0, 12 - mx) * (ctx.early ? 2.0 : 1.6);
      /* fix136（2026-12-31，用户图1"对家明明还有小牌没出，为什么直接出级牌不合理"）：
       * 开局（手牌≥16张）领出单张时，级牌/王是抢牌权、配炸的本钱，不是"孤张"——
       * 手里还有小散单没清，直接把级牌当散张领出去＝把后面收牌权的牌提前送掉。
       * 只有没有更小散单可清（或残局）才允许。 */
      if (isFree && ctx.early && TIER(play) === 0 && play.t === 'single') {
        const c0 = play.cards[0];
        const topCard = isJoker(c0) || (!isWildCard(c0, lv) && rankOf(c0) === lv);
        const smallerLoose = [...(ctx.guard?.loose || [])].some(c => !isJoker(c) && !isWildCard(c, lv)
          && rankOf(c) !== lv && ordOf(c, lv) < ordOf(c0, lv));
        if (topCard && smallerLoose) {
          s -= 70;
          why.push('级牌/王是抢牌权、配炸的本钱，开局别当孤张领出去——先清小散单，级牌留着后面收牌权');
        }
      }
      /* 2026-11-18（fix27，用户实测"我方只剩 1 张，对手 AI 居然领出小单张"）：
       * 敌方（玩家一方）快走完时，"先小后大"必须让位——领小单/小对就是
       * 把牌权白送给他走。这时领出要顶最大（王/级牌/A），让敌方接不住。
       * fix58-14（2026-12-01，img13"知道我手里只有一张牌了，应该先出非单牌，
       * 再从最大的单牌开始出才能防止我跑掉"）：剩 1 张时单张跟不了——
       * 优先领非单牌磨他；单张只允许顶最大（王/级牌），并把"先小后大"
       * 的小牌奖励抵消掉，倒过来按"越大越好"选。 */
      const enemyLive = [oppA, oppB].filter(x => (counts[x] ?? 27) > 0);
      const enemyMin = enemyLive.length ? Math.min(...enemyLive.map(x => counts[x])) : 99;
      if (enemyMin <= 2 && TIER(play) === 0 && !ctx.control) {
        if (play.t === 'single') {
          s += Math.max(0, 12 - mx) * (ctx.early ? 2.0 : 1.6);   // 抵消"先小后大"奖励
          if (enemyMin === 1 && mx < 16) {
            /* fix61-D（2026-12-02，img21"我就剩一张了，右手AI还打了最小的单牌，这不合理"）：
             * 敌方剩 1 张时所有小单张同罚 -140，"出3"和"出9"同分，最后被
             * 清散张的小牌偏好选中——等于把牌权白送。罚分按大小分层：
             * 越小的单张罚越重，逼它顶手里最大的单张（接走概率最低）。 */
            s -= 140 + Math.max(0, 12 - mx) * 8;
            why.push(`敌方只剩 1 张，领单张他一张大牌就接得走——先出别的型，单张只顶最大（王/级牌）`);
            /* fix133（2026-12-29，用户图"对家明知道下家也就是左手ai只剩一张，
             * 还打小单牌也不合理"）：下家正是对手且只剩 1 张时，非封顶单张
             * 一律硬封杀（blocked）——光扣分可能被清孤张/手数下降/读牌加分
             * 抵消，这里把它从候选池里直接拿掉，绝不送下家头游。 */
            const ns = (seat + 1) % 4;
            if (ns !== partner && (counts[ns] ?? 27) === 1) {
              blocked = true;
              why.push('下家只剩 1 张：领非封顶单张等于直接送他头游，禁出');
            }
          } else if (mx < 14) {
            s -= enemyMin === 2 ? 110 : 80;
            why.push(`敌方只剩 ${enemyMin} 张，领小牌等于送他接牌权走人——领出要顶最大`);
          } else {
            s += 30;
            why.push(`敌方只剩 ${enemyMin} 张，领出顶最大压住，不给他接牌权的机会`);
          }
        } else {
          s += 26;
          why.push(`敌方只剩 ${enemyMin} 张——领非单牌他接不走（一张牌跟不了对子/多张），先磨掉他的机会`);
        }
      }
      /* fix147（R1 喂头游领单，教学一致性审计 300 局 R1 遵守率仅 50%）：对家只剩
       * 1~2 张、敌方都还没到收尾线、我自己也不止一手时，自由领出必须领单张
       * 喂他上手——feed-breakdown 实测：领小单(3-7) 对家能接率 66.7%，领级牌+
       * 只有 6.3%；领对子/多张他一张跟不了，等于白白浪费冲游窗口。 */
      const partnerMinFeed = counts[partner] ?? 27;
      if (partnerMinFeed <= 2 && enemyMin > 2 && !ctx.control && (ctx.handsBefore ?? 9) > 1) {
        if (play.t === 'single') {
          if (mx >= 12) {
            s -= 55;
            why.push(`对家只剩 ${partnerMinFeed} 张，领大牌他接不住（能接率不到一成）——领最小单张喂他上手`);
          } else {
            s += 42;
            why.push(`对家只剩 ${partnerMinFeed} 张，领最小单张喂他接牌权冲游`);
          }
        } else {
          s -= 48;
          why.push(`对家只剩 ${partnerMinFeed} 张，对子/多张他一张跟不了——领单张喂他`);
        }
      }
      /* fix94（2026-12-14）：技巧页《双贡局首攻出单张》——双贡局（两家都进过贡）
       * 双方都是弱势方，首攻出单张把牌权递给对家；王别首攻，王是最大的控制张。
       * 提示引擎（coach/brain.js）用同一条判据，两个引擎不许各说一套。 */
      if ((ctx.tributeCount || 0) >= 2 && (ctx.totalLeft || 0) >= 108 && play.t === 'single') {
        if (play.cards.some(c => isJoker(c))) {
          s -= 30;
          why.push('双贡局首攻别出王——王是全场最大的控制张，先出等于把收牌权的手段交出去');
        } else {
          s += 26;
          why.push('双贡局（两家都进过贡）首攻出单张，把牌权递给对家');
        }
      }
      /* 清散张（v0.14）：散牌先走、越小越先走——开牌第一原则 */
      const ln = looseUsed(ctx.guard, play.cards);
      if (ln && TIER(play) === 0) {
        s += clearLooseValue(ctx.guard, play.cards, lv, c => ordOf(c, lv));
        if (ln === play.cards.length && play.cards.length === 1 && mx <= 9) {
          s += 10;
          why.push('这张是手上最散的孤张，先清出去探一探外面');
        }
      }
      /* 残局两手链（v0.18）：出完这手只剩一手——剩的那手外面接得住，
       * 就必须先用大牌拿一次牌权（抵消"先小后大"）；接不住则两手链必胜，随便走。 */
      if (isFree && TIER(play) === 0 && rest.length > 0
          && (ctx.precise ? minHands(rest, lv, { budget: 6 }) : estimateHands(rest, lv)) === 1) {
        const risky = leftoverContestable(rest, lv, ctx.mem, ctx.opps || [1, 3], ctx.counts);
        if (risky) {
          s += 34 + mx - Math.max(0, 12 - mx) * (ctx.early ? 2.0 : 1.6);
          why.push('剩两手：剩的那手外面接得住，先用大牌拿一次牌权，下一手直接上游');
        } else {
          s += 8;
          why.push('剩两手链：剩的那手外面接不住，这手随便走都能赢');
        }
      }
      /* 开局别急着三带二：三张能凑炸/钢板，对子能送对家，捆一起就少两个变化。
       * 但"无鬼打一夯"是正口诀——手上没王时三带二清小牌是对的，不罚。 */
      if (ctx.early && play.t === 'trio2') {
        const tr = (play.trio === lv ? 16 : play.trio === 15 ? 2 : play.trio);
        const hasJoker = hand.some(c => isJoker(c));
        const pen = tr >= 13 ? 46 : tr >= 11 ? 30 : (hasJoker ? 18 : 0);
        if (pen) { s -= pen; why.push('开局不急着三带二：三张和对子各有别的用处，捆一起用掉太浪费'); }
      }
      // 有鬼打一张（能拿王收回来）/ 无鬼打一夯（三带二快清小牌）
      const hasJoker = hand.some(c => isJoker(c));
      if (hasJoker && play.t === 'single' && TIER(play) === 0) s += 5;
      if (!hasJoker && play.t === 'trio2' && TIER(play) === 0) s += 5;
      // 情况不明对子先行（口诀）：手上有好几对时，先出小对探路
      if (play.t === 'pair' && shape.pairCount >= 2) s += 6;
      // 给对家递牌：对家剩得少、且他常打这个型
      if (counts[partner] > 0 && counts[partner] <= 8 && ctx.pShape === play.t) s += 16;
      // 送牌表：对家快走完时（≤5 张），出送牌表里他能一手接住的型；同样是送，越小越好
      const pLeft = counts[partner] ?? 27;
      if (pLeft > 0 && pLeft <= 5 && TIER(play) === 0 && PARTNER_TABLE[pLeft]?.send.includes(play.t)) {
        /* 但"送"要送他能接的（v0.13）：他前面已经不要过这一型这一档，说明这型他接不住，
         * 再送一次就是把自己的一手白扔给对手——这条路读书比口诀硬 */
        if (cannotBeatRecorded(ctx.pm, partner, play, lv)) {
          s -= 18;
          why.push(`对家前面这一型都没要过，再送同型就是白扔一手`);
        } else {
          s += 24;
          s -= powerCost(play, lv) * 2;      // 别用大牌送——对家接不住就是白扔
          why.push(`对家只剩 ${pLeft} 张，这手正好送进他的手里`);
        }
      }
      // 别给下家递牌：下家快走完时，出他一个身位就能接走的型（单/对/三）都是送
      const nextSeat = (seat + 1) % 4;
      const nextLeft = counts[nextSeat] ?? 27;
      if (nextSeat !== partner && nextLeft > 0 && nextLeft <= 5 && !ctx.control
          && ['single', 'pair', 'triple'].includes(play.t)
          && !cannotBeatRecorded(ctx.pm, nextSeat, play, lv)) {
        s -= nextLeft <= 3 ? 26 : 12;
        why.push(`下家只剩 ${nextLeft} 张，这型他一手就接走`);
      }
    } else {
      s += 12;                                  // 压住本身就是赚
      if (ctx.control) { s += 18; why.push('外面的牌压不住它，这手能拿住牌权'); }
    }

    // ⑦ 残局表：对手剩几张，这套口诀是硬的（领出才全量适用；压牌是抢牌权，只轻罚）
    //    已走完（0 张）的对手不参与判断（2026-11-11）
    const rule = endgameRule(oppMin);
    // 封顶大单/大对（外面没人压得住）不适用"对手剩1张别出单张"——那种牌是安全的先手
    const cappedSafe = ctx.control && ['single', 'pair', 'triple'].includes(play.t);
    if (rule && !cappedSafe) {
      if (rule.avoid.includes(play.t)) {
        s -= isFree ? 90 : 10;
        if (isFree) why.push(rule.why);
      } else if (rule.prefer.includes(play.t) && isFree) s += 12;
    }
    if (oppMin <= 3 && !isFree) { s += 20; why.push(`对手只剩 ${oppMin} 张，能压就压`); }

    /* ⑨ 避实击虚（高手读牌）：领出时优先挑"对手已经明确不要"的牌型，
     *    两个对手都接不住的型 = 白拿牌权，还顺手清掉自己最弱的一门 */
    if (isFree && TIER(play) === 0) {
      const alive = [oppA, oppB].filter(s => (counts[s] ?? 27) > 0);
      const weak = alive.filter(s => cannotBeatRecorded(ctx.pm, s, play, lv));
      if (weak.length) {
        s += weak.length * 12;
        why.push(weak.length === alive.length
          ? `${alive.map(s => seatName(s)).join('、')}这一型都接不住，这手白拿牌权`
          : `${weak.map(s => seatName(s)).join('、')}不要过这一型，出它最省`);
      }
    }

    /* ⑩ 逢人配保养（2026-11-11）：癞子是炸弹/同花顺的本钱，
     *    拿它去凑单张/对子/三带二这种随手就能凑的型，等于把爆点拆了卖掉 */
    const wildN = play.cards.filter(c => isWildCard(c, lv)).length;
    if (wildN && TIER(play) === 0) {
      /* fix133（2026-12-29，用户图"左手AI把逢人配当单级牌打不合理，明明可以组炸弹"）：
       * 逢人配单出当"单级牌"是最典型的挥霍——哪怕外面压不住它，也把万能牌
       * 当普通孤张卖掉。手里有 3 张同点（配它即成炸弹）时更是重大失误。
       * 只在两种正当情形放行：① 这手出完就走完；② 对手只剩 1 张、必须顶
       * 外面压不住的封顶大单救急。
       * 用 blocked 硬红线而不只是扣分：残局 relax 兜底时也不能把它选回来。 */
      const loneWildSingle = play.t === 'single' && wildN === 1 && play.cards.length === 1;
      /* fix151（2027-01-03，用户图"左手AI两张逢人配对级牌不合理，还不如和对9或对7凑成
       * 炸弹炸了还多走一对子"）：两张逢人配凑"对级牌/普通对子"同样是挥霍——手里
       * 有成对的自然牌（如 ♦9♠9 / ♦7♠7）时，双配配上去就是 4 张炸，既稳拿牌权
       * 又顺手多走一对；双配当对子既丢了必拿的一墩，又把手里的对子多留一手。
       * 与 fix133 单张逢人配同口径硬封，只在"出完就走完"或"对手只剩 1 张
       * 必须封顶顶住"时放行。 */
      const wildPair = play.t === 'pair' && wildN >= 2 && play.cards.length === 2;
      const canPairBombFrom = (need) => hand.some(c => !isJoker(c) && !isWildCard(c, lv)
        && !play.cards.includes(c)
        && hand.filter(x => !isJoker(x) && !isWildCard(x, lv)
          && !play.cards.includes(x) && rankOf(x) === rankOf(c)).length >= need
        && hand.filter(x => !isJoker(x) && !isWildCard(x, lv) && rankOf(x) === rankOf(c)).length === need);
      const canPairBomb = canPairBombFrom(3);
      const canWildPairBomb = wildPair && canPairBombFrom(2);
      const legitWildSingle = loneWildSingle
        && (rest.length === 0 || (oppMin === 1 && controlOf(play, ctx)));
      const legitWildPair = wildPair
        && (rest.length === 0 || (oppMin === 1 && controlOf(play, ctx)));
      if ((loneWildSingle && !legitWildSingle) || (canWildPairBomb && !legitWildPair)) {
        s -= 260;
        blocked = true;
        const bombRank = wildPair ? (() => {
          const r = hand.find(c => !isJoker(c) && !isWildCard(c, lv) && !play.cards.includes(c)
            && hand.filter(x => !isJoker(x) && !isWildCard(x, lv)
              && !play.cards.includes(x) && rankOf(x) === rankOf(c)).length === 2
            && hand.filter(x => !isJoker(x) && !isWildCard(x, lv) && rankOf(x) === rankOf(c)).length === 2);
          return r != null ? RANK_NAME[rankOf(r)] : '';
        })() : '';
        why.push(wildPair
          ? `两张逢人配配上对${bombRank}就是 4 张炸——拿去凑普通对子既丢了必拿的一墩，还多留一手对子，绝不能这么用`
          : canPairBomb
            ? '逢人配是配炸弹的本钱——手里有现成三张同点，拿它配就是炸弹，绝不能当单级牌清出去'
            : '逢人配是配炸弹/同花顺的本钱，不能当单级牌单出');
      } else {
        s -= wildN * (play.t === 'single' || play.t === 'pair' ? 30 : 20);
        why.push('癞子留着配炸弹/同花顺，普通牌型别动用它');
      }
    }

    // ⑧ 难度：easy 会犯傻，normal 轻微抖动，hard/master 不抖
    if (skill === 'easy') s += (Math.random() - 0.5) * 70;
    else if (skill === 'normal') s += (Math.random() - 0.5) * 14;
    /* fix104：旧的 `return { s, why }` 漏带 blocked —— pick() 里 `!x.blocked` 永远是 true，
     * "硬牌红线：blocked 候选默认不进池、全被挡才 relax" 整段是死代码，只剩 -900 数值罚。
     * 一旦 passScore=-999（禁止过牌），拆炸弹得到的 -893 > pass(-999)，AI 宁可把 4 张炸
     * 拆成三张也不肯过。这里把标记真正返回，让红线按设计生效。 */
    return { s, why, blocked };
  }

  function ctxOf(ctx) {
    const shape = analyzeShape(ctx.hand, lv);
    const struct = analyzeStruct(ctx.hand, lv);
    const mem = buildMemory(ctx.history, lv);
    const precise = skill === 'master' || skill === 'hard';
    const c = {
      ...ctx, shape, struct, mem,
      pm: passMemory(ctx.passes),
      opps: [oppA, oppB],
      isFree: !ctx.last,
      handsBefore: precise ? minHands(ctx.hand, lv, { budget: skill === 'master' ? 14 : 10 }) : estimateHands(ctx.hand, lv),
      precise,
      pShape: partnerShape(ctx.history),
      guard: analyzeGuard(ctx.hand, lv),
      early: ctx.hand.length >= 16,
      // 枪打第一顺：桌上这手是对手的第一手顺子 → 值得开炸拦截
      firstShun: !!ctx.last && ctx.last.t === 'shunzi'
        && !ctx.history.some(h => h.combo?.t === 'shunzi'),
      control: false,
    };
    return c;
  }

  function pick(cands, ctx, opts = {}) {
    if (!cands.length && !opts.allowPass) return null;
    let fcDbg = null;
    let scored = cands.map(p => {
      const c2 = { ...ctx, control: controlOf(p, ctx) };
      const { s, why, blocked } = scorePlay(p, c2);
      return { p, s, why, blocked };
    }).sort((a, b) => b.s - a.s);
    /* fix141（2027-01-01）：把教练引擎的牌权赛跑推演（coach/forecast.js）接进实战 AI。
     * 口径与 coach/brain.js 一致：只在中残局（手牌 ≤14 张）启用——中盘 estimateHands
     * 误差大；全部非 blocked 候选算 gapAfter，落后最优缺口的按 -3×差值 扣分，
     * 并附一条带数字的 why（推演不是黑箱，玩家看得出「还差几次牌权/外面几张能压」）。 */
    if (ctx.hand.length <= 14) {
      const seen = ctx.mem?.seen || [];
      const liveOpps = [oppA, oppB].map(x => ctx.counts?.[x] ?? 27).filter(v => v > 0);
      const oppMinF = liveOpps.length ? Math.min(...liveOpps) : 99;
      const fcPool = scored.filter(x => x.p && !x.blocked);
      if (fcPool.length > 1) {
        let before = null;
        try { before = raceState(ctx.hand, lv, { seen, oppMin: oppMinF }); } catch { before = null; }
        const fcVals = new Map();
        for (const x of fcPool) {
          try { fcVals.set(x, forecastPlay(ctx.hand, x.p, lv, { seen, oppMin: oppMinF, before })); }
          catch { fcVals.set(x, null); }
        }
        const gaps = [...fcVals.values()].filter(Boolean).map(f => f.gapAfter);
        const minGap = gaps.length ? Math.min(...gaps) : 0;
        for (const x of fcPool) {
          const f = fcVals.get(x);
          if (!f) continue;
          const d = -Math.max(0, f.gapAfter - minGap) * 3;
          if (d) {
            x.s += d;
            x.why = [...(x.why || []), `往后推演：这手出完还差 ${f.gapAfter} 次牌权才能走完（外面还有 ${f.beaters} 张能压），比最优候选多差 ${f.gapAfter - minGap} 次`];
          }
        }
        fcDbg = {
          oppMin: oppMinF, minGap,
          items: fcPool.map(x => {
            const f = fcVals.get(x);
            return f ? {
              label: `${x.p.t}:${x.p.cards.length}`, gapAfter: f.gapAfter, delta: f.delta,
              beaters: f.beaters, ahead: f.ahead, penalty: -Math.max(0, f.gapAfter - minGap) * 3,
            } : null;
          }).filter(Boolean),
        };
        scored.sort((a, b) => b.s - a.s);
      }
    }
    /* Phase 2：3 步 beam 前瞻（复用 coach/lookahead.js，与教练引擎同口径）。
     * 相对归一化——最优候选归零，只按长期牌损/控制资产差扣分，不整体下移绝对分，
     * 避免改变 pass 与出牌之间的既有权衡。opts.lookaheadGain 默认 0。 */
    if (lookaheadGain > 0 && ctx.hand.length <= 14) {
      const laPool = scored.filter(x => x.p && !x.blocked);
      if (laPool.length > 1) {
        const liveOpps = [oppA, oppB].map(x => ctx.counts?.[x] ?? 27).filter(v => v > 0);
        const oppMinL = liveOpps.length ? Math.min(...liveOpps) : 99;
        const laVals = new Map();
        for (const x of laPool) {
          try {
            laVals.set(x, lookahead(ctx.hand, x.p, lv,
              { depth: 3, beam: 4, budget: 4, oppMin: oppMinL, seen: ctx.mem?.seen || [] }).score);
          } catch { laVals.set(x, 0); }
        }
        const laBest = Math.max(...laVals.values());
        for (const x of laPool) {
          const diff = (laVals.get(x) ?? 0) - laBest;
          if (diff) {
            x.s += diff * lookaheadGain;
            if (diff <= -6) x.why = [...(x.why || []),
              `往后推演 3 步：这条路比最优路线多损 ${-diff} 分（含硬资产与后续手数）`];
          }
        }
        scored.sort((a, b) => b.s - a.s);
      }
    }
    /* 2026-11-14 新增"主动过牌"候选：旧版只要压得住就必压——这是低手的通病。
     * 一手小牌压上去要付 12 分的底分，而 A/级牌/王 的火力成本是 4×点数，
     * 压一张小单张常常是净负分；可分数再负也没"过"这个选项，只能硬压。
     * 现在把"过"当成 0 分的候选一起排序：分高的压、分负的过，自然权衡。 */
    if (opts.allowPass) scored.push({ p: null, s: opts.passScore ?? 0, why: ['这手不值得压'], blocked: false });
    scored.sort((a, b) => b.s - a.s);
    /* fix153：结果真值采样搜索（PIMC）——只在残局（手牌 ≤ pimcMaxHands）启用，
     * 对当前得分前 4 的候选（含"过"）在同一个采样世界集合里走到底，
     * 用胜率差 ±pimcWeight 修正分数。默认 pimcSamples=0 完全不执行。 */
    if (pimcSamples > 0 && ctx.hand.length <= pimcMaxHands) {
      const pPool = scored.filter(x => !x.blocked).slice(0, 4);
      if (pPool.length > 1) {
        try {
          const wrs = pimcWinRates({
            hand: ctx.hand, ctx, level: lv, seat,
            cands: pPool.map(x => ({ play: x.p || null })), samples: pimcSamples,
          });
          if (wrs) {
            pPool.forEach((x, i) => {
              x.pimc = wrs[i];
              x.s += (wrs[i] - 0.5) * pimcWeight;
            });
            scored.sort((a, b) => b.s - a.s);
          }
        } catch { /* 推演失败不影响既有打分 */ }
      }
    }
    /* 硬牌红线：默认不拆炸弹/同花顺；只有所有候选都被挡住时，
     * 才退一步"允许动一点结构"，绝不放行拆炸弹。 */
    const ok = scored.filter(x => !x.blocked);
    if (ok.length) scored = ok;
    else {
      const relax = scored.filter(x => x.p && TIER(x.p) === 0);
      scored = relax.length ? relax : scored;
    }

    const wrap = (x) => x ? (x.p ? { ...x.p, why: x.why || [] } : null) : null;
    if (skill === 'easy') {
      if (Math.random() < 0.18) return wrap({ p: cands[Math.floor(Math.random() * cands.length)], why: ['新手档：偶尔随手出一手'] });
      const k = Math.min(3, scored.length);
      return wrap(scored[Math.floor(Math.random() * k)]);
    }
    if (skill === 'normal' && scored.length > 1 && Math.random() < 0.12) return wrap(scored[1]);
    __dbg.last = { seat, forecast: fcDbg, scored: scored.slice(0, 10).map(x => ({
      label: x.p ? `${x.p.t}${x.p.cards ? ':' + x.p.cards.length + '张' : ''}` : 'pass',
      s: Math.round(x.s), pimc: x.pimc ?? null, blocked: x.blocked, why: (x.why || []).slice(0, 3) })) };
    return wrap(scored[0]);
  }

  /** 自由出牌 */
  function bestLead(ctx) {
    const plays = legalPlays(ctx.hand, null, lv);
    if (!plays.length) return null;
    // 手上只剩炸弹/收尾：正常出；否则领出时先不把炸弹摆出来
    const hasOther = plays.some(p => TIER(p) === 0);
    /* fix136（2026-12-31，用户图6"右手AI…连续两个炸出了再出小单6就赢了啊"）：
     * 手牌 7777 5555 6、对手只剩 1~2 张时，旧版把炸弹从候选池滤掉，只剩
     * "单6"和拆炸弹的候选——单6 被 fix133 封杀后 relax 又把它捡回来，
     * 等于把牌权直接送给只剩 1 张的对手。对手到危险线（≤3 张）时炸弹必须
     * 留在池里：先炸、再炸、最后出小单，两手炸都接不住就是必胜。 */
    const oppLiveL = [oppA, oppB].map(s => (ctx.counts?.[s] ?? 27)).filter(x => x > 0);
    const oppMinL = oppLiveL.length ? Math.min(...oppLiveL) : 99;
    const pool = hasOther && ctx.hand.length > 8 && oppMinL > 3
      ? plays.filter(p => TIER(p) === 0 || p.cards.length === ctx.hand.length) : plays;
    return pick(pool.length ? pool : plays, ctx);
  }

  /** 跟牌 */
  function bestFollow(ctx) {
    const plays = legalPlays(ctx.hand, ctx.last, lv);
    if (!plays.length) return null;
    const oppLive = [oppA, oppB].map(s => (ctx.counts[s] ?? 27)).filter(x => x > 0);
    const oppMin = oppLive.length ? Math.min(...oppLive) : 99;

    // 一手出完 → 直接走
    const winner = plays.find(p => p.cards.length === ctx.hand.length);
    if (winner) return { ...winner, why: ['这一手出完就上游——直接走，不留后患'] };

    // 队友的硬牌（炸/大牌/他的路线）一律不压
    if (ctx.lastPlayer === partner && isPartnerHardPlay(ctx.last, lv)) return null;

    /* fix113（2026-12-24，用户图6"左手AI不出8也不合理，不压对家牌吗，
     * 可8这种小牌谈不上压只是走小牌"）：对家领小单（≤J）、自己还没到
     * 抢牌权冲游的阶段时，手上不拆任何结构、刚好够压的小散单（≤10）
     * 顺势走掉——这不是抢对家牌权，是清自己的小散张，同时让对家继续
     * 握着牌权；硬牌/大牌/结构里的牌一律不碰。 */
    /* fix133（2026-12-29，用户图"对家明知道下家也就是左手ai只剩一张，还打小单牌
     * 也不合理"）：上面 fix113 的"顺手跟小散单"直接 return，绕过了 scorePlay
     * 的全部残局罚分。下家是对手且只剩 ≤2 张（或任一对手 ≤2 张）时，顺手跟
     * 一张小单等于把牌权递给他一张走完——这正是图里左手AI 单 10 头游的成因。
     * 这种局面禁用顺手跟牌，交给正常打分去顶住/过牌。 */
    const nextSeatF = (seat + 1) % 4;
    const nextLeftF = ctx.counts?.[nextSeatF] ?? 27;
    const oppMinF = Math.min(...[oppA, oppB].map(s => ctx.counts?.[s] ?? 27).filter(v => v > 0), 99);
    const dangerFollowSmall = (nextSeatF !== partner && nextLeftF <= 2) || oppMinF <= 2;
    if (!dangerFollowSmall && ctx.lastPlayer === partner && ctx.last?.t === 'single'
        && orderOfRank(ctx.last.rank ?? 0, lv) <= 11
        && (ctx.counts[partner] ?? 27) > 2
        && !(ctx.handsBefore <= 2 && ctx.hand.length < (ctx.counts[partner] ?? 27))) {
      const lastOrd = orderOfRank(ctx.last.rank ?? 0, lv);
      const cheap = plays.filter(p => p.t === 'single' && !isJoker(p.cards[0])
          && !isWildCard(p.cards[0], lv)
          && orderOfRank(p.rank ?? rankOf(p.cards[0]), lv) > lastOrd
          && orderOfRank(p.rank ?? rankOf(p.cards[0]), lv) <= 10
          && breakCost(ctx.struct.cardGroup, p.cards) === 0)
        .sort((a, b) => orderOfRank(a.rank ?? rankOf(a.cards[0]), lv)
          - orderOfRank(b.rank ?? rankOf(b.cards[0]), lv))[0];
      if (cheap) return { ...cheap, why: ['对家出的是小单，顺手走一张不拆结构的小散单，谈不上抢牌权'] };
    }

    /* fix147（喂牌拆解：能接没接 46.2%）：对家剩 3~6 张（冲游窗口）领出的牌，
     * 我能用「零拆结构 + 非王/级牌火力」的便宜牌接住时必须接——四家局里对家
     * 领出后轮到两个对手，被截胡才是最大损失；我接住保证这墩不丢，
     * 还能按喂牌规则领单递回去。接的是散牌不付火力成本，不是抢对家的牌权。 */
    if (ctx.lastPlayer === partner && !dangerFollowSmall) {
      const plFeed = ctx.counts[partner] ?? 27;
      if (plFeed >= 3 && plFeed <= 6 && (ctx.handsBefore ?? 9) > 1) {
        const cheapKeep = plays.filter(p => TIER(p) === 0
            && breakCost(ctx.struct.cardGroup, p.cards) === 0
            && !p.cards.some(c => isJoker(c) || (!isWildCard(c, lv) && rankOf(c) === lv)))
          .sort((a, b) => (powerCost(a, lv) - powerCost(b, lv))
            || (a.cards.length - b.cards.length))[0];
        if (cheapKeep) return {
          ...cheapKeep,
          why: [`对家只剩 ${plFeed} 张在冲游，这墩我用散牌接住防对手截胡——不拆结构不烧大牌，领牌权还在我方手里`],
        };
      }
    }

    // 队友的普通牌：默认一律放行；只有"我比对家更接近走完"才接过来自己冲
    if (ctx.lastPlayer === partner) {
      const partnerLeft = ctx.counts[partner] ?? 27;
      if (partnerLeft <= 2) return null;                    // 他剩 1~2 张，必须让他走
      const myLeft = ctx.hand.length;
      // 手数和张数都更少，才算"我接手更快"；否则抢对家的牌权只会把两个人都拖慢
      if (!(ctx.handsBefore <= 2 && myLeft < partnerLeft)) return null;
    }

    const normal = plays.filter(p => TIER(p) === 0);
    // 炸弹只有"必须拦"的时候才作为候选；压不住又没有非炸选择 → 宁可过，也不乱炸
    // v0.16 放宽两处（用户反馈"老是舍不得用炸弹"）：
    //   ① 反制——桌上本来就是炸弹/同花顺，炸回去收一大把是正当用法；
    //   ② 小炸及时用——4 张炸 + 对手剩 ≤5 张（口诀"小炸及时用，大炸留收官"）。
    // fix104：口诀"四不炸，五要管，六必治"——对手剩 ≤6 张时任何炸（含同花顺/5+张炸）
    // 都该有资格进候选池（教练引擎 brain.js 同口径：实测 oppMin≤6 会用同花顺/炸压）。
    const bombs = plays.filter(p => TIER(p) > 0);
    const counter = !!(ctx.last && TIER(ctx.last) > 0);
    /* fix104：旧版只有小炸口径 `t==='bomb' && len===4 && oppMin<=5` 能进池，导致对手
     * 剩5张领顺子、只有同花顺能压时 100% pass（实测 200/200，教练同场景 100% 同花顺→8）。
     * 现在 ≤6 张一律放开炸候选；是否真开炸交给打分（passScore 仍保持五要管的 <=5）。 */
    const mustContest = oppMin <= 5 || !!ctx.guard?.hard?.length;
    /* fix151：手里有 ≥2 张逢人配、且能用其中至少 1 张配出 4 张炸时，
     * 配炸必须在被禁过（passScore=-999）时一起进候选池——旧版 oppMin>6 且
     * 手牌>6 就把炸弹挡在池外，逼着 AI 把两张逢人配凑"对级牌"去顶对K/对A
     * （截图实测），明明三张5+1张配就是 4 张炸、稳拿牌权还剩一张配可再配
     * 对9/对7。只放开【双配手里用配补成的 4 张炸】：单配贴在天然 8888 上
     * 的 5 张炸不算（probe-v104 S3：天然炸不许乱开/拆）。 */
    const builtWildBomb = ctx.hand.filter(c => isWildCard(c, lv)).length >= 2
      && bombs.some(p => p.t === 'bomb' && p.len === 4
        && p.cards.some(c => isWildCard(c, lv)));
    const canBomb = bombs.length && (counter || oppMin <= 6 || ctx.hand.length <= 6
      || (mustContest && builtWildBomb));
    let pool = normal.length ? normal : (canBomb ? bombs : []);
    if (bombs.length && canBomb && normal.length) pool = [...normal, ...bombs];

    /* 允许"主动过"：对手还没到收尾（>5 张）时，压不住牌权/代价太大的牌不如留着。
     * fix103（2026-12-19）：对手只剩 5 张以内就不给"过"这个选项——口诀"五要管、六必治"。
     * 旧版注释写着五要管、代码却只到 oppMin<=4；对手剩5张领小单时跟牌分数被火力成本
     * 压成负、pass(0分) 稳赢——实测 400/400 全放过，等于把对手一手顺子的牌权白送出去。
     * 修正为 <=5 后实测 pass 率降到 7.8%，干净 A/B 200 局头游 +2.0pp/队伍 +2.5pp。
     * fix104（2026-12-19）：曾试过同 passScore 门槛对到 <=6（六必治），但拆项 A/B 200 局
     * 头游 -0.5~-3.0pp、队伍 -1.0~-2.5pp——强跟六张小牌反而耗大牌，保持 <=5；
     * 六必治由 canBomb 放开炸候选（<=6）+ OPP_TABLE[6] 领出三张来落地。
     * 2026-11-15：手上有炸弹/同花顺等硬牌时也不许过——留炸就是为了抢牌权，
     * 憋着不压（例：手握级牌对55+炸弹5555、桌上对K 却劝过）等于白拿炸。
     * （fix104 起 blocked 红线真正生效：若"压"只能是拆自己的炸，宁可过也不拆。）
     * passScore 可用环境变量微调（基准测试对比用），缺省 0 = 与"压住"同权。
     * fix147（R2 六必治，教学一致性审计 300 局遵守率 68.7%）：违反全集中在
     * oppMin===6（≤5 时 pass 已 -999 不可能违反）。fix104 证明一刀切禁过掉强度
     * （强跟小牌耗大牌，头游 -0.5~-3.0pp），改为「便宜必治」：存在零拆结构、
     * 非王/级牌火力的跟牌时 pass 重罚 -30——对手报六张的领出被他自己赢回去
     * 就是直接冲游线，廉价接住几乎零成本；没有便宜跟牌仍保留战略过牌权。 */
    const cheapFollow6 = oppMin === 6 && ctx.lastPlayer != null
      && (ctx.lastPlayer % 2) !== (seat % 2)
      && plays.some(p => TIER(p) === 0
          && breakCost(ctx.struct.cardGroup, p.cards) === 0
          && !p.cards.some(c => isJoker(c) || (!isWildCard(c, lv) && rankOf(c) === lv)));
    const passOpts = {
      allowPass: true,
      passScore: mustContest ? -999 : (cheapFollow6 ? -30 : PASS_SCORE),
    };

    const best = pick(pool, ctx, passOpts);

    /* fix150（收官错失纠正）：feed-breakdown「能接没接 46.3%」经上下文拆解，
     * 绝大多数是按教义本就该让的牌（队友剩 7+ 不抢牌权、队友剩 ≤2 让头游、
     * 对手还深时拆结构/烧大牌不值）；真正的病灶是收官阶段「零拆非火力普通牌
     * 接住后只剩 ≤2 张、minHands===1（下一手直接收官）」却被火力成本压成负分
     * 而 pass（实测对手领对3、我剩3张握对14，压完剩1张却 -2 vs pass 0）。
     * 只在 best===null（本来已决定过）时兜底纠正，不改任何原本会跟牌的决策；
     * 且必须零拆、不烧王/级牌、对手不处于 ≤3 张（那条已有专门兜底）、
     * 队友剩 ≥3 张（≤2 必须让位给他头游）。 */
    if (!best && ctx.hand.length <= 7 && oppMin > 3
        && !(ctx.lastPlayer === partner && (ctx.counts[partner] ?? 27) <= 2)) {
      const cheapFinish = plays.filter(p => TIER(p) === 0
          && breakCost(ctx.struct.cardGroup, p.cards) === 0
          && !p.cards.some(c => isJoker(c) || (!isWildCard(c, lv) && rankOf(c) === lv))
          && ctx.hand.length - p.cards.length <= 2
          && minHands(ctx.hand.filter(c => !p.cards.includes(c)), lv, { budget: 8 }) === 1)
        .sort((a, b) => powerCost(a, lv) - powerCost(b, lv))[0];
      if (cheapFinish) {
        const left = ctx.hand.length - cheapFinish.cards.length;
        return { ...cheapFinish, why: [`这手零拆接住，我只剩 ${left} 张就是一手硬牌——下一手直接收官；不拆结构也不烧王/级牌`] };
      }
    }

    // 对手只剩 1~3 张：只要能压就压（宁可拆结构/开炸，也别放他走）
    if (oppMin <= 3) {
      // "最小代价"要算上拆牌（v0.13）：同样能压住，先挑不拆结构的——
      // 旧排序只比火力，会把顺子/对子拆了去压一张小单，压住了人也废了
      const cheap = [...plays].sort((a, b) =>
        (TIER(a) - TIER(b))
        || (breakCost(ctx.struct.cardGroup, a.cards) - breakCost(ctx.struct.cardGroup, b.cards))
        || (powerCost(a, lv) - powerCost(b, lv))
        || (a.cards.length - b.cards.length))[0];
      if (cheap) return { ...cheap, why: [`对手只剩 ${oppMin} 张：用最小的代价压住，别放他走完`] };
      return best || null;
    }
    return best || null;
  }

  return {
    seat,
    skill,
    __dbg,   // 诊断出口（test/probe-*）：最近一次 pick 的打分明细
    /** @param ctx { hand, last, lastPlayer, nextSeat, nextCount, counts, totalLeft, history } */
    decide(ctx) {
      const c = ctxOf(ctx);
      /* v0.19（任务 #46）：两家残局·精确穷举——对手手牌 = 全牌堆 − 我手 − 已出牌，
       * 全部公开信息可推 → 真·minimax。
       * v0.19.1（强度实测改守门式）：穷举"最优路线"比启发式更绕（队伍胜率+5pp
       * 但头游率-4.9pp）——改为只做守门：启发式选的动作若已必胜 → 原样保留
       * （保持激进节奏）；启发式动作必败而存在赢路/过牌必胜 → 才改走精确结论。
       * 净效果 = 不改变强局打法、只消灭残局失误。 */
      let heuristic = null;
      /* 2026-11-22（fix36，用户实测"左手AI卡死经常发生"根因）：旧写法直接引用
       * process.env——浏览器里没有 process 对象，AI 手牌 ≤12 张（中残局常态）
       * 时条件求值抛 ReferenceError → decide 崩 → UI 的 aiLoop 定时器断排 →
       * 整局永久卡死。node 测试全绿是因为 node 有 process，浏览器端漏了守卫。 */
      const noExact = typeof process !== 'undefined' && process.env && process.env.GD_NO_EXACT === '1';
      if (c.precise && c.hand.length <= 12 && !noExact) {
        const liveOthers = [0, 1, 2, 3].filter(s => s !== seat && (ctx.counts?.[s] ?? 0) > 0);
        const oppSeat = liveOthers.length === 1 ? liveOthers[0] : null;
        if (oppSeat !== null && oppSeat !== partner) {
          const seenCnt = new Array(196).fill(0);
          for (const h of ctx.history || []) for (const cc of (h.cards || [])) seenCnt[cc]++;
          const oppH = deduceOppHand(c.hand, seenCnt, ctx.counts[oppSeat] ?? 0);
          if (oppH) {
            heuristic = c.isFree ? bestLead(c) : bestFollow(c);
            /* 性能预算（实测 12v12 ~1s / 必败局烧满预算）：模拟对局里一次
             * 700ms 会被 replay/基准测试放大成分钟级——AI 侧收紧到 500ms/6万节点，
             * 算不完就退回启发式；教学 teach() 是单次交互，可给大预算。 */
            const ex = solveEndgameExact({ A: c.hand, O: oppH, last: c.isFree ? null : ctx.last }, lv, { budget: 500, nodeCap: 60000 });
            if (!ex.capped) {
              const sameCards = (a, b) => a.cards.length === b.cards.length && a.cards.every(cc => b.cards.includes(cc));
              const hWin = heuristic ? !!ex.winAfter.find(e => e.win && sameCards(e.mv, heuristic)) : ex.passWin;
              if (hWin) return heuristic;                       // 启发式动作本身必胜——保持原节奏
              if (ex.canWin) {
                if (ex.bestMove) return { ...ex.bestMove, why: [`残局精确穷举（${ex.nodes} 节点）：对手的牌已全部推出——原打法会输，改走这条必胜路线`] };
                return null;                                    // bestPass：跟不动，过牌反而必胜
              }
              return heuristic;                                 // 穷举判死：也按启发式打（尽量拖延等失误）
            }
          }
        }
      }
      return c.isFree ? bestLead(c) : bestFollow(c);
    },
  };
}

export default { createAI, buildMemory, SKILLS, SKILL_CN };

/** 单元测试入口（test-ai-strength.mjs 用）：读牌推断是纯函数，单独可测 */
export const __test = { passMemory, cannotBeatRecorded, analyzeShape, analyzeStruct, breakCost, controlOf, leftoverContestable };
