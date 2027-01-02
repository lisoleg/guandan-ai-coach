/** ai-value-cand.js —— 统一特征账本「复议仲裁」候选 AI（Phase 2 A/B 用）
 * 策略（最小侵入）：
 *   · 现役 AI 决定过牌 → 直接过（不碰 passScore / 禁过红线 / 残局精确求解）；
 *   · 现役 AI 决定出牌且手牌 ≥10 张（中盘）→ 用 coach/value.js 的 26 维统一账
 *     对 legalPlays 复议一次；仅当统一账本的最优手与现役选择不同、且分差 ≥ 阈值
 *     时才改采统一账本的选择。
 * 目的：用 1000 局 A/B 检验「26 维线性账」能否替代 400 条特判中的一部分，
 * 为后续逐批删除冗余特判提供数据依据，而不是拍脑袋换引擎。
 */
import { legalPlays, comboText } from './guandan-core.js';
import { createAI as baseCreateAI, buildMemory, __test } from './guandan-ai.js';
import { extract, scoreCandidates, handsOf } from './coach/value.js';
import { readFileSync, existsSync } from 'node:fs';

const DEPS = { ...__test, buildMemory };
const WEIGHT_FILE = './test/baselines/value-fit.json';
let W = null;
try {
  if (existsSync(WEIGHT_FILE)) W = JSON.parse(readFileSync(WEIGHT_FILE, 'utf8')).weights;
} catch { W = null; }
const MARGIN = Number(process.env.VALUE_MARGIN ?? 40);
const MIN_HAND = Number(process.env.VALUE_MINHAND ?? 10);

export function createAI(seat, level, skill = 'normal', opts = {}) {
  const inner = baseCreateAI(seat, level, skill, opts);
  return {
    seat, level, skill,
    decide(ctx) {
      const p = inner.decide(ctx);
      if (!p || skill === 'easy' || skill === 'normal' || ctx.hand.length < MIN_HAND) return p;
      let c;
      try {
        const precise = true;
        c = {
          ...ctx, seat, level, history: ctx.history || [],
          mem: buildMemory(ctx.history || [], level),
          guard: null, early: ctx.hand.length >= 16, precise,
          handsBefore: handsOf(ctx.hand, level, precise),
        };
        const plays = legalPlays(c.hand, c.last, level);
        if (!plays.length) return p;
        const scored = scoreCandidates(plays.map(play => ({ p: play })), c,
          { deps: DEPS, weights: W || undefined });
        const top = scored[0];
        if (!top || top.hard.blocked) return p;
        const same = top.p.cards.length === p.cards.length && top.p.cards.every(x => p.cards.includes(x));
        if (same) return p;
        const mine = scored.find(x => x.p.cards.length === p.cards.length && x.p.cards.every(z => p.cards.includes(z)));
        if (!mine || top.s - mine.s < MARGIN) return p;
        return { ...top.p, why: [...(top.facts.map(f => f.text) || []), '统一特征账复议：这手综合账分更高'] };
      } catch { return p; }
    },
  };
}

export default { createAI };
