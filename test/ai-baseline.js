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
  legalPlays, comboText, suitOf, rankOf, isWildCard, isJoker, estimateHands,
} from '../guandan-core.js';
import { minHands } from '../guandan-teach.js';
import { isPartnerHardPlay, endgameRule, PARTNER_TABLE } from '../coach/tactics.js';

const TIER = (c) => c.t === 'saturn' ? 5
  : c.t === 'bomb' ? (c.len >= 6 ? 4 : c.len === 5 ? 2 : 1)
  : c.t === 'tonghua' ? 3 : 0;

export const SKILLS = ['easy', 'normal', 'hard', 'master'];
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

/** 从公开历史统计每张牌已出的数量（只用来算"外面还剩什么"） */
export function buildMemory(history, level) {
  const seen = new Array(196).fill(0);
  for (const h of history) for (const c of h.cards || []) seen[c] = (seen[c] || 0) + 1;
  const left = (rank, myCards) => {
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
    if (g.kind === 'bomb') cost += 10;
    else if (g.kind === 'run') cost += 7;
    else if (g.kind === 'triple') cost += 5;
    else if (g.kind === 'pair') cost += 3;
  }
  return cost;
}

/** 出这手牌的"火力成本"：王/级牌/2/A 都很贵 */
function powerCost(play, level) {
  let p = 0;
  for (const c of play.cards) {
    if (isJoker(c)) { p += 9; continue; }
    const r = rankOf(c);
    if (r === level) p += 7;
    else if (r === 15) p += 6;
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
  if (!need) return false;
  const myOrd = play.rank ?? 0;
  // 王：小王只有大王能压；大王无解
  if (myOrd === 18) return true;
  if (myOrd === 17) return mem.jokerLeft(hand, true) === 0;
  let bigger = 0;
  for (let o = 3; o <= 15; o++) {
    const ord = o === 15 ? 2 : (o === level ? 16 : o);
    if (ord <= myOrd) continue;
    bigger += mem.left(o, hand);
  }
  bigger += mem.jokerLeft(hand, false) + mem.jokerLeft(hand, true);
  return bigger < need;
}

/**
 * 创建 AI
 * @param {number} seat 座位 1/2/3
 * @param {number} level 级牌
 * @param {'easy'|'normal'|'hard'|'master'} skill
 */
export function createAI(seat, level, skill = 'normal') {
  const partner = (seat + 2) % 4;
  const oppA = (seat + 1) % 4, oppB = (seat + 3) % 4;
  const lv = level;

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
    const gain = handsBefore - after;
    let s = 0;
    const why = [];

    // ① 手数下降是硬道理
    s += gain * 34;
    if (rest.length === 0) { s += 900; why.push('这手出完就走完了'); }
    else if (gain > 0) why.push(`手数 ${handsBefore}→${after}`);
    if (gain < 0) { s -= 16; why.push('这手会拆散自己的结构'); }

    // ② 拆结构
    const brk = breakCost(shape.cardGroup, play.cards);
    if (brk) { s -= brk * 10; if (brk >= 5) why.push('为了这手要拆自己的对子/顺子'); }

    // ③ 火力成本：大牌留着打残局
    s -= powerCost(play, lv) * (totalLeft > 12 ? 4 : 1.4);

    // ④ 炸弹纪律（非必要不开炸；但"小炸及时用，大炸留收官"——4 张小炸抢牌权代价可接受，
    //    6 张以上大炸/同花顺是定海神针，重罚；对手第一手顺子值得拦（枪打第一顺））
    if (TIER(play) > 0) {
      // 2026-11-11：已走完（0 张）的对手不参与威胁判断；对手剩 3 张（三张可一手走完）
      // 也算"非炸不可"；炸完剩一手（winNext）直接 +200——炸完领出就上游
      const oppLive = [oppA, oppB].map(s => counts[s] ?? 27).filter(x => x > 0);
      const oppMin = oppLive.length ? Math.min(...oppLive) : 99;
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
        if (play.t === 'bomb' && play.len <= 4 && !ctx.firstShun) why.push('小炸留着抢关键牌权用，别一次就交出去');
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

    // ⑥ 自由领出：先小后大清小牌；有鬼打一张 / 无鬼打一夯；情况不明对子先行
    if (isFree) {
      s += play.cards.length * 3;
      if (['shunzi', 'liandui', 'gangban', 'tonghua'].includes(play.t)) s += 10;
      // 先小后大：小牌先清干净（比较序：2 最小，最该先走；王/级牌最不该领出）
      const mx = Math.max(...play.cards.map(c => {
        const ss = suitOf(c); if (ss >= 4) return 18;
        const r = rankOf(c); return r === lv ? 16 : r === 15 ? 2 : r;
      }));
      if (TIER(play) === 0) s += Math.max(0, 12 - mx) * 1.6;
      // 有鬼打一张（能拿王收回来）/ 无鬼打一夯（三带二快清小牌）
      const hasJoker = hand.some(c => isJoker(c));
      if (hasJoker && play.t === 'single' && TIER(play) === 0) s += 5;
      if (!hasJoker && play.t === 'trio2' && TIER(play) === 0) s += 5;
      // 情况不明对子先行（口诀）：手上有好几对时，先出小对探路
      if (play.t === 'pair' && shape.pairCount >= 2) s += 6;
      // 给对家递牌：对家剩得少、且他常打这个型
      if (counts[partner] > 0 && counts[partner] <= 8 && ctx.pShape === play.t) s += 16;
      // 送牌表：对家快走完时（≤5 张），出送牌表里他能一手接住的型
      const pLeft = counts[partner] ?? 27;
      if (pLeft > 0 && pLeft <= 5 && TIER(play) === 0 && PARTNER_TABLE[pLeft]?.send.includes(play.t)) s += 20;
      // 别给下家递牌
      const nextSeat = (seat + 1) % 4;
      if (nextSeat !== partner && (counts[nextSeat] ?? 27) <= 3 && play.t === 'single') {
        s -= 26; why.push(`下家只剩 ${counts[nextSeat]} 张，出小单等于给他递牌`);
      }
    } else {
      s += 12;                                  // 压住本身就是赚
      if (ctx.control) { s += 18; why.push('外面的牌压不住它，这手能拿住牌权'); }
    }

    // ⑦ 残局表：对手剩几张，这套口诀是硬的（领出才全量适用；压牌是抢牌权，只轻罚）
    //    已走完（0 张）的对手不参与判断（2026-11-11）
    const oppLive = [oppA, oppB].map(s => counts[s] ?? 27).filter(x => x > 0);
    const oppMin = oppLive.length ? Math.min(...oppLive) : 99;
    const rule = endgameRule(oppMin);
    if (rule) {
      if (rule.avoid.includes(play.t)) {
        s -= isFree ? 90 : 10;
        if (isFree) why.push(rule.why);
      } else if (rule.prefer.includes(play.t) && isFree) s += 12;
    }
    if (oppMin <= 3 && !isFree) { s += 20; why.push(`对手只剩 ${oppMin} 张，能压就压`); }

    // ⑧ 难度：easy 会犯傻，normal 轻微抖动，hard/master 不抖
    if (skill === 'easy') s += (Math.random() - 0.5) * 70;
    else if (skill === 'normal') s += (Math.random() - 0.5) * 14;
    return { s, why };
  }

  function ctxOf(ctx) {
    const shape = analyzeShape(ctx.hand, lv);
    const mem = buildMemory(ctx.history, lv);
    const precise = skill === 'master' || skill === 'hard';
    const c = {
      ...ctx, shape, mem,
      isFree: !ctx.last,
      handsBefore: precise ? minHands(ctx.hand, lv, { budget: 10 }) : estimateHands(ctx.hand, lv),
      precise,
      pShape: partnerShape(ctx.history),
      // 枪打第一顺：桌上这手是对手的第一手顺子 → 值得开炸拦截
      firstShun: !!ctx.last && ctx.last.t === 'shunzi'
        && !ctx.history.some(h => h.combo?.t === 'shunzi'),
      control: false,
    };
    return c;
  }

  function pick(cands, ctx) {
    if (!cands.length) return null;
    const scored = cands.map(p => {
      const c2 = { ...ctx, control: controlOf(p, ctx) };
      const { s, why } = scorePlay(p, c2);
      return { p, s, why };
    }).sort((a, b) => b.s - a.s);

    if (skill === 'easy') {
      if (Math.random() < 0.18) return cands[Math.floor(Math.random() * cands.length)];  // 偶尔乱出
      const k = Math.min(3, scored.length);
      return scored[Math.floor(Math.random() * k)].p;
    }
    if (skill === 'normal' && scored.length > 1 && Math.random() < 0.12) return scored[1].p;
    return scored[0].p;
  }

  /** 自由出牌 */
  function bestLead(ctx) {
    const plays = legalPlays(ctx.hand, null, lv);
    if (!plays.length) return null;
    // 手上只剩炸弹/收尾：正常出；否则领出时先不把炸弹摆出来
    const hasOther = plays.some(p => TIER(p) === 0);
    const pool = hasOther && ctx.hand.length > 8 ? plays.filter(p => TIER(p) === 0 || p.cards.length === ctx.hand.length) : plays;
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
    if (winner) return winner;

    // 队友的硬牌（炸/大牌/他的路线）一律不压
    if (ctx.lastPlayer === partner && isPartnerHardPlay(ctx.last, lv)) return null;

    // 队友的普通牌：牌力不吃紧时一律放行；只剩 1~2 张必须让他走
    if (ctx.lastPlayer === partner) {
      const partnerLeft = ctx.counts[partner] ?? 27;
      if (partnerLeft <= 2) return null;
      // 我是收官阶段（≤3 手）才考虑接过来自己走
      if (ctx.handsBefore > 3) return null;
    }

    const normal = plays.filter(p => TIER(p) === 0);
    // 炸弹只有"必须拦"的时候才作为候选；压不住又没有非炸选择 → 宁可过，也不乱炸
    const bombs = plays.filter(p => TIER(p) > 0);
    // 2026-11-11：对手剩 3 张（三张一手走完）也允许开炸拦
    const canBomb = bombs.length && (oppMin <= 3 || ctx.hand.length <= 6);
    let pool = normal.length ? normal : (canBomb ? bombs : []);
    if (bombs.length && canBomb && normal.length) pool = [...normal, ...bombs];

    const best = pick(pool, ctx);

    // 对手只剩 1~3 张：只要能压就压（宁可拆结构/开炸，也别放他走）
    if (oppMin <= 3) {
      const cheap = [...plays].sort((a, b) =>
        (TIER(a) - TIER(b)) || (powerCost(a, lv) - powerCost(b, lv)) || (a.cards.length - b.cards.length))[0];
      return cheap || best || null;
    }
    return best || null;
  }

  return {
    seat,
    skill,
    /** @param ctx { hand, last, lastPlayer, nextSeat, nextCount, counts, totalLeft, history } */
    decide(ctx) {
      const c = ctxOf(ctx);
      return c.isFree ? bestLead(c) : bestFollow(c);
    },
  };
}

export default { createAI, buildMemory, SKILLS, SKILL_CN };
