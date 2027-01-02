/** value-fit.mjs —— 统一特征账的采样与权重拟合器（Phase 2 第一步）
 * 用法：node test/value-fit.mjs --games 40 --out test/baselines/value-fit.json
 * 流程：
 *   1) 用 GuandanGame + 现役 AI 自博弈，包装 aiFactory 在每步 decide() 采集
 *      (ctx, 候选特征向量, 现役选择, 硬红线标记)；
 *   2) 坐标下降拟合 20 维软权重，使统一账本的 argmax 与现役决策一致率最大化
 *      （蒸馏现役 400 条特判到一份线性账，为后续删冗余特判与搜索优化打底）；
 *   3) 输出每维激活率、权重变化与一致率报告——激活率为 0 的Feature 可直接裁掉。
 * 口径：奇偶局对调座位、级牌轮转，与 test/arena.mjs 一致。
 */
import { GuandanGame } from '../guandan-game.js';
import { legalPlays, comboText, levelRank } from '../guandan-core.js';
import { createAI, buildMemory, __test } from '../guandan-ai.js';
import { extract, SOFT_IDS, DEFAULT_WEIGHTS, handsOf } from '../coach/value.js';
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i >= 0 ? process.argv[i + 1] : d; };
const GAMES = Number(arg('games', 40));
const SEEDBASE = Number(arg('seedbase', 20270102));
const SKILL = arg('skill', 'master');
const OUT = arg('out', 'test/baselines/value-fit.json');
const TOPN = Number(arg('topn', 10));
const DEPS = { ...__test, buildMemory };

const wait = (ms) => new Promise(r => setTimeout(r, ms));

function prepare(ctx, lv) {
  const seat = ctx.seat ?? 0;
  const mem = buildMemory(ctx.history || [], lv);
  return {
    ...ctx, level: lv, seat, mem, precise: SKILL === 'master' || SKILL === 'hard',
    guard: null,
    early: ctx.hand.length >= 16,
    handsBefore: handsOf(ctx.hand, lv, SKILL === 'master' || SKILL === 'hard'),
  };
}

function sampleOne(rows, levelIdx, seed, parity) {
  return new Promise((resolveOne) => {
    const lv = levelRank(levelIdx);
    const factory = (seat) => {
      const inner = createAI(seat, lv, SKILL);
      return {
        seat, level: lv, skill: SKILL,
        decide(ctx) {
          const p = inner.decide(ctx);
          if (rows.length < 200000 && ctx.hand.length > 1) {
            try {
              const c = prepare({ ...ctx, seat }, lv);
              const plays = legalPlays(c.hand, c.last, lv);
              const key = (x) => !x ? '__pass__' : `${x.t}:${x.cards.join(',')}`;
              const target = key(p);
              const pool = plays.slice(0, TOPN * 3);
              const oppMinNow = Math.min(...[1, 3].map(d => c.counts?.[(seat + d) % 4] ?? 27));
              const ps = c.last ? (oppMinNow <= 5 ? -999 : 0) : 0;
              const cands = pool.map(play => ({ play, e: extract(c, play, { deps: DEPS }) }));
              const passE = extract(c, null, { deps: DEPS, passScore: ps });
              /* pass 不按 hard.blocked 剔除：让拟合器自己从 passForbidden 特征学会禁过 */
              passE.hard.blocked = false;
              cands.push({ play: null, e: passE });
              const hit = cands.find(x => key(x.play) === target);
              if (hit && !hit.e.hard.blocked) {
                rows.push({
                  n: c.hand.length, free: !c.last,
                  vec: cands.filter(x => !x.e.hard.blocked).map(x => ({
                    vec: x.e.vec, target: key(x.play) === target ? 1 : 0,
                  })),
                });
              }
            } catch { /* 采样容错：单步失败不影响对局 */ }
          }
          return p;
        },
      };
    };
    const g = new GuandanGame({ levelIdx, auto: true, autoMs: 0, aiSeat0: true, skill: SKILL, aiFactory: factory, seed });
    let i = 0;
    const tick = () => {
      if (i++ > 3000 || g.phase === '本局结束') return resolveOne(g.phase === '本局结束');
      setTimeout(tick, 1);
    };
    tick();
  });
}

function evaluate(rows, w) {
  let hit = 0, total = 0;
  for (const r of rows) {
    const list = r.vec;
    let best = -Infinity, bestT = 0;
    for (const x of list) {
      let s = 0;
      for (const id of SOFT_IDS) s += (x.vec[id] || 0) * w[id];
      if (s > best) { best = s; bestT = x.target; }
    }
    total++;
    if (bestT) hit++;
  }
  return hit / Math.max(1, total);
}

/** 坐标下降：在默认权重附近按倍率网格搜索，最大化与现役决策的一致率 */
function fit(rows) {
  let w = { ...DEFAULT_WEIGHTS };
  const mults = [0.4, 0.6, 0.8, 1, 1.2, 1.5, 2.0];
  let score = evaluate(rows, w);
  const start = score;
  const history = [];
  for (let pass = 0; pass < 3; pass++) {
    let improved = false;
    for (const id of SOFT_IDS) {
      const base = DEFAULT_WEIGHTS[id];
      let bestW = w[id], bestS = score;
      for (const m of mults) {
        const cand = base * m;
        const old = w[id];
        w[id] = cand;
        const s = evaluate(rows, w);
        w[id] = old;
        if (s > bestS + 1e-6) { bestS = s; bestW = cand; }
      }
      if (bestW !== w[id]) { w[id] = bestW; score = bestS; improved = true; }
    }
    history.push({ pass, agree: score });
    if (!improved) break;
  }
  return { weights: w, agreeStart: start, agreeEnd: score, history };
}

const rows = [];
const t0 = Date.now();
for (let i = 0; i < GAMES; i++) {
  const ok = await sampleOne(rows, (i * 7 + SEEDBASE) % 4, SEEDBASE + i, i % 2);
  if (!ok) console.log(`  #${i} 卡死`);
  if (i % 10 === 9) console.log(`  采样 ${i + 1}/${GAMES} 局，${rows.length} 步`);
}
const res = fit(rows);
const active = Object.fromEntries(SOFT_IDS.map(id =>
  [id, rows.reduce((a, r) => a + (r.vec.some(x => Math.abs(x.vec[id] || 0) > 1e-6) ? 1 : 0), 0)]));
const report = {
  meta: { games: GAMES, skill: SKILL, seedbase: SEEDBASE, steps: rows.length, ms: Date.now() - t0, topn: TOPN },
  agreeDefault: res.agreeStart, agreeFit: res.agreeEnd, history: res.history,
  weights: res.weights, defaultWeights: DEFAULT_WEIGHTS,
  activeRate: Object.fromEntries(Object.entries(active).map(([k, v]) => [k, rows.length ? +(v / rows.length).toFixed(3) : 0])),
};
mkdirSync(dirname(resolve(OUT)), { recursive: true });
writeFileSync(resolve(OUT), JSON.stringify(report, null, 2));
console.log(`\n采样 ${rows.length} 步，用时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);
console.log(`一致率：默认权重 ${(res.agreeStart * 100).toFixed(1)}% → 拟合权重 ${(res.agreeEnd * 100).toFixed(1)}%`);
console.log('权重变化（默认 → 拟合，激活率）：');
for (const id of SOFT_IDS) {
  const d = DEFAULT_WEIGHTS[id], w = res.weights[id];
  console.log(`  ${id.padEnd(18)} ${String(d).padStart(7)} → ${w.toFixed(2).padStart(7)}  ${(report.activeRate[id] * 100).toFixed(1)}%`);
}
console.log(`已写 ${OUT}`);
