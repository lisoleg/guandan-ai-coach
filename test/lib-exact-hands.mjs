/**
 * lib-exact-hands.mjs —— 真·精确手数（子集 DP），供审计脚本复用
 * ============================================================================
 * f(mask) = 1 + min{ f(mask \ sub) : sub ⊆ mask 且 sub 是某合法牌型 }
 *
 * 【fix89 两处方法论坑，都是"审计器自己错"而不是引擎错】
 *  ① enumerateCombos 对同一 rank 只用"前面的天然牌"（333 只产出 ♣4+♥4，
 *     不产出 ♥4+♥4）。可这两张等价强度、却影响剩余手牌 → 子集 DP 会漏拆法。
 *  ② 两张癞子/两副同种牌同理。
 * 处理：模式按 **rank 计数**（同花顺额外带花色约束）描述，转移时在 mask 内
 * 任意取等价的天然牌/癞子/王，把等价解全部展开。
 */
import { enumerateCombos, rankOf, suitOf, isJoker, isWildCard } from '../guandan-core.js';

/** 把 combo 化成 {nat:[[rank,cnt]], w, sj, bj, suit} 模式 */
function patternOf(combo, hand, level) {
  const nat = new Map(); let w = 0, sj = 0, bj = 0, suit = null;
  const suits = new Set();
  for (const card of combo.cards) {
    if (!hand.includes(card)) return null;
    if (isWildCard(card, level)) { w++; continue; }
    const s = suitOf(card);
    if (s === 4) { sj++; continue; }
    if (s === 5) { bj++; continue; }
    suits.add(s);
    const r = rankOf(card); nat.set(r, (nat.get(r) || 0) + 1);
  }
  if (combo.t === 'tonghua') {
    if (suits.size !== 1) return null;     // 同花顺必须同花（癞子不计花色）
    suit = [...suits][0];
  }
  const list = [...nat.entries()].sort((a, b) => a[0] - b[0]);
  const key = `${combo.t}|${list.map(([r, v]) => r + 'x' + v).join(',')}|w${w}|s${sj}|b${bj}|f${suit ?? '-'}`;
  return { key, nat: list, w, sj, bj, suit };
}

function patternsOf(hand, level) {
  const pats = new Map();
  for (const c of enumerateCombos(hand, null, level)) {
    const p = patternOf(c, hand, level);
    if (p && !pats.has(p.key)) pats.set(p.key, p);
  }
  return [...pats.values()];
}

/** 从 bits 中选 cnt 个的全部组合结果（掩码） */
function choose(bits, cnt) {
  const out = [];
  const rec = (start, left, m) => {
    if (left === 0) { out.push(m); return; }
    for (let i = start; i <= bits.length - left; i++) rec(i + 1, left - 1, m | (1 << bits[i]));
  };
  rec(0, cnt, 0);
  return out;
}

/** 在 mask 内展开该模式的所有等价子掩码 */
function variantsOf(pat, hand, mask, ctx) {
  // ctx: 预计算的 per-rank 位列表 / 癞子位 / 王位
  const groups = [];
  for (const [r, cnt] of pat.nat) {
    const bits = (pat.suit === null ? ctx.byRank[r] : ctx.byRankSuit[r][pat.suit]) || [];
    const avail = bits.filter(i => (mask >> i) & 1);
    if (avail.length < cnt) return [];
    groups.push({ bits: avail, cnt });
  }
  if (pat.w > 0) {
    const avail = ctx.wild.filter(i => (mask >> i) & 1);
    if (avail.length < pat.w) return [];
    groups.push({ bits: avail, cnt: pat.w });
  }
  if (pat.sj > 0) {
    const avail = ctx.sj.filter(i => (mask >> i) & 1);
    if (avail.length < pat.sj) return [];
    groups.push({ bits: avail, cnt: pat.sj });
  }
  if (pat.bj > 0) {
    const avail = ctx.bj.filter(i => (mask >> i) & 1);
    if (avail.length < pat.bj) return [];
    groups.push({ bits: avail, cnt: pat.bj });
  }
  // 笛卡尔积
  let acc = [0];
  for (const g of groups) {
    const picks = choose(g.bits, g.cnt);
    const next = [];
    for (const a of acc) for (const p of picks) if (!(a & p)) next.push(a | p);
    acc = next;
    if (acc.length > 4096) break;          // 防爆（等价牌最多 2 副，正常远小于此）
  }
  return acc;
}

function buildCtx(hand, level) {
  const byRank = {}, byRankSuit = {}, wild = [], sj = [], bj = [];
  for (let i = 0; i < hand.length; i++) {
    const c = hand[i], r = rankOf(c), s = suitOf(c);
    if (isWildCard(c, level)) { wild.push(i); continue; }
    if (s === 4) { sj.push(i); continue; }
    if (s === 5) { bj.push(i); continue; }
    (byRank[r] ||= []).push(i);
    (byRankSuit[r] ||= [[], [], [], []])[s].push(i);
  }
  return { byRank, byRankSuit, wild, sj, bj };
}

export function exactHands(hand, level) {
  const n = hand.length;
  if (!n) return 0;
  const pats = patternsOf(hand, level);
  const ctx = buildCtx(hand, level);
  const f = new Int16Array(1 << n).fill(999);
  f[0] = 0;
  for (let mask = 1; mask < (1 << n); mask++) {
    let best = 999;
    for (const pat of pats) {
      for (const sub of variantsOf(pat, hand, mask, ctx)) {
        const v = f[mask ^ sub] + 1;
        if (v < best) best = v;
      }
    }
    if (best === 999) { const low = mask & -mask; best = f[mask ^ low] + 1; }
    f[mask] = best;
  }
  return f[(1 << n) - 1];
}

/** 顺带返回一条最优拆法（id 列表），便于人看 */
export function exactPlan(hand, level) {
  const n = hand.length;
  const pats = patternsOf(hand, level);
  const ctx = buildCtx(hand, level);
  const f = new Int16Array(1 << n).fill(999), from = new Int16Array(1 << n).fill(-1);
  f[0] = 0;
  for (let mask = 1; mask < (1 << n); mask++) {
    for (const pat of pats) {
      for (const sub of variantsOf(pat, hand, mask, ctx)) {
        const v = f[mask ^ sub] + 1;
        if (v < f[mask]) { f[mask] = v; from[mask] = sub; }
      }
    }
    if (f[mask] === 999) { const low = mask & -mask; f[mask] = f[mask ^ low] + 1; from[mask] = low; }
  }
  const plan = []; let mask = (1 << n) - 1;
  while (mask) { const sub = from[mask]; if (sub < 0) break; plan.push(hand.filter((_, i) => (sub >> i) & 1)); mask ^= sub; }
  return { hands: f[(1 << n) - 1], plan };
}
