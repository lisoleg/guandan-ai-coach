/** ai-pure-value-cand.js —— 纯 26 维统一账本候选 AI（Phase 2 收敛判决实验）
 * 完全绕过 guandan-ai.js 的 20 条 scorePlay 特判，只用 coach/value.js 的
 * 6 条硬红线 + 20 维可拟合软权重做决策；passScore 与硬牌禁过沿用现役口径。
 * 目的：量化「统一账本」相对「400 条特判堆」的真实差距，判断能否分批删特判收敛。
 */
import { legalPlays, comboText } from './guandan-core.js';
import { buildMemory, __test } from './guandan-ai.js';
import { analyzeGuard } from './coach/protect.js';
import { extract, handsOf, DEFAULT_WEIGHTS } from './coach/value.js';
import { readFileSync, existsSync } from 'node:fs';

const DEPS = { ...__test, buildMemory };
let W = DEFAULT_WEIGHTS;
try { if (existsSync('./test/baselines/value-fit.json')) W = JSON.parse(readFileSync('./test/baselines/value-fit.json', 'utf8')).weights; }
catch { /* 用默认权重 */ }

export function createAI(seat, level, skill = 'normal') {
  const partner = (seat + 2) % 4;
  const opps = [(seat + 1) % 4, (seat + 3) % 4];
  return {
    seat, level, skill,
    decide(ctx) {
      const hand = ctx.hand;
      if (!hand.length) return null;
      const lv = level;
      const mem = buildMemory(ctx.history || [], lv);
      const guard = analyzeGuard(hand, lv);
      const struct = DEPS.analyzeStruct(hand, lv);
      const live = opps.map(s => ctx.counts?.[s] ?? 27).filter(v => v > 0);
      const oppMin = live.length ? Math.min(...live) : 99;
      const c = {
        ...ctx, seat, level: lv, mem, guard, struct,
        early: hand.length >= 16, precise: skill === 'master' || skill === 'hard',
        handsBefore: handsOf(hand, lv, skill === 'master' || skill === 'hard'),
      };
      const passScore = !ctx.last ? 0
        : ((oppMin <= 5 || guard.hard.length) ? -999 : -12);
      const plays = legalPlays(hand, ctx.last, lv);
      const cands = plays.map(p => ({ p, e: extract(c, p, { deps: DEPS, weights: W }) }));
      cands.push({ p: null, e: extract(c, null, { deps: DEPS, weights: W, passScore }) });
      const ok = cands.filter(x => !x.e.hard.blocked);
      const pool = ok.length ? ok : cands.filter(x => x.p && !x.e.hard.blocked);
      pool.sort((a, b) => b.e.total - a.e.total);
      const top = pool[0];
      if (!top || !top.p) return null;
      return { ...top.p, why: top.e.facts.map(f => f.text) };
    },
  };
}
export default { createAI };
