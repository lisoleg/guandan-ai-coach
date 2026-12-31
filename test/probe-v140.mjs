/* probe-v140.mjs — fix140（2027-01-01 推演/预测能力）
 * 用户："我觉得ai还得太笨，没有推理和预测的能力啊"
 * 根因：引擎只有静态打分（看当下这一手赚不赚），不会往后推——
 *   ① 出完这手离走完还差几次牌权（手数 - 控制牌）
 *   ② 外面还有几张能压这手（0 = 封顶拿牌权）
 *   ③ 对手几手能走完、谁先到
 * 修复：新增 coach/forecast.js（raceState / forecastPlay / controlTally /
 *   unseenPool），brain.js 在 ≤14 张残局接入相对归一化打分（gap 落后于最优即
 *   扣分，入账保证决策证书恒等）+ 事实文案；explain.js 末尾增量行渲染「往后推演」。
 *
 * 用法：node test/probe-v140.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkCard } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { forecastPlay, raceState, controlTally } from '../coach/forecast.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const mk = (r, s, d = 0) => mkCard(r, s, d);
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};

const LV = 15;   // 打2
const HAND = [mk(14, 0), mk(14, 1), mk(3, 0), mk(3, 1), mk(5, 2), mk(6, 2), mk(8, 2), mk(9, 2)];
/* 外面：王、级牌、K、Q、J、10 全出完 → 对A 封顶（控制牌） */
const seenFull = new Array(196).fill(0);
for (const r of [15, 13, 12, 11, 10]) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
  const c = mk(r, s, d);
  if (!HAND.includes(c)) seenFull[c] = 1;
}
for (const j of [mk(15, 4), mk(15, 4, 1), mk(15, 5), mk(15, 5, 1)]) seenFull[j] = 1;

console.log('probe-v140');

/* ── Z1 缺口语义：出对3（推进） vs 出对A（烧控制牌，缺口不变） ── */
check('ITEM-Z1 gapAfter：出对3 缺口 4→3（delta=1）；出对A 缺口 4→4（delta=0，烧控制牌）', () => {
  const st = raceState(HAND, LV, { seen: seenFull, oppMin: 10 });
  assert.equal(st.gap, 4, `before gap=${st.gap}`);
  const f3 = forecastPlay(HAND, { t: 'pair', cards: [mk(3, 0), mk(3, 1)] }, LV, { seen: seenFull, oppMin: 10, before: st });
  assert.equal(f3.gapAfter, 3, `出对3 gapAfter=${f3.gapAfter}`);
  assert.equal(f3.delta, 1, `出对3 delta=${f3.delta}`);
  const fA = forecastPlay(HAND, { t: 'pair', cards: [mk(14, 0), mk(14, 1)] }, LV, { seen: seenFull, oppMin: 10, before: st });
  assert.equal(fA.gapAfter, 4, `出对A gapAfter=${fA.gapAfter}`);
  assert.equal(fA.delta, 0, `出对A delta=${fA.delta}`);
  assert(f3.gapAfter < fA.gapAfter, '保留控制牌的对3缺口更小');
});

/* ── Z2 控制牌：级牌/王出完才对A 算封顶；没出完不算 ── */
check('ITEM-Z2 controlTally：未见级牌时对A 不算控制（0）；出完后算 1', () => {
  const seenEmpty = new Array(196).fill(0);
  assert.equal(controlTally(HAND, LV, seenEmpty), 0, '外面还有级牌/王，对A 不算封顶控制');
  assert.equal(controlTally(HAND, LV, seenFull), 1, '级牌/王出完，对A 是封顶控制牌');
});

/* ── Z3 外面能压几张（beaters）：大王=0 封顶；对A 封顶=0；小对>0 ── */
check('ITEM-Z3 beaters：大王单张=0；封顶对A=0；小对3>0', () => {
  const H2 = [mk(15, 5), mk(3, 0)];
  const seen3 = new Array(196).fill(0); seen3[mk(15, 5, 1)] = 1;   // 另一张大王已出
  const fJ = forecastPlay(H2, { t: 'single', cards: [mk(15, 5)] }, LV, { seen: seen3, oppMin: 10 });
  assert.equal(fJ.beaters, 0, `大王单张 beaters=${fJ.beaters}`);
  const st = raceState(HAND, LV, { seen: seenFull, oppMin: 10 });
  const fA = forecastPlay(HAND, { t: 'pair', cards: [mk(14, 0), mk(14, 1)] }, LV, { seen: seenFull, oppMin: 10, before: st });
  assert.equal(fA.beaters, 0, `封顶对A beaters=${fA.beaters}`);
  const f3 = forecastPlay(HAND, { t: 'pair', cards: [mk(3, 0), mk(3, 1)] }, LV, { seen: seenFull, oppMin: 10, before: st });
  assert(f3.beaters > 0, `小对3 beaters=${f3.beaters}`);
});

/* ── Z4 残局领出：保留控制牌（先出对3），且 story 给出推演句 ── */
check('ITEM-Z4 残局领出先走对3（保留对A 控制牌），story 含「往后推演」且带数字', () => {
  const ctx = {
    myHand: HAND, mySeat: 0, partnerSeat: 2, level: LV,
    counts: [8, 10, 10, 12], totalLeft: 40, last: null, lastPlayer: -1,
    seen: seenFull, passes: [], log: { partnerPlays: () => [] },
    mem: { countOf: (s) => (s === undefined ? 10 : (s === 0 ? 8 : 10)), level: LV },
    endgame: null,
  };
  const r = advise(ctx);
  assert(r.combo && r.combo.t === 'pair' && r.combo.rank === 3,
    `首选应为对3（保留对A 控制牌），实际 ${r.combo ? r.combo.t + ':' + r.combo.rank : '不要'}`);
  const story = (r.story || []).join('');
  assert(story.includes('往后推演'), 'story 缺少推演句');
  assert(/还差 \d+ 次牌权/.test(story), `推演句缺数字：${story.slice(-160)}`);
  /* 决策证书：forecast 扣分已入账 */
  const sc = __dbg.last?.scored || [];
  const bad = sc.filter(x => (x.parts || []).some(q => q.k === 'forecast' && q.d < 0));
  assert(bad.length > 0, '应有候选因缺口落后被 forecast 扣分（对A 那手）');
  assert(sc.every(x => Math.abs((x.parts || []).reduce((t, y) => t + y.d, 0) + x.restScore - x.s) < 1e-6),
    '账目 + 残差 ≠ 总分（证书被破坏）');
});

/* ── Z5 源码锁：brain 接入 forecast，explain 渲染 forecast，证书类目已登记 ── */
check('ITEM-Z5 源码锁：brain 引用 forecast / explain 有 forecast 文案 / KNOWN 登记', () => {
  const br = readFileSync(join(ROOT, 'coach/brain.js'), 'utf8');
  assert(/from '\.\/forecast\.js'/.test(br), 'brain.js 未接入 forecast.js');
  assert(/forecastPlay\(/.test(br), 'brain.js 未调用 forecastPlay');
  const ex = readFileSync(join(ROOT, 'coach/explain.js'), 'utf8');
  assert(/case 'forecast'/.test(ex), 'explain.js 缺 forecast 文案分支');
  const cert = readFileSync(join(ROOT, 'test/test-certificate.mjs'), 'utf8');
  assert(cert.includes("'forecast'"), 'test-certificate KNOWN 未登记 forecast');
});

console.log(`probe-v140 结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
