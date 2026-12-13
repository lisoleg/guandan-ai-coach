/**
 * audit-hands-v89.mjs —— 手数账独立复核（不纳入 gate，先出结论）
 * ============================================================================
 * minHands 是"精确搜索"，但它本身也是启发式剪枝实现的，没人独立验证过。
 * 这里用 lib-exact-hands 的真精确子集 DP 反验：
 *   X1  minHands(h) > exact(h)   → 漏拆法（手数虚高，AI 误判"这手减不了手数"）
 *   X2  minHands(h) < exact(h)   → 幻账（AI 会打其实减不了手数的牌）
 *   X3  estimateHands(h) < exact → 估算偏乐观（>14 张手数账系统性虚低）
 * 用法：node test/audit-hands-v89.mjs [手数]
 */
import { makeDeck, isWildCard, estimateHands } from '../guandan-core.js';
import { minHands } from '../guandan-teach.js';
import { exactHands, exactPlan } from './lib-exact-hands.mjs';

function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const rnd = mulberry32(20261213);
const deck = makeDeck();
const LEVELS = [15, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];

const N = Number(process.argv[2] || 120);
let bad1 = 0, bad2 = 0, bad3 = 0, cnt = 0;
const samples = [];
for (let t = 0; t < N; t++) {
  const level = LEVELS[Math.floor(rnd() * LEVELS.length)];
  const pool = [...deck];
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const size = 5 + Math.floor(rnd() * 6);      // 5..10 张
  let hand = pool.slice(0, size);
  if (t % 3 === 1) {                            // 强制掺 1~2 张癞子
    const ws = deck.filter(c => isWildCard(c, level));
    const k = t % 2 === 0 ? 1 : 2;
    hand = [...ws.slice(0, k), ...hand.filter(c => !ws.slice(0, k).includes(c))].slice(0, size);
  }
  const ex = exactHands(hand, level);
  const mh = minHands(hand, level, { budget: 200000 });
  const es = estimateHands(hand, level);
  cnt++;
  if (mh > ex) { bad1++; if (samples.length < 10) samples.push({ k: 'X1 minHands偏多', level, hand, ex, mh, es }); }
  if (mh < ex) { bad2++; if (samples.length < 10) samples.push({ k: 'X2 minHands偏少', level, hand, ex, mh, es }); }
  if (es < ex) { bad3++; if (samples.length < 20) samples.push({ k: 'X3 estimate偏乐观', level, hand, ex, mh, es }); }
}
console.log(`复核 ${cnt} 手（5~10 张）：X1 minHands偏多=${bad1}  X2 minHands偏少=${bad2}  X3 estimate偏乐观=${bad3}`);
for (const s of samples) {
  console.log('  ·', s.k, `打${s.level}`, `[${s.hand.join(',')}]`, `exact=${s.ex} min=${s.mh} est=${s.es}`);
  if (s.ex < s.mh) {
    const { plan } = exactPlan(s.hand, s.level);
    console.log('     精确拆法：', plan.map(c => c.t + '(' + c.cards.join(',') + ')').join(' + '));
  }
}
process.exit(bad1 || bad2 || bad3 ? 1 : 0);
