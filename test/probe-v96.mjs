/* probe-v96（2026-12-14，fix96："技巧彻底到位"继续审计）
 *
 * A 层：fix95 修了"三个A锁在三张里仍被当成回收牌权大牌"。同类的第二处是
 *   recapturePair（fix59-6）：从剩余牌里数"≥14 的对子"只数点数，不检查
 *   那两张是否有一张锁在同花顺里。♥10JQKA 里的 ♥A + 散 ♠A 被当"对A"，
 *   加 +10 并讲"用对A收回来"——真要用就得拆同花顺，根本收不回。
 *
 * 同时清掉 fix94 报告与源码不一致的隐患：TIP_REF 有 7 个重复 key（覆盖顺序
 * 决定生效值），加审计锁要求"同一 key 重复必须显式标注 @@OVERRIDE"，防将来
 * 有人调顺序或删注释导致引用反转。此锁只管卫生，不改打分。
 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { readFileSync } from 'node:fs';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const ctx = (hand, o = {}) => {
  const cnt = [hand.length, 20, 18, 16];
  return { myHand: hand, mySeat: 0, partnerSeat: 2, last: null, lastPlayer: 0,
    level: 5, seen: [], passes: [], counts: cnt, totalLeft: 108, early: true,
    endgame: null, log: { partnerPlays: () => [], partnerPassed: () => false },
    mem: { countOf: (s) => (s === undefined ? cnt[2] : (cnt[s] ?? 0)), level: 5 }, ...o };
};
const pair3Fact = (hand) => {
  B.advise(ctx(hand));
  const x = (B.__dbg.last.scored || []).find(y => y.p.t === 'pair' && C.rankOf(y.p.cards[0]) === 3);
  if (!x) throw new Error('找不到对3候选');
  return x;
};

/* ♥10JQKA 同花顺锁住 ♥A，另有散 ♠A —— 点数上"有对A"，实际拿不出来 */
const LOCKED_PAIR = [mk(3, 0), mk(3, 1), mk(10, 1), mk(11, 1), mk(12, 1), mk(13, 1), mk(14, 1), mk(14, 0)];
/* 对照：♥10JQK 四张顺（同花顺不成立），散 ♠A♣A —— 真能收牌权的对A */
const FREE_PAIR = [mk(3, 0), mk(3, 1), mk(10, 1), mk(11, 1), mk(12, 1), mk(13, 1), mk(14, 0), mk(14, 2)];

check('S1 ♥A 锁在同花顺里：对3 不再拿"对A能收"加分（A 层 bug 已修）', () => {
  const x = pair3Fact(LOCKED_PAIR);
  if ((x.facts || []).some(f => f.k === 'recapturePair'))
    throw new Error('锁在同花顺里的 ♥A 仍被当成能收牌权的对A');
});

check('S2 对照：真散对A 仍能收牌权（fix59-6 不回归）', () => {
  const x = pair3Fact(FREE_PAIR);
  if (!(x.facts || []).some(f => f.k === 'recapturePair' && f.rank === 14))
    throw new Error('真对A没产生 recapturePair');
});

check('S3 只挪一张A的位置：锁死时无 recapturePair、真散对子有', () => {
  /* 一手牌：对3 + ♥10JQKA（锁死同花顺）+ ♠A♣A 中的一张。
   * 把 ♥A 换成 ♣A（同为散张）→ 同花顺散掉、对A变真 → 唯一变量是 recapturePair。 */
  const h1 = [mk(3,0), mk(3,1), mk(10,1), mk(11,1), mk(12,1), mk(13,1), mk(14,1), mk(14,0)];
  const h2 = [mk(3,0), mk(3,1), mk(10,1), mk(11,1), mk(12,1), mk(13,1), mk(14,2), mk(14,0)];
  /* h1 是 ♥TJQKA+♠A（♥A 锁死），h2 是 ♥TJQK+♠A♣A（真对）。
   * 两组的结构分（同花顺 vs 四张顺）本就不同，不能比总分——只锁 fact 的有无。 */
  const a = pair3Fact(h1), b = pair3Fact(h2);
  const fa = (a.facts || []).some(f => f.k === 'recapturePair');
  const fb = (b.facts || []).some(f => f.k === 'recapturePair');
  if (fa) throw new Error('锁死对子仍触发 recapturePair');
  if (!fb) throw new Error('真散对A没触发 recapturePair');
});

check('S4 证书仍平账：改动只动 add 的前提，不动账本结构', () => {
  B.advise(ctx(LOCKED_PAIR));
  for (const x of (B.__dbg.last.scored || [])) {
    const sum = (x.parts || []).reduce((acc, p) => acc + p.d, 0) + (x.restScore || 0);
    if (Math.abs(sum - x.s) > 1e-6) throw new Error(`${x.p.t} 证书不平 Σ=${sum} s=${x.s}`);
  }
});

check('S5 TIP_REF 重复键必须带 @@OVERRIDE 标注（防覆盖顺序反转）', () => {
  const src = readFileSync(new URL('../coach/explain.js', import.meta.url), 'utf8');
  const a = src.indexOf('export const TIP_REF = {');
  const b = src.indexOf('\n};', a);
  const body = src.slice(a, b);
  const lines = body.split('\n');
  const seen = new Map();
  for (const line of lines) {
    const m = line.match(/^  ([A-Za-z_][A-Za-z0-9_]*)\s*:/);
    if (!m) continue;
    const k = m[1];
    if (seen.has(k)) {
      /* 前一条或后一条任意一处带 @@OVERRIDE 即视为"有意覆盖" */
      if (!/@@OVERRIDE/.test(seen.get(k) + line))
        throw new Error(`TIP_REF.${k} 重复且未标 @@OVERRIDE，覆盖顺序决定引用`);
    }
    seen.set(k, line);
  }
});

console.log(`probe-v96：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
