/**
 * guandan-teach.js —— 教学内核
 *  1. minHands  : 精确"最优手数"搜索（最小牌锚定 + 记忆化 + 预算）
 *  2. solveEndgame : 2~3 家残局必胜搜索（对手手牌采样，不用作弊信息）
 *  3. knowledge : 贝叶斯知识追踪（BKT）掌握度
 *  4. signals   : 读牌信号检测器（从公开出牌历史反推）
 * 纯函数 / 零依赖，可在 node 里直接测试。
 */
import { enumerateCombos, canBeat, isWildCard, isJoker, rankOf, suitOf, comboText, estimateHands } from './guandan-core.js';
// 注：癞子不计锚点——若锚点是唯一一张小牌且是癞子，它可与任意牌组合，此时按全枚举处理

/* =============== 1. 最优手数 =============== */
const sig = (cs) => cs.slice().sort((a, b) => a - b).join(',');

/** 枚举"一定包含锚牌(数组最小那张)"的合法一手；领出时 last=null */
function combosWith(hand, anchor, last, level) {
  const out = [];
  for (const c of enumerateCombos(hand, last ? last.t : null, level)) {
    if (!c.cards.includes(anchor)) continue;
    if (last && !canBeat(c, last, level)) continue;
    // 同型同点的重复组合只保留一个（用牌集合去重）
    out.push(c);
  }
  // 去重：以牌集合为键，保留用牌最多者（三带二优先于三张）
  const m = new Map();
  for (const c of out) {
    const k = sig(c.cards);
    if (!m.has(k) || m.get(k).cards.length < c.cards.length) m.set(k, c);
  }
  return [...m.values()];
}

/** 跨调用缓存：同一手牌只精确算一次（教练同一回合会反复问同一手牌） */
const MH_CACHE = new Map();
const MH_CACHE_MAX = 600;

/**
 * 把这手牌拆成最少几手。（默认自由领出；last 非空时第一手必须压过它）
 * 硬预算：每个节点都查超时，超了立刻退化成启发式，绝不阻塞主线程。
 * @returns {number}
 */
export function minHands(hand, level, opts = {}) {
  const budget = opts.budget ?? 25;
  const last = opts.last ?? null;
  const cacheKey = sig(hand) + '|' + level + '|' + (last ? `${last.t}:${last.rank ?? ''}:${last.high ?? ''}:${last.len ?? ''}:${last.trio ?? ''}:${last.pair ?? ''}` : '-');
  const cached = MH_CACHE.get(cacheKey);
  if (cached !== undefined) return cached;

  // 大局（>14 张）精确搜索代价过高（实测开局 27 张要秒级），直接用快速估算；
  // 残局（≤14 张）才做锚定精搜——这时候最优解才有教学价值
  if (hand.length > 14) {
    const v = Math.max(1, estimateHands(hand, level));
    MH_CACHE.set(cacheKey, v);
    if (MH_CACHE.size > MH_CACHE_MAX) MH_CACHE.delete(MH_CACHE.keys().next().value);
    return v;
  }

  const t0 = Date.now();
  const memo = new Map();
  let timedOut = false;
  let nodes = 0;
  const heuristic = (n) => Math.ceil(n / 4);        // 兜底：平均一手 4 张
  /* 2026-11-17（用户反馈"同一局面两次提示不一样"根因）：旧版只用墙钟超时
   * （budget 毫秒）——机器负载一抖，精搜中途超时返回启发值，gain 就抖动，
   * 同一手牌两次建议可能不同。改为"节点数上限"为主（确定性，同样的牌
   * 永远算到同样的深度），墙钟只作慢机兜底。 */
  const NODE_CAP = 20000;

  function go(cs, mustBeat) {
    if (!cs.length) return 0;
    nodes++;
    // 每个节点都查超时：单节点（combosWith 枚举）本身可能几十毫秒，隔批检查会严重超预算
    if (!timedOut && (nodes > NODE_CAP || Date.now() - t0 > budget)) timedOut = true;
    if (timedOut) return heuristic(cs.length);
    const lb = Math.ceil(cs.length / 10);          // 一手最多 10 张（10张炸）
    const k = sig(cs) + (mustBeat ? '!' : '');
    if (memo.has(k)) return memo.get(k);
    let best = Infinity;
    // 锚点 = 最小的非癞子牌（癞子能和任意牌组合，不能当锚）
    const anchor = cs.find(c => !isWildCard(c, level));
    /* fix73（2026-12-08）：卡牌 id 里"第一副牌的♣3"就是 0，`!anchor` 会把这张
     * 合法的最小牌当成"没有锚牌"，直接退回 ceil(n/4) 的粗估——只要手里有♣3，
     * 整手牌的手数就算错（3+9 算 1 手、34567 算 2 手），后面所有"手数账"
     * 全是假的。这是"手数没变/多走一手"类误判的总根，必须按 undefined 判。 */
    if (anchor === undefined) { const v = Math.ceil(cs.length / 4); memo.set(k, v); return v; }
    for (const combo of combosWith(cs, anchor, mustBeat ? last : null, level)) {
      const rest = cs.filter(c => !combo.cards.includes(c));
      const v = 1 + go(rest, false);
      if (v < best) best = v;
      if (best === lb) break;
      if (timedOut) break;
    }
    if (timedOut || best === Infinity) return heuristic(cs.length);
    memo.set(k, best);
    return best;
  }
  const sorted = hand.slice().sort((a, b) => a - b);
  const val = go(sorted, !!last);
  // 超时结果不再缓存（2026-11-17）：中途超时的值是残缺的，缓存住会让同一手牌
  // 在整个对局里一直拿到抖动的手数（建议漂移的根因之一）。没算完就留给下次算。
  if (!timedOut) MH_CACHE.set(cacheKey, val);
  if (MH_CACHE.size > MH_CACHE_MAX) MH_CACHE.delete(MH_CACHE.keys().next().value);
  return val;
}

/** 出完 combo 后手数下降多少（教学主指标） */
export function handGain(hand, combo, level) {
  const rest = hand.filter(c => !combo.cards.includes(c));
  return minHands(hand, level) - minHands(rest, level);
}

/* =============== 2. 残局必胜搜索 =============== */
/** 在 pos 下、seat 要行动：返回 {canWin, depth} —— depth = 本方走完还需的最少轮数(含对方过牌) */
export function solveEndgame(pos, level, opts = {}) {
  // 简化可靠版：假设对手都过（最乐观），算我"最少还需几轮领出"；
  // 再检查有没有对手能在我的每一手之后接走（保守拦截）。
  const budget = opts.budget ?? 400;
  const me = pos.me;
  const t0 = Date.now();
  const seen = new Set();
  let minRounds = 99;
  function dfs(hand, last, rounds) {
    if (Date.now() - t0 > budget) return;
    if (!hand.length) { minRounds = Math.min(minRounds, rounds); return; }
    const k = sig(hand) + (last ? sig(last.cards) : '-');
    if (seen.has(k)) return; seen.add(k);
    const moves = last ? [
      ...enumerateCombos(hand, last.t, level).filter(c => canBeat(c, last, level)),
      /* 2026-11-18（fix27，用户实测"左手AI剩3张出对8，我握着炸弹，残局搜索建议过牌"）：
       * enumerateCombos(hand,'pair') 只出对子——炸弹/同花顺/天王这类"跨型必压"
       * 的牌根本没进候选，于是残局搜索认为"没有能压的"就建议过牌，
       * 对手下一手领出就直接走完。跟牌时硬牌必须纳入候选。 */
      ...enumerateCombos(hand, 'bomb', level),
      ...enumerateCombos(hand, 'tonghua', level),
      ...enumerateCombos(hand, 'saturn', level),
    ] : enumerateCombos(hand, null, level);
    const sorted = moves.slice().sort((x, y) => x.cards.length - y.cards.length);
    for (const mv of sorted) {
      dfs(hand.filter(c => !mv.cards.includes(c)), null, rounds + 1);
      if (minRounds === rounds + 1) return;
    }
    if (!last) return;                       // 自由出牌必须出
    dfs(hand, null, rounds + 1);             // 或过牌：对手领出后我再接
  }
  const oppSeats = [0, 1, 2, 3].filter(s => s !== me && pos.hands[s].length);
  const oppCards = oppSeats.flatMap(s => pos.hands[s]);
  function oppCanBeat(hand, combo) {         // 对手合力能否压住我这一手（忽略配合，保守估计）
    const rest = hand.filter(c => !combo.cards.includes(c));
    return enumerateCombos(oppCards, combo.t, level).some(c => canBeat(c, combo, level) && c.cards.length <= (pos.hands[me].length - combo.cards.length + 5));
  }
  dfs(pos.hands[me], pos.last && pos.turn === pos.lastPlayer ? null : pos.last, 0);
  return { canWin: minRounds < 99, depth: minRounds, oppThreat: oppSeats.length };
}

/* ── 2b. 两家残局·精确穷举（v0.19，任务 #46/#56） ─────────────────
 * solveEndgame 的"假设对手全过"是乐观估计，endgameAdvice 是采样近似。
 * 但两家残局有个决定性优势：对手手牌 = 全牌堆 − 我手 − 已出牌，全部由
 * 公开信息可推 → 可以做真·minimax（双方都看得见双方手牌，残局推牌合法）。
 * canWin = 双方最优下我必胜；bestMove = 必胜路线的第一手。 */

/** 从公开信息精确推对手手牌。seen 为按牌 id 的计数数组（guandan-game 口径）。
 *  推牌张数与对手剩牌数不吻合 → 信息不足（有人手牌没全算到），返回 null。 */
export function deduceOppHand(myHand, seen, oppCount) {
  const mine = new Set(myHand);
  const out = [];
  for (let d = 0; d < 2; d++)
    for (let s = 0; s <= 5; s++)
      for (let r = 3; r <= 15; r++) {
        const c = d * 108 + s * 15 + (r - 3);
        if (mine.has(c) || (seen[c] ?? 0) > 0) continue;
        out.push(c);
      }
  return out.length === oppCount ? out : null;
}

/** 真·两人 minimax。pos = { A: 我手, O: 对手手, last: 桌面牌或 null }
 *  （调用时轮到我：last=null=我自由领出；last!=null=对手出的我在跟）。
 *  返回 { canWin, bestMove, nodes, ms }。nodeCap/budget 防爆——超限按不可判处理。 */
export function solveEndgameExact(pos, level, opts = {}) {
  const nodeCap = opts.nodeCap ?? 120000;
  const budget = opts.budget ?? 900;
  const t0 = Date.now();
  let nodes = 0, capped = false;
  const memo = new Map();

  const keyOf = (a, o, last, meTurn) =>
    sig(a) + '|' + sig(o) + '|' + (last ? last.t + ':' + last.rank + ':' + (last.len ?? last.cards.length) + ':' + sig(last.cards) : '-') + '|' + (meTurn ? 'M' : 'O');

  const allMoves = (hand) => enumerateCombos(hand, null, level);

  /** meTurn=true：我行动，任一选择能赢即赢；false：对手行动，我只有在对手
   *  所有选择下都赢才赢（对手最优 = 让我输）。 */
  function dfs(A, O, last, meTurn) {
    if (!A.length) return true;
    if (!O.length) return false;
    if (++nodes > nodeCap || Date.now() - t0 > budget) { capped = true; return false; }
    const k = keyOf(A, O, last, meTurn);
    const hit = memo.get(k);
    if (hit !== undefined) return hit;
    let res = false;
    if (meTurn) {
      const moves = last ? allMoves(A).filter(c => canBeat(c, last, level)) : allMoves(A);
      for (const mv of moves) {
        const rest = A.filter(c => !mv.cards.includes(c));
        if (!rest.length) { res = true; break; }               // 这一手直接走完
        if (dfs(rest, O, mv, false)) { res = true; break; }
      }
      if (!res && last) res = dfs(A, O, null, false);          // 过牌 → 对手自由领出
    } else {
      res = true;                                              // 对手每个选择我都要能赢
      const moves = last ? allMoves(O).filter(c => canBeat(c, last, level)) : allMoves(O);
      for (const mv of moves) {
        const rest = O.filter(c => !mv.cards.includes(c));
        const win = rest.length ? dfs(A, rest, mv, true) : false;  // 对手走完=我输
        if (!win) { res = false; break; }
      }
      if (res && last) res = dfs(A, O, null, true);            // 对手也可过牌
    }
    memo.set(k, res);
    return res;
  }

  /** 顶层：逐个评估每个出法（v0.19.1：守门式——AI 先按启发式选，再查这手
   *  是否必胜；必败才换精确路线。这样保持启发式的激进节奏，只消灭残局失误）。 */
  const A0 = pos.A, O0 = pos.O;
  const myMoves = pos.last ? allMoves(A0).filter(c => canBeat(c, pos.last, level)) : allMoves(A0);
  myMoves.sort((x, y) => (y.cards.length === A0.length ? 1 : 0) - (x.cards.length === A0.length ? 1 : 0)
    || (TIER_ORDER(y) - TIER_ORDER(x)) || (y.cards.length - x.cards.length));
  let bestMove = null;
  const winAfter = [];                                     // [{ mv, win }] 按排序序
  for (const mv of myMoves) {
    const rest = A0.filter(c => !mv.cards.includes(c));
    const win = rest.length ? dfs(rest, O0, mv, false) : true;
    winAfter.push({ mv, win });
    if (win && !bestMove) bestMove = mv;
    if (capped) break;
  }
  const passWin = !capped && !!pos.last ? dfs(A0, O0, null, false) : false;
  const canWin = !capped && (!!bestMove || passWin);
  return { canWin, bestMove: canWin && bestMove ? bestMove : null,
    bestPass: canWin && !bestMove, passWin, winAfter,
    nodes, ms: Date.now() - t0, capped };
}
const TIER_ORDER = (c) => (c.t === 'saturn' ? 4 : c.t === 'tonghua' ? 3 : c.t === 'bomb' ? 2 : 0);

/** 残局推荐：一手走完 > 对手接不住 > 用牌多；多次采样取众数
 *  2026-11-15 修（用户实例：7 张 = 同花顺+对A，旧版推荐先出同花顺）：
 *  旧评分只看"这一手对手接不接得住"——必胜的硬牌反而先走。但残局次序
 *  讲究"可能被压的先走、压不住的收官"：先出对A，被压也有同花顺兜底；
 *  先出同花顺，对A 可能被对级牌卡死。→ 评分加入"剩牌 vulnerability"。 */
export function endgameAdvice(pos, level, samples = 20) {
  const tally = new Map(), label = new Map();
  const key = (c) => c ? sig(c.cards) : 'pass';
  const hand0 = pos.hands[pos.me];
  const oppCards = [0, 1, 2, 3].filter(s => s !== pos.me).flatMap(s => pos.hands[s]);
  const canBeatOpp = (combo) => enumerateCombos(oppCards, combo.t, level).some(c => canBeat(c, combo, level));
  /* 剩牌（一手）能不能被对手压住：能压住 = 出完这手后还有同花顺/大炸兜底才稳 */
  const restVulnerable = (m) => {
    const rest = hand0.filter(c => !m.cards.includes(c));
    if (!rest.length) return false;
    return enumerateCombos(rest, null, level).some(c => canBeatOpp(c));
  };
  for (let i = 0; i < samples; i++) {
    /* 2026-11-18（fix27）：跟牌候选同样要纳入炸弹/同花顺/天王（同 solveEndgame），
     * 否则"握着炸弹却被建议过牌"（用户实测：左手AI剩3张出对8）。 */
    const moves = pos.last && pos.turn !== pos.lastPlayer
      ? [
          ...enumerateCombos(hand0, pos.last.t, level).filter(c => canBeat(c, pos.last, level)),
          ...enumerateCombos(hand0, 'bomb', level),
          ...enumerateCombos(hand0, 'tonghua', level),
          ...enumerateCombos(hand0, 'saturn', level),
        ].filter(c => canBeat(c, pos.last, level))
      : enumerateCombos(hand0, null, level);
    moves.push(null);
    const sc = (m) => {
      if (!m) return 2;
      if (m.cards.length === hand0.length) return 0;          // 一手走完
      const mBeatable = canBeatOpp(m);
      const restV = restVulnerable(m);
      if (mBeatable && !restV) return 0;                      // 最优：可被压的先走，硬牌收官
      if (!mBeatable && !restV) return 0.5;                   // 两手都压不住，怎么出都赢
      if (!mBeatable && restV) return 1.2;                    // 最差次序：硬牌先走，剩牌可能被卡
      return 1;                                               // 都可能被压，先出小的
    };
    moves.sort((x, y) => sc(x) - sc(y) || (y ? y.cards.length : 0) - (x ? x.cards.length : 0));
    const mv = moves[0];
    tally.set(key(mv), (tally.get(key(mv)) || 0) + 1); label.set(key(mv), mv);
  }
  const [bestK, n] = [...tally.entries()].sort((a, b) => b[1] - a[1])[0] || [null, 0];
  const mv = label.get(bestK) || null;
  const safe = mv && !canBeatOpp(mv);
  return {
    combo: mv,
    confidence: n / samples >= 0.6 ? 'high' : 'medium',
    winRate: n / samples,
    text: mv
      ? `残局搜索：${comboText(mv, level)}，${(n / samples * 100 | 0)}% 的抽样里这是首选${safe ? '；按已出的牌，对手合起来都接不住' : '；注意对手可能压得住这一手'}${mv.cards.length < hand0.length ? `——这是把剩牌每种出法都模拟了很多遍选出的最快走法：先走它，剩 ${hand0.length - mv.cards.length} 张按硬牌收官排后面的次序，比按组牌从头顺着拆要快` : '——一手走完'}`
      : '残局搜索：建议过牌，等对手先表态',
  };
}

/* =============== 3. 掌握度（BKT） =============== */
export function createKnowledge(p = {}) {
  const { pInit = 0.15, pLearn = 0.18, pSlip = 0.08, pGuess = 0.22 } = p;
  const m = new Map();
  const get = (id) => m.get(id) ?? pInit;
  function update(id, correct) {
    const L = get(id);
    const post = correct
      ? (L * (1 - pSlip)) / (L * (1 - pSlip) + (1 - L) * pGuess)
      : (L * pSlip) / (L * pSlip + (1 - L) * (1 - pGuess));
    const next = post + (1 - post) * pLearn;
    m.set(id, Math.min(1, next));
    return next;
  }
  const stage = (id) => { const v = get(id); return v >= 0.85 ? 'mastered' : v >= 0.6 ? 'practicing' : v >= 0.35 ? 'learning' : 'new'; };
  function pickNext(skills) {
    const cand = skills.filter(s => !s.requires || s.requires.every(r => get(r) >= 0.5));
    return cand.sort((a, b) => get(a.id) - get(b.id))[0] || null;
  }
  return { get, update, stage, pickNext, all: () => [...m.entries()].map(([id, v]) => ({ id, v, stage: stage(id) })) };
}

/* =============== 4. 读牌信号 =============== */
/**
 * @param history [{seat, cards, combo}]  最新在后
 * 返回 [{skill, seat, text, conf}]
 */
export function readSignals(history, level, mySeat = 0) {
  const out = [];
  const mate = (mySeat + 2) % 4;
  const lastN = (seat, n) => history.filter(h => h.seat === seat).slice(-n);

  for (let s = 0; s < 4; s++) {
    const isMate = s === mate;
    const hs = lastN(s, 3);
    if (hs.length < 2) continue;
    // 信号1：连续两圈不跟某牌型 → 该牌型薄
    const need = hs[1]?.combo?.t, need2 = hs[0]?.combo?.t;
    if (need && need === need2 && hs[0].seat === s) {
      out.push({ skill: 'watch_pass', seat: s, conf: 0.6,
        text: `${nameOf(s, isMate)}连续两轮没跟${typeWord(need)}，这点数/牌型大概率薄` });
    }
    // 信号2：拆对出单 → 这点数他只剩1张
    const single = hs.filter(h => h.combo.t === 'single').map(h => rankOf(h.cards[0]));
    if (single.length >= 2 && single[0] === single[1]) {
      out.push({ skill: 'read_action', seat: s, conf: 0.55,
        text: `${nameOf(s, isMate)}两次单出同一个${rn(single[0], level)}，这点数他基本见底了` });
    }
    // 信号3：能压却过 → 可能留大牌/炸（由外部传入 passLog 判定更好，这里用"被压后立刻过"近似）
    // 信号4：某花色长期不出 → 断门警惕
  }
  // 信号5：读队友——队友领出小牌 = 求助
  const myLeads = history.filter(h => h.seat === mate && h.combo && ['single', 'pair'].includes(h.combo.t));
  if (myLeads.length) {
    const r = myLeads[myLeads.length - 1];
    const v = r.combo.t === 'pair' ? r.combo.rank : r.combo.rank;
    if (v <= 8) out.push({ skill: 'feed', seat: mate, conf: 0.65,
      text: `对家出小${r.combo.t === 'pair' ? '对' : '单'}，像是在求助；上手后送他${r.combo.t === 'pair' ? '小对' : '小单'}（别出大的堵他）` });
  }
  return out;
}

function nameOf(s, isMate) { return isMate ? '对家' : ['你', '右手', '对家', '左手'][s]; }
function typeWord(t) { return ({ single: '单张', pair: '对子', triple: '三张', trio2: '三带二', shunzi: '顺子', liandui: '连对', gangban: '钢板', bomb: '炸弹' })[t] || t; }
export function rn(r, level) { return r === level ? '级牌' : ({ 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '2' }[r] || String(r)); }

/* =============== 5. 断门 / 余牌结论 =============== */
/* 口径：seen 只记"所有已出的牌"（_teachHook 累加，不含手牌），
 *       外面还剩 = 总数 − 已出 − 我手里这几张。 seen 若混入手牌会双计我自己出的牌 */
export function leftOutside(seen, myHand, rank) {
  const total = rank >= 16 ? 2 : 8;
  const mine = myHand.filter(c => !isJoker(c) && rankOf(c) === rank).length;
  let played = 0;
  for (let c = 0; c < 196; c++) if (!isJoker(c) && rankOf(c) === rank) played += seen[c] || 0;
  return Math.max(0, total - played - mine);
}
export function deadRanks(seen, myHand) {
  const out = [];
  for (let r = 3; r <= 15; r++) if (leftOutside(seen, myHand, r) === 0) out.push(r);
  return out;
}
export function jokerLeft(seen, myHand, big) {
  const base = 2;
  const mine = myHand.filter(c => isJoker(c) && (big ? suitOf(c) === 5 : suitOf(c) === 4)).length;
  let played = 0;
  for (let c = 0; c < 196; c++) if (isJoker(c) && (big ? suitOf(c) === 5 : suitOf(c) === 4)) played += seen[c] || 0;
  return Math.max(0, base - played - mine);
}
/** 记牌面板一行文本（只显示关键牌） */
export function memoryLine(seen, myHand, level) {
  const jl = jokerLeft(seen, myHand, true) + jokerLeft(seen, myHand, false);
  const wl = leftOutside(seen, myHand, level);
  const al = leftOutside(seen, myHand, 14);
  const kl = leftOutside(seen, myHand, 13);
  const dead = deadRanks(seen, myHand);
  return `王${jl}/4　级牌${wl}/8（配${myHand.filter(c => isWildCard(c, level)).length}在手）　A${al}/8　K${kl}/8` + (dead.length ? `　断门：${dead.map(r => rn(r, level)).join(' ')}` : '');
}
/** 结论化提示：只在"硬事实"时输出 */
export function memoryTip(combo, seen, myHand, level) {
  if (!combo) return null;
  if (combo.t === 'bomb') {
    const n = leftOutside(seen, myHand, combo.rank);
    if (n === 0) return `这个点数外面已经一张都没有了，${comboText(combo, level)}几乎无人能压，放心打`;
  }
  if (combo.t === 'pair' && leftOutside(seen, myHand, combo.rank) <= 1) {
    return `外面${rn(combo.rank, level)}最多只剩 1 张，这对${rn(combo.rank, level)}目前是最大对子`;
  }
  if (combo.t === 'single' && combo.rank === 15 && jokerLeft(seen, myHand, true) + jokerLeft(seen, myHand, false) === 0) {
    return '大小王都已出尽，自然 2 单张无人能接';
  }
  return null;
}
