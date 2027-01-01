/* probe-v141.mjs — fix141（2027-01-01 实战 AI 接推演层）
 * 用户："继续，修复Bug和进一步完善AI"
 * 根因：fix140 的牌权赛跑推演只接进了教练引擎 coach/brain.js；
 *   实战 AI（guandan-ai.js 的 pick/scorePlay）还是纯静态打分——
 *   不会算「出完这手离走完还差几次牌权（缺口）」「外面还有几张能压（beaters）」，
 *   残局里照样会把封顶控制牌（对A）当普通摊子烧掉。
 * 修复：guandan-ai.js 的 pick() 在 ≤14 张残局对全部非 blocked 候选跑
 *   forecastPlay，落后最优缺口的按 -3×差值 扣分，附数字 why；
 *   __dbg.last.forecast 暴露推演明细（诊断/探针）。
 *
 * 用法：node test/probe-v141.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkCard, makeDeck } from '../guandan-core.js';
import { createAI } from '../guandan-ai.js';
import { GuandanGame, PHASE } from '../guandan-game.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const mk = (r, s, d = 0) => mkCard(r, s, d);
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};

const LV = 15;   // 打2
/* 8 张残局：对A（封顶控制）+ 对3 + 散 5/6/8/9 */
const HAND = [mk(14, 0), mk(14, 1), mk(3, 0), mk(3, 1), mk(5, 2), mk(6, 2), mk(8, 2), mk(9, 2)];
/* 外面：王、级牌、K、Q、J、10 全出完 → 对A 封顶 */
const HIST = [];
{
  const used = new Set(HAND);
  for (const r of [15, 13, 12, 11, 10]) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
    const c = mk(r, s, d);
    if (!used.has(c)) { HIST.push({ cards: [c] }); used.add(c); }
  }
  for (const j of [mk(15, 4), mk(15, 4, 1), mk(15, 5), mk(15, 5, 1)]) { HIST.push({ cards: [j] }); used.add(j); }
}
const ctxEnd = {
  hand: HAND, last: null, lastPlayer: -1, counts: [8, 10, 10, 12], totalLeft: 40,
  history: HIST, passes: [],
};

console.log('probe-v141');

/* ── Z1 残局 pick 会算并暴露推演明细：minGap=3，出对A 缺口 4 被罚 -3 ── */
check('ITEM-Z1 __dbg.last.forecast：minGap=3；出对A gapAfter=4 罚 -3；存在 0 罚候选', () => {
  const ai = createAI(0, LV, 'hard');
  const mv = ai.decide(ctxEnd);
  assert(mv, '应有出牌');
  const fc = ai.__dbg.last?.forecast;
  assert(fc && Array.isArray(fc.items) && fc.items.length >= 2, 'forecast 推演明细未暴露');
  assert.equal(fc.minGap, 3, `minGap=${fc.minGap}`);
  const pairA = fc.items.find(it => it.label === 'pair:2' && it.gapAfter === 4);
  assert(pairA, `未找到 gapAfter=4 的候选：${JSON.stringify(fc.items.map(i => i.label + ':' + i.gapAfter))}`);
  assert.equal(pairA.penalty, -3, `出对A 的推演罚分=${pairA.penalty}，应为 -3`);
  assert(fc.items.some(it => it.penalty === 0), '应有不落后的候选（罚分 0）');
  /* 首选不能是把封顶对A 烧掉那手（烧了控制牌、缺口原地不动） */
  assert(!(mv.t === 'pair' && mv.rank === 14), `首选不应是出对A，实际 ${mv.t}:${mv.rank}`);
});

/* ── Z2 why 携带推演数字（进得了 AI 复盘原因通路） ── */
check('ITEM-Z2 受推演罚的候选 why 带「往后推演」数字句', () => {
  const ai = createAI(0, LV, 'hard');
  const mv = ai.decide(ctxEnd);
  assert(mv, '应有出牌');
  /* scored 只留前 10 且 why 截前 3 条；对A 通常在候选中，找任一含推演句的候选 */
  const sc = ai.__dbg.last?.scored || [];
  const withFc = sc.filter(x => (x.why || []).some(w => String(w).includes('往后推演')));
  /* 若被 slice(0,3) 截掉，则改用 forecast 明细断言数字存在 */
  if (!withFc.length) {
    const fc = ai.__dbg.last?.forecast || { items: [] };
    assert(fc.items.some(it => it.penalty < 0), '没有任何候选被推演罚分，推演形同虚设');
  } else {
    assert(withFc.some(x => /还差 \d+ 次牌权/.test((x.why || []).join(''))), '推演句缺数字');
  }
});

/* ── Z3 中盘（15 张）不启用推演：forecast=null，不付出额外搜索代价 ── */
check('ITEM-Z3 手牌 15 张（中盘）不启用推演：forecast === null', () => {
  const big = makeDeck().slice(0, 15);
  const hist = makeDeck().slice(15, 60).map(c => ({ cards: [c] }));
  const ai = createAI(0, 4, 'hard');
  ai.decide({ hand: big, last: null, lastPlayer: -1, counts: [15, 14, 14, 13], totalLeft: 56, history: hist, passes: [] });
  assert.equal(ai.__dbg.last?.forecast ?? null, null, '15 张手牌不该启用推演');
});

/* ── Z4 源码锁：实战 AI 与教练引擎共用 coach/forecast.js 同一套推演 ── */
check('ITEM-Z4 源码锁：guandan-ai.js 引用 forecast.js 的 raceState/forecastPlay，≤14 张门控；brain 同源', () => {
  const ai = readFileSync(join(ROOT, 'guandan-ai.js'), 'utf8');
  assert(/from '\.\/coach\/forecast\.js'/.test(ai), 'guandan-ai.js 未 import forecast.js');
  assert(/forecastPlay\(ctx\.hand, x\.p, lv/.test(ai), 'pick 未对候选调用 forecastPlay');
  assert(/ctx\.hand\.length <= 14/.test(ai), '缺 ≤14 张门控（中盘 estimateHands 误差大）');
  assert(/-Math\.max\(0, f\.gapAfter - minGap\) \* 3/.test(ai), '推演罚分口径与教练层不一致（应为 -3×差值）');
  const br = readFileSync(join(ROOT, 'coach/brain.js'), 'utf8');
  assert(/from '\.\/forecast\.js'/.test(br), 'brain.js 未接入同一 forecast 模块');
});

/* ── Z5 随机残局 fuzz：decide 不崩、推演数据合法（gap≥0 / penalty≤0 / 有 minGap） ── */
check('ITEM-Z5 随机残局 12 局：decide 不崩，forecast 明细合法', () => {
  let seed = 20270101;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const deck0 = makeDeck();
  for (let g = 0; g < 12; g++) {
    const lv = [15, 3, 7, 10, 13][rnd(5)];
    const sh = deck0.slice();
    for (let i = sh.length - 1; i > 0; i--) { const j = rnd(i + 1); [sh[i], sh[j]] = [sh[j], sh[i]]; }
    const hand = sh.slice(0, 6 + rnd(9));
    const hist = sh.slice(20).map(c => ({ cards: [c] }));
    const ai = createAI(0, lv, 'hard');
    const counts = [hand.length, 9, 8, 11];
    const ctx = { hand, last: null, lastPlayer: -1, counts, totalLeft: 34, history: hist, passes: [] };
    ai.decide(ctx);
    const fc = ai.__dbg.last?.forecast;
    if (fc) {
      assert(fc.minGap >= 0, `minGap=${fc.minGap}`);
      for (const it of fc.items) {
        assert(it.gapAfter >= 0, `gapAfter=${it.gapAfter}`);
        assert(it.penalty <= 0, `penalty=${it.penalty}`);
      }
    }
  }
});

/* ── Z6 复盘点评 bug：级牌单张早出不触发「大牌早用」（旧判据 rank>=16 只认王） ── */
check('ITEM-Z6 复盘「大牌早用」：打2 时单张级牌2 早出 → warn 含「牌还很早」', () => {
  const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });
  g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
  g.phase = PHASE.PLAY;
  const c = mkCard(15, 0, 0);     // 打2：2 是级牌（rank=15，不是 16）
  const hand = [c, mkCard(3, 0, 0), mkCard(4, 1, 0), mkCard(5, 2, 0), mkCard(6, 3, 0), mkCard(7, 0, 1),
    mkCard(8, 1, 1), mkCard(9, 2, 1), mkCard(10, 3, 1), mkCard(11, 0, 0), mkCard(12, 1, 0), mkCard(13, 2, 0), mkCard(14, 3, 0)];
  const after = hand.filter(x => x !== c);
  const fill = new Array(20).fill(1);
  const prev = { hands: [hand, fill, fill, fill], rest: new Array(60).fill(1) };
  const st = { hands: [after, fill, fill, fill], cards: [c], combo: { t: 'single', rank: 15, cards: [c] }, hintCards: [] };
  const n = g._judgeStep(prev, st, null);
  assert(n.lines.some(l => l.t.includes('牌还很早')),
    `级牌单张早出未触发「大牌早用」：${n.lines.map(l => l.t).join(' | ')}`);
  /* 自然2（非级牌）早出不该被当成大牌 */
  const g2 = new GuandanGame({ levelIdx: 2, auto: false, onEvent: () => {} });   // levelIdx=2 → 打4
  g2._aiDrive = () => {}; g2._autoLoop = async () => {}; g2.aiStep = () => {};
  g2.phase = PHASE.PLAY;
  const c2 = mkCard(15, 1, 0);    // 打4 时自然 2 是全场最小
  const n2 = g2._judgeStep(prev, { hands: [after, fill, fill, fill], cards: [c2],
    combo: { t: 'single', rank: 15, cards: [c2] }, hintCards: [] }, null);
  assert(!n2.lines.some(l => l.t.includes('牌还很早')), '打4 时自然2 是最小牌，不该报「大牌早用」');
});

console.log(`probe-v141 结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
