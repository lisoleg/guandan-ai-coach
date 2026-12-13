/**
 * audit-enum-v89.mjs —— 枚举完备性/正确性暴力审计（不纳入 gate，先出结论）
 * ============================================================================
 * 思路：不信任 enumerateCombos 自身，写一份"独立牌型判定器"(legalOf)：
 *   给定任意一组实体牌，穷举出它**能构成的所有牌型解释**（含癞子补位、A2345/23456、
 *   AA2233/223344、AAA222/222333、王对）。然后对每一手随机牌的所有子集：
 *     A. 完备性：独立器认为合法的解释，enumerateCombos 必须能枚举出同一组牌；
 *     B. 正确性：enumerateCombos 产出的每一组牌，独立器必须认可其解释合法。
 * 任何 A/B 违反即真 bug（A = AI 看不见这手，B = AI 会打非法牌）。
 * 用法：node test/audit-enum-v89.mjs [手数]
 */
import { makeDeck, enumerateCombos, rankOf, suitOf, isJoker, isWildCard, comboText } from '../guandan-core.js';

const N_HANDS = Number(process.argv[2] || 120);
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/* ───────────────────────── 独立牌型判定器 ───────────────────────── */
const RUNS5 = [];
for (let hi = 7; hi <= 14; hi++) RUNS5.push([hi - 4, hi - 3, hi - 2, hi - 1, hi]);
RUNS5.push([14, 15, 3, 4, 5]);   // A2345
RUNS5.push([15, 3, 4, 5, 6]);    // 23456
const LIAN3 = [];
for (let lo = 3; lo <= 12; lo++) LIAN3.push([lo, lo + 1, lo + 2]);
LIAN3.push([14, 15, 3]);         // AA2233
LIAN3.push([15, 3, 4]);          // 223344
const GANG2 = [];
for (let lo = 3; lo <= 13; lo++) GANG2.push([lo, lo + 1]);
GANG2.push([14, 15]);            // AAA222
GANG2.push([15, 3]);             // 222333

/** 能不能用 perRank 的天然张数 + wild 张数，恰好凑出 seq 各点 need 张 */
function canFill(perRank, wild, seq, need) {
  let miss = 0;
  for (const r of seq) miss += Math.max(0, need - (perRank[r] || 0));
  // 该序列以外的天然牌会剩余 → 不合法（整手牌必须全部用上）
  return miss === wild;
}
function exactSeq(perRank, wild, seq, need) {
  let miss = 0, used = 0;
  for (const r of seq) {
    const have = perRank[r] || 0;
    if (have > need) return false;      // 多出来的同点牌没处放
    used += have; miss += need - have;
  }
  const total = Object.values(perRank).reduce((a, b) => a + b, 0);
  return used === total && miss === wild;
}

/** 返回该组牌所有合法解释：[{t, high?/rank?/trio?/pair?/len?}] */
export function legalOf(cards, level) {
  const out = [];
  const n = cards.length;
  const wilds = cards.filter(c => isWildCard(c, level));
  const jok = cards.filter(c => isJoker(c) && !isWildCard(c, level));
  const nat = cards.filter(c => !isJoker(c) && !isWildCard(c, level));
  const w = wilds.length;
  const perRank = {}; for (const c of nat) perRank[rankOf(c)] = (perRank[rankOf(c)] || 0) + 1;
  const ranks = Object.keys(perRank).map(Number);
  const natRanks = ranks.length;
  const sj = jok.filter(c => suitOf(c) === 4).length, bj = jok.filter(c => suitOf(c) === 5).length;

  if (n === 1) out.push({ t: 'single' });

  if (n === 2) {
    if (nat.length === 2 && natRanks === 1) out.push({ t: 'pair', rank: ranks[0] });
    if (nat.length === 1 && w === 1) out.push({ t: 'pair', rank: ranks[0] });
    if (w === 2) out.push({ t: 'pair', rank: 'any' });
    if (jok.length === 2 && sj === 2) out.push({ t: 'pair', rank: 17 });
    if (jok.length === 2 && bj === 2) out.push({ t: 'pair', rank: 18 });
  }

  if (n === 3 && jok.length === 0 && natRanks === 1 && nat.length + w === 3) out.push({ t: 'triple', rank: ranks[0] });

  if (n >= 4 && n <= 10 && jok.length === 0 && natRanks === 1 && nat.length + w === n) out.push({ t: 'bomb', len: n, rank: ranks[0] });

  if (n === 5 && jok.length === 0) {
    const total = nat.length;
    for (const r of Object.keys(perRank).map(Number)) {          // trio 候选
      const trioWild = 3 - (perRank[r] || 0);
      if (trioWild < 0 || trioWild > w) continue;
      // 所带之对：另一门天然/癞子对，或同种王对
      const left = { ...perRank }; left[r] -= Math.min(3, perRank[r]);
      const restW = w - trioWild;
      let okPair = false;
      for (const pr of Object.keys(left).map(Number)) {
        if (pr === r) continue;
        const needW = 2 - (left[pr] || 0);
        if (needW >= 0 && needW === restW && Object.entries(left).every(([k, v]) => Number(k) === pr || v === 0)) okPair = true;
      }
      /* 所带之对也可以整对由两张癞子充当（癞子可替代除王外的任意牌）：
       * 555 + ♥级♥级 = 三个5带对3（同时也是 5 张炸，多解并存）。 */
      if (!okPair && restW === 2 && Object.values(left).every(v => v === 0)) okPair = true;
      if (okPair) out.push({ t: 'trio2', trio: r });
    }
    // 三带二带"王对"：3 张天然/癞子 + 两张同种王
    if (sj === 2 && nat.length + w === 3 && natRanks === 1 && w === 3 - nat.length) out.push({ t: 'trio2', trio: ranks[0], pair: 17 });
    if (bj === 2 && nat.length + w === 3 && natRanks === 1 && w === 3 - nat.length) out.push({ t: 'trio2', trio: ranks[0], pair: 18 });
  }

  if (n === 5 && jok.length === 0) {
    for (const seq of RUNS5) if (exactSeq(perRank, w, seq, 1)) {
      out.push({ t: 'shunzi', seq });
      // 同花顺：天然牌同花
      const suits = new Set(nat.map(c => suitOf(c)));
      if (suits.size <= 1 && nat.length > 0) out.push({ t: 'tonghua', seq });
    }
  }

  if (n === 6 && jok.length === 0) {
    for (const seq of LIAN3) if (exactSeq(perRank, w, seq, 2)) out.push({ t: 'liandui', seq });
    for (const seq of GANG2) if (exactSeq(perRank, w, seq, 3)) out.push({ t: 'gangban', seq });
  }

  if (n === 4 && w === 0 && sj === 2 && bj === 2) out.push({ t: 'saturn' });
  return out;
}

/* ───────────────────────── 比对 ───────────────────────── */
const keyOf = (cards) => [...cards].sort((a, b) => a - b).join(',');
const normT = (t) => (t === 'tonghua' ? 'shunzi' : t);   // 同花顺是顺子的升级解释，同一组牌算覆盖

let missTotal = 0, badTotal = 0, subsetTotal = 0, handTotal = 0;
const samples = [];
const rnd = mulberry32(20261213);
const deck = makeDeck();

for (let h = 0; h < N_HANDS; h++) {
  const level = [15, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14][Math.floor(rnd() * 13)];
  // 一半随机手、一半强制塞癞子/王，保证癞子与王路径被覆盖
  const pool = [...deck];
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const size = 5 + Math.floor(rnd() * 5);     // 5..9 张
  let hand = pool.slice(0, size);
  if (h % 2 === 1) {                          // 强制含癞子（红桃级牌）
    const wilds = deck.filter(c => isWildCard(c, level));
    hand = [wilds[0], ...hand.filter(c => c !== wilds[0])].slice(0, size);
    if (h % 4 === 1) hand = [wilds[0], wilds[1], ...hand.filter(c => c !== wilds[0] && c !== wilds[1])].slice(0, size);
  }
  handTotal++;
  // 枚举所有非空子集（<=8 张 → 255）
  for (let mask = 1; mask < (1 << hand.length); mask++) {
    const sub = [];
    for (let i = 0; i < hand.length; i++) if (mask & (1 << i)) sub.push(hand[i]);
    if (sub.length > 10) continue;
    subsetTotal++;
    const legal = legalOf(sub, level);
    const enumd = enumerateCombos(sub, null, level).filter(c => c.cards.length === sub.length);
    // A. 完备性
    for (const L of legal) {
      const hit = enumd.some(c => normT(c.t) === normT(L.t));
      if (!hit) {
        missTotal++;
        if (samples.length < 8) samples.push({ kind: 'MISS', level, sub, want: L, got: enumd.map(c => comboText(c, level)) });
      }
    }
    // B. 正确性
    const legalT = new Set(legal.map(x => normT(x.t)));
    for (const c of enumd) {
      if (!legalT.has(normT(c.t))) {
        badTotal++;
        if (samples.length < 16) samples.push({ kind: 'BAD', level, sub, got: comboText(c, level), legal: legal.map(x => x.t) });
      }
    }
  }
}

console.log(`审计手牌 ${handTotal} 手 / 子集 ${subsetTotal} 组`);
console.log(`A. 完备性缺失（AI 看不见的合法出法）：${missTotal}`);
console.log(`B. 正确性错误（AI 枚举出非法牌型）：${badTotal}`);
for (const s of samples) {
  const name = (cs) => cs.map(c => `${suitOf(c)}-${rankOf(c)}`).join(' ');
  console.log('  ·', s.kind, `打${s.level}`, `[${name(s.sub)}]`, '合法=', s.legal ?? s.want.t, '枚举=', s.got);
}
process.exit(missTotal || badTotal ? 1 : 0);
