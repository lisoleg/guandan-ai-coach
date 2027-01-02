/**
 * coach/pimc.js —— fix153：结果真值采样搜索（PIMC）——确定性蒙特卡洛牌局推演
 * ---------------------------------------------------------------------------
 * 为什么要有这个模块（fix152 证伪结论的下一步）：
 *   400+ 条条件特判 + 线性特征账（coach/value.js）是在拟合「现役 AI 怎么选」，
 *   不是「怎么走能赢」。fix152 三组 200 局判决显示：把特判压成 ~20 维线性权重
 *   只能到 30.5% 头游（落后 15.5pp），叠加通用层亦无收益。要真涨水平，判据必须
 *   从「像不像老师」换成「结果真不真」——本模块就是把候选出法放进真实牌局里
 *   走到底，用胜负（头游归属）当判据。
 *
 * 做法（不作弊，只用公开信息）：
 *   1. 未知牌池 = 全牌堆 − 我的手牌 − 已经打出去的牌（history.cards）；
 *      按各家剩余张数（counts）随机发给还活着的其他三家，采样 S 个世界。
 *      牌池张数与公开计数对不上（进贡退贡等特殊状态）→ 直接放弃，不猜。
 *   2. 每个世界用「贪心铺牌」把整局推演到有人走完：领出挑最长普通牌型、
 *      跟牌挑最小够压的普通牌、同伴是当前最大就过、能一手走完就走。
 *      推演策略故意很笨（不查表、不搜索），所以分数反映的是【牌力与牌权
 *      的真结果】，而不是另一个打分模型的偏好。
 *   3. 候选（含"过"）在同一个世界集合里比较胜率，差值就是结果真值差。
 *
 * 全确定性（mulberry32 种子由局面哈希导出）：同局面两次调用结果一致，
 * 探针/回归可复现。所有循环都有硬上限，不阻塞主线程。
 */
import { makeDeck, legalPlays, comboRankValue } from '../guandan-core.js';

const TIER = (c) => c.t === 'saturn' ? 4 : c.t === 'tonghua' ? 3 : c.t === 'bomb' ? 2 : 0;

/** 确定性随机数（mulberry32） */
export function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/** 局面指纹 → 32 位种子（同一局面可复现） */
export function stateSeed(hand, counts, history, seat) {
  let h = 2166136261 >>> 0;
  const mix = (x) => { h ^= (x | 0); h = Math.imul(h, 16777619) >>> 0; };
  for (const c of hand) mix(c + 1);
  for (const v of counts || []) mix(v + 7);
  mix(seat + 3);
  for (const e of history || []) for (const c of (e.cards || [])) mix(c + 11);
  return h >>> 0;
}

/** 未知牌池：全牌堆 − 我手 − 已出牌；按 counts 校验是否能完全分配 */
export function hiddenPool(hand, counts, history, seat) {
  const seen = new Set();
  for (const e of history || []) for (const c of (e.cards || [])) seen.add(c);
  const mine = new Set(hand);
  const pool = makeDeck().filter(c => !mine.has(c) && !seen.has(c));
  const live = [0, 1, 2, 3].filter(s => s !== seat && (counts?.[s] ?? 0) > 0);
  let need = 0;
  for (const s of live) need += (counts[s] || 0);
  return { pool, live, need, ok: pool.length === need };
}

/** 采样 S 个世界：每个世界是 [seat0..seat3] 的隐藏手牌（我的座位位为 null，由调用方填）
 *  牌池张数与公开计数对不上（退贡等）→ 返回空数组，调用方放弃 PIMC。 */
export function dealWorlds(hand, counts, history, seat, { samples = 16, seed = 1 } = {}) {
  const info = hiddenPool(hand, counts, history, seat);
  if (!info.ok || !info.live.length) return { worlds: [], info };
  const rnd = mulberry32(seed >>> 0);
  const worlds = [];
  for (let k = 0; k < samples; k++) {
    const arr = info.pool.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    const hands = [null, null, null, null];
    let p = 0;
    for (const s of info.live) {
      const n = counts[s] || 0;
      hands[s] = arr.slice(p, p + n);
      p += n;
    }
    worlds.push(hands);
  }
  return { worlds, info };
}

const nextAlive = (cnt, from) => {
  for (let i = 1; i <= 4; i++) { const s = (from + i) % 4; if ((cnt[s] ?? 0) > 0) return s; }
  return from;
};

/** 推演策略：领出挑最长普通牌型（同长挑最小），跟牌挑最小够压的普通牌，
 *  同伴是当前最大就过（除非能一手走完），只剩炸弹时对手快走完才炸。 */
function pickLead(hand, level) {
  const cs = legalPlays(hand, null, level);
  if (!cs.length) return null;
  const fin = cs.find(c => c.cards.length === hand.length);
  if (fin) return fin;
  const normal = cs.filter(c => TIER(c) === 0);
  const pool = normal.length ? normal : cs;
  pool.sort((a, b) => (b.cards.length - a.cards.length)
    || (comboRankValue(a, level) - comboRankValue(b, level)));
  return pool[0];
}

function pickFollow(hand, last, level, partnerTop, oppMin) {
  const cs = legalPlays(hand, last, level);
  if (!cs.length) return null;
  const fin = cs.find(c => c.cards.length === hand.length);
  if (fin) return fin;
  if (partnerTop) return null;                      // 同伴最大，让它领
  const normal = cs.filter(c => TIER(c) === 0);
  const bombs = cs.filter(c => TIER(c) > 0);
  const useBomb = !normal.length && bombs.length && (oppMin <= 4 || hand.length <= 5);
  const pool = normal.length ? normal : (useBomb ? bombs : []);
  if (!pool.length) return null;
  pool.sort((a, b) => (comboRankValue(a, level) - comboRankValue(b, level))
    || (b.cards.length - a.cards.length));
  return pool[0];
}

/**
 * 从一个局面推演到有人走完。返回 1 表示 myTeam（seat%2）头游，0 表示对手头游。
 * hands: [4] 数组（已扣掉候选牌）；turn: 下一个行动座位；last/leader：桌面当前最大牌与其主人。
 */
/** 单个座位的贪心选牌（模拟推演与策略强度自检共用）。返回 combo 或 null（过）。 */
export function greedyMove({ hand, last, lastPlayer, seat, counts, level }) {
  if (!hand.length) return null;
  if (!last) return pickLead(hand, level);
  const partnerTop = lastPlayer != null && (lastPlayer % 2) === (seat % 2);
  if (partnerTop) return pickFollow(hand, last, level, true, 99);
  const liveOpp = [0, 1, 2, 3].filter(s => (s % 2) !== (seat % 2) && (counts?.[s] ?? 0) > 0);
  const oppMin = liveOpp.length ? Math.min(...liveOpp.map(s => counts[s])) : 99;
  return pickFollow(hand, last, level, false, oppMin);
}

export function simulate({ hands, turn, last, leader, level, myTeam }) {
  const H = hands.map(h => (h ? h.slice() : []));
  const cnt = () => [H[0].length, H[1].length, H[2].length, H[3].length];
  let c = cnt();
  if (c[turn] === 0) turn = nextAlive(c, turn);
  let lastP = last || null;
  let leaderSeat = leader;
  const passed = new Set();
  let guard = 0;
  while (guard++ < 800) {
    const hand = H[turn];
    if (!hand.length) { turn = nextAlive(cnt(), turn); if (!H[turn].length) break; continue; }
    const cc = cnt();
    const mv = greedyMove({ hand, last: lastP, lastPlayer: lastP ? leaderSeat : null, seat: turn, counts: cc, level });
    if (mv) {
      const used = new Set(mv.cards);
      H[turn] = hand.filter(x => !used.has(x));
      if (!H[turn].length) return (turn % 2 === myTeam) ? 1 : 0;
      lastP = mv; leaderSeat = turn; passed.clear();
      turn = nextAlive(cnt(), turn);
    } else {
      passed.add(turn);
      const others = [0, 1, 2, 3].filter(s => s !== leaderSeat && H[s].length > 0);
      if (others.every(s => passed.has(s))) {
        lastP = null; passed.clear();
        turn = (H[leaderSeat] && H[leaderSeat].length) ? leaderSeat : nextAlive(cnt(), leaderSeat);
      } else {
        turn = nextAlive(cnt(), turn);
      }
    }
  }
  return 0; // 超步数兜底（极罕见）
}

/**
 * PIMC 候选评估。
 * @param {object} p { hand, ctx, level, seat, cands, samples, maxPlies }
 *   cands: [{ play }]，play=null 表示"过"。
 * @returns {number[]} 每个候选的胜率（0~1，S 个世界的平均）
 */
export function pimcWinRates({ hand, ctx, level, seat, cands, samples = 16, seed }) {
  const counts = ctx.counts || [27, 27, 27, 27];
  const sd = (seed ?? stateSeed(hand, counts, ctx.history, seat)) >>> 0;
  const { worlds } = dealWorlds(hand, counts, ctx.history, seat, { samples, seed: sd });
  if (!worlds.length) return null;
  const myTeam = seat % 2;
  const myRest = (p) => (p && p.cards ? hand.filter(c => !p.cards.includes(c)) : hand.slice());
  const out = [];
  for (const cand of cands) {
    let win = 0;
    const rest = myRest(cand.play);
    if (!rest.length) { out.push(1); continue; }
    const afterCounts = [0, 1, 2, 3].map(s => s === seat ? rest.length : (counts[s] ?? 0));
    const turn = nextAlive(afterCounts, seat);
    for (const w of worlds) {
      const hands = w.map((h, s) => s === seat ? rest : h);
      const last = cand.play ? cand.play : (ctx.last || null);
      const leader = cand.play ? seat : (ctx.lastPlayer ?? seat);
      win += simulate({ hands, turn, last, leader, level, myTeam });
    }
    out.push(win / worlds.length);
  }
  return out;
}
