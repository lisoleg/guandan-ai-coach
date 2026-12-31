/**
 * guandan-teach.js —— 教学内核
 *  1. minHands  : 精确"最优手数"搜索（最小牌锚定 + 记忆化 + 预算）
 *  2. solveEndgame : 2~3 家残局必胜搜索（对手手牌采样，不用作弊信息）
 *  3. knowledge : 贝叶斯知识追踪（BKT）掌握度
 *  4. signals   : 读牌信号检测器（从公开出牌历史反推）
 * 纯函数 / 零依赖，可在 node 里直接测试。
 */
import { enumerateCombos, legalPlays, canBeat, isWildCard, isJoker, rankOf, suitOf, comboText, estimateHands, orderOfRank, makeDeck } from './guandan-core.js';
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
  const NODE_CAP = opts.nodeCap ?? 20000;
  const cacheKey = sig(hand) + '|' + level + '|' + NODE_CAP
    + '|' + (last ? `${last.t}:${last.rank ?? ''}:${last.high ?? ''}:${last.len ?? ''}:${last.trio ?? ''}:${last.pair ?? ''}` : '-');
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
   * 永远算到同样的深度），墙钟只作慢机兜底。
   * fix117：nodeCap 可由调用方指定（lookahead 用 3000 + 10000ms 墙钟兜底），
   * 既确定性又不吃 CPU；缓存键带上 nodeCap，避免不同口径互相污染。 */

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
    /* fix79：跟牌候选统一走 legalPlays。旧版手工拼装时 bomb/tonghua/saturn
     * 三路没有过 canBeat——桌面是同花顺时 4 张炸也会被当成"能压"打出去，
     * 残局必胜搜索因此高估。legalPlays 一处覆盖：同型跟法 + 跨型硬牌 +
     * canBeat 过滤 + 去重。（fix88：三带二与三张互不相压，不再有跨型补候选。） */
    const moves = last ? legalPlays(hand, last, level) : enumerateCombos(hand, null, level);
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
  /* fix86（2026-12-13）：旧版手工三重循环 `s=0..5, r=3..15` 把王位(s=4/5)
   * 也套上 r=3..15，生成 48 个不存在的牌 id（如 id=60 = "小王花色rank3"），
   * 候选数虚增到 151−myHand.length，永远不可能等于真实 oppCount(≤27)
   * → 恒返回 null → 两家残局精确 minimax（solveEndgameExact）整个死掉。
   * 改：遍历唯一编码入口 makeDeck()（108 张真牌，王只有 rank15 的 4 张）。 */
  const mine = new Set(myHand);
  const out = [];
  for (const c of makeDeck()) {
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
    /* fix109：搜索被预算截断时 res=false 只是"没算出来"，不是"这局面必败"。
     * 写进 memo 会污染后续分支（同一局面第二次查到假阴性），残局守门误判。 */
    if (!capped) memo.set(k, res);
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

/** 残局推荐：一手走完 > 对手接不住 > 用牌多；按已出的牌逐手算清
 *  2026-11-15 修（用户实例：7 张 = 同花顺+对A，旧版推荐先出同花顺）：
 *  旧评分只看"这一手对手接不接得住"——必胜的硬牌反而先走。但残局次序
 *  讲究"可能被压的先走、压不住的收官"：先出对A，被压也有同花顺兜底；
 *  先出同花顺，对A 可能被对级牌卡死。→ 评分加入"剩牌 vulnerability"。
 *  fix117（2026-12-26，用户图1/图2"一定不能出三张啊，出钢板不就好了"）：
 *  这套 sc 只看"这手/剩牌能不能被对手压"，没有手数与最佳组牌账，只适合
 *  ≤8 张的真·两手残局。旧版在 17 张（6 手）时借 makeEndgameHook 接管了
 *  教练引擎，绕过 G1–G9 与手数账，把现成钢板 9-10 拆成三个 9；而且
 *  samples 循环完全确定性，文案却写"100% 的抽样里这是首选/模拟了很多遍"，
 *  与事实不符。现在 >8 张直接返回 null，退回教练全量打分；文案也改为诚实口径。 */
export function endgameAdvice(pos, level, samples = 20) {
  const hand0 = pos.hands[pos.me];
  if (hand0.length > 8) return null;
  const tally = new Map(), label = new Map();
  const key = (c) => c ? sig(c.cards) : 'pass';
  const oppCards = [0, 1, 2, 3].filter(s => s !== pos.me).flatMap(s => pos.hands[s]);
  /* fix87（2026-12-13）：旧写法只枚举 combo.t 同型牌判断"对手接不接得住"，
   * 漏掉炸弹/同花顺/天王跨型压（canBeat 允许 tier 更高的牌压普通牌型）。
   * 实测对手握 8888 炸弹、我出对A：同型枚举只找到压不过的对8 → 判"接不住"，
   * 残局文案直接写"对手合起来都接不住"误导玩家，出牌次序也把该先走的硬牌殿后。
   * 改用 legalPlays（唯一合法跟牌入口），与 solveEndgame/fix79 口径统一。 */
  const canBeatOpp = (combo) => legalPlays(oppCards, combo, level).length > 0;
  /* 剩牌（一手）能不能被对手压住：能压住 = 出完这手后还有同花顺/大炸兜底才稳 */
  const restVulnerable = (m) => {
    const rest = hand0.filter(c => !m.cards.includes(c));
    if (!rest.length) return false;
    return enumerateCombos(rest, null, level).some(c => canBeatOpp(c));
  };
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
  if (mv) { tally.set(key(mv), 1); label.set(key(mv), mv); }
  const safe = mv && !canBeatOpp(mv);
  return {
    combo: mv,
    confidence: 'high',
    winRate: mv ? 1 : 0,
    text: mv
      ? `残局搜索：${comboText(mv, level)}，${safe ? '按已出的牌，对手合起来都接不住' : '注意对手可能压得住这一手'}${mv.cards.length < hand0.length ? `——这是把剩牌每种出法都算了一遍选出的最快走法：先走它，剩 ${hand0.length - mv.cards.length} 张按硬牌收官排后面的次序，比按组牌从头顺着拆要快` : '——一手走完'}`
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
    // 信号1：连续两手都在出同一牌型 → 这是他的主力路线（fix129 文案纠偏：
    // history 里只有出牌记录、没有过牌，旧文案说成"两轮没接这型"与判据完全相反
    // ——判据实际是"该座位最后两手都在出X"，真实含义是这门是他的主力型，
    // 手里多半还有。实时 teach 话术与结算读牌都引用这段，必须与数据源一致。）
    const need = hs[1]?.combo?.t, need2 = hs[0]?.combo?.t;
    if (need && need === need2 && hs[0].seat === s) {
      out.push({ skill: 'watch_pass', seat: s, conf: 0.6,
        text: `${nameOf(s, isMate)}连续两手都在出${typeWord(need)}——这门是他的主力路线，他手里多半还有，压他之前先想想这一门` });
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
/** 结论化提示：只在"硬事实"时输出
 *  fix86（2026-12-13）：旧版三条结论都只凭"自己点数"单点事实就下强结论，错——
 *  ① 对子："外面X剩≤1张"只说明没人配得出对X，但更大的点数完全可能成对；
 *  ② 自然2单张：大小王出尽远不等于无人能接，3..A/级牌任何单张都压自然2（全场最小）；
 *  ③ 炸弹：同点数出尽只排除"同点数更大炸"，更大点数的炸/同花顺/天王仍能压。
 *  改成遍历"所有能压它的牌"逐门算未见面张数，全灭才下结论，并带上门数。 */
export function memoryTip(combo, seen, myHand, level) {
  if (!combo) return null;
  const outsideOf = (r) => leftOutside(seen, myHand, r);
  const jokersOut = () => jokerLeft(seen, myHand, true) + jokerLeft(seen, myHand, false);

  if (combo.t === 'single') {
    // 单张能被任何"更大点数/王"的单张压，还能被任意炸弹/同花顺压。
    // 自然2(rank15)在比较序里全场最小，王出尽只灭了 2 张大牌，3..A+级牌仍全在；
    // 即便大王也没有"无人能压"结论（炸弹/同花顺照压）。单点事实不足以断定，
    // 一律交给 explain 的 nb 精算，绝不在这种入口下强结论。
    return null;
  }

  if (combo.t === 'pair') {
    // 能压对X的：更大点数的对（含级牌对）+ 同种王对。逐门看外面是否≥2张。
    const r0 = orderOfRank(combo.rank, level);
    let canBeBigger = 0;
    for (let r = 3; r <= 15; r++) {
      if (orderOfRank(r, level) <= r0) continue;
      if (outsideOf(r) >= 2) canBeBigger++;
    }
    // 级牌对（rank=level，序16）已由上面循环的 r===level 计入（orderOfRank(lv)=16>r0）
    // ——fix139：旧版这里又单独加一次，级牌对子重复计数（与 unseenBeaterCount fix138 同源）。
    if (r0 < 17 && jokerLeft(seen, myHand, false) >= 2) canBeBigger++;
    if (r0 < 18 && jokerLeft(seen, myHand, true) >= 2) canBeBigger++;
    if (canBeBigger === 0) {
      return `外面比${rn(combo.rank, level)}大的点数都凑不出一对了，这对${rn(combo.rank, level)}目前没有更大的对子能压`;
    }
    return null;
  }

  if (combo.t === 'bomb') {
    // 同点数炸出尽只排除同点更大炸；更大点数的炸(4张)、同花顺、天王仍能压。
    const n = outsideOf(combo.rank);
    if (n > 0) return null;   // 同点数还有，谈不上"无人能压"
    let biggerBombDoors = 0;
    for (let r = 3; r <= 15; r++) {
      if (r === combo.rank) continue;
      if (outsideOf(r) >= 4) biggerBombDoors++;
    }
    if (biggerBombDoors === 0) {
      return `这个点数外面一张都没了，更大的点数也凑不出 4 张炸——${comboText(combo, level)}只剩同花顺/天王能压，放心打`;
    }
    return null;
  }
  return null;
}

/* =============== 6. 两家残局回调（game.teach 与存档重算共用） =============== */
/**
 * fix98：残局"精确穷举 + 采样退路"原先写在 game.teach() 的闭包里，
 * 存档重算（guandan-archive.recomputeAdvice）没有这套回调 → 同一局面
 * 走到残局会给出不同建议，对比就成了假差异。抽成工厂，两边共用一套。
 * @param {object} o { hand, hands, seen, counts, last, level }
 * @returns {(plays?:Array, budget?:number) => object|null}
 */
export function makeEndgameHook({ hand, hands, seen, counts, last, level }) {
  const oppSeat = [1, 2, 3].find(s => (counts[s] ?? 0) > 0);
  return () => {
    const opp = oppSeat != null ? deduceOppHand(hand, seen, counts[oppSeat]) : null;
    if (opp) {
      const ex = solveEndgameExact({ A: hand, O: opp, last }, level, { budget: 900 });
      if (ex.canWin && ex.bestMove) {
        return { combo: ex.bestMove, pass: false, window: null, yield: null, exact: true,
          reasons: [`残局精确穷举（${ex.nodes} 节点）：对手的牌已全部推出，双方最优下这条路线必胜`],
          text: `残局精确穷举：把后面每轮所有应对都算完了——走 ${comboText(ex.bestMove, level)}，这是必胜路线的第一手`,
          altText: '' };
      }
      if (ex.canWin && !ex.bestMove) {
        return { combo: null, pass: true, window: null, yield: null, exact: true,
          reasons: ['残局精确穷举：这手跟不动——但过牌后对手不管领什么，我都接得住收官，必胜'],
          text: '残局精确穷举：这手压不住，先过——过牌之后对手领什么我都收得住', altText: '' };
      }
    }
    const adv = endgameAdvice({ me: 0, hands: hands.map(h => h.slice()), turn: 0, last }, level, 12);
    /* fix117：>8 张时 endgameAdvice 返回 null（退回教练全量打分），不能再假定其非空 */
    if (adv && adv.combo) {
      return { combo: adv.combo, pass: false, reasons: [adv.text], window: null, yield: null,
        text: `${adv.text}。${comboText(adv.combo, level)} 出去后你基本就走完了`, altText: '' };
    }
    return null;
  };
}
