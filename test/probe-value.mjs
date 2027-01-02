/** probe-value.mjs —— 统一特征账本（coach/value.js）不变量探针
 * 锁定：特征表口径、决策证书恒等、6 条硬红线不被拟合权重改写、配合账带真数字。
 */
import { strict as assert } from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import { mkCard, legalPlays, comboText, rankOf } from '../guandan-core.js';
import { createAI, buildMemory, __test } from '../guandan-ai.js';
import { extract, FEATURES, HARD_FEATURES, SOFT_FEATURES, DEFAULT_WEIGHTS, handsOf } from '../coach/value.js';

const DEPS = { ...__test, buildMemory };
const c = (r, s, d = 0) => mkCard(r, s, d);
let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); console.log(`✅ ${name}`); pass++; }
  catch (e) { console.log(`❌ ${name}：${e.message}`); fail++; }
}
function ctxOf(hand, opts = {}) {
  const lv = opts.lv ?? 15, seat = opts.seat ?? 0;
  const counts = opts.counts ?? [hand.length, 11, 12, 11];
  return {
    hand, level: lv, seat, last: opts.last ?? null, lastPlayer: opts.lastPlayer ?? null,
    counts, totalLeft: counts.reduce((a, b) => a + b, 0), history: [],
    mem: buildMemory([], lv), guard: null, early: hand.length >= 16, precise: true,
    handsBefore: handsOf(hand, lv, true),
  };
}

check('ITEM-1 特征表：6 条硬线 + 20 维软特征，权重表自洽', () => {
  assert.equal(HARD_FEATURES.length, 6);
  assert.equal(SOFT_FEATURES.length, 20);
  assert.equal(FEATURES.length, 26);
  assert.equal(new Set(FEATURES.map(f => f.id)).size, 26);
  for (const f of FEATURES) assert.equal(DEFAULT_WEIGHTS[f.id], f.w);
});

check('ITEM-2 决策证书恒等：sum(parts.contrib) === total（领出/跟牌/pass 全口径）', () => {
  const hand = [c(14, 0), c(3, 0), c(4, 0), c(5, 0), c(6, 2), c(7, 2), c(8, 2), c(9, 2), c(10, 2), c(9, 0), c(9, 1)];
  const ctx = ctxOf(hand);
  const plays = legalPlays(hand, null, 15).slice(0, 8);
  for (const p of [...plays, null]) {
    const e = extract(ctx, p, { deps: DEPS });
    const sum = e.parts.reduce((a, x) => a + x.contrib, 0);
    assert.ok(Math.abs(sum - e.total) < 1e-9, `${p ? comboText(p, 15) : 'pass'} 证书不恒等`);
  }
});

check('ITEM-3 一手出完：finishNow=1 且解释带「直接走完」', () => {
  const hand = [c(5, 0), c(5, 1)];
  const ctx = ctxOf(hand);
  const p = legalPlays(hand, null, 15).find(x => x.t === 'pair');
  const e = extract(ctx, p, { deps: DEPS });
  assert.equal(e.vec.finishNow, 1);
  assert.ok(e.facts.some(f => f.text.includes('直接走完')));
  assert.ok(e.total > 800);
});

check('ITEM-4 双逢人配凑普通对子：hard.blocked 且 wildBurnPair=1（fix151 红线）', () => {
  const lv = 3;   // 打3：红桃3 是逢人配
  const hand = [c(3, 1), c(3, 1, 1), c(9, 0), c(9, 1), c(7, 0), c(7, 1), c(5, 0), c(5, 1), c(5, 2)];
  const ctx = ctxOf(hand, { lv });
  const p = legalPlays(hand, null, lv).find(x => x.t === 'pair' && x.cards.length === 2
    && x.cards.every(z => rankOf(z) === 3));
  assert.ok(p, '构造前提：存在双逢人配对级牌');
  const e = extract(ctx, p, { deps: DEPS });
  assert.equal(e.hard.blocked, true);
  assert.equal(e.vec.wildBurnPair, 1);
});

check('ITEM-5 单逢人配当单级牌：hard.blocked 且 wildBurnSingle=1（fix133 红线）', () => {
  const lv = 3;
  const hand = [c(3, 1), c(9, 0), c(9, 1), c(9, 2), c(7, 0), c(7, 1), c(5, 0)];
  const ctx = ctxOf(hand, { lv });
  const p = legalPlays(hand, null, lv).find(x => x.t === 'single' && rankOf(x.cards[0]) === 3);
  assert.ok(p);
  const e = extract(ctx, p, { deps: DEPS });
  assert.equal(e.hard.blocked, true);
  assert.equal(e.vec.wildBurnSingle, 1);
});

check('ITEM-6 拆真炸但不出完：hard.blocked 且 hardSplit=1', () => {
  const hand = [c(8, 0), c(8, 1), c(8, 2), c(8, 3), c(4, 0), c(5, 0), c(6, 0)];
  const ctx = ctxOf(hand);
  const p = legalPlays(hand, null, 15).find(x => x.t === 'single' && rankOf(x.cards[0]) === 8);
  assert.ok(p);
  const e = extract(ctx, p, { deps: DEPS });
  assert.equal(e.hard.blocked, true);
  assert.equal(e.vec.hardSplit, 1);
});

check('ITEM-7 配合账带真数字：对家剩 2 领最小散单 partnerFeed=1', () => {
  const hand = [c(3, 0), c(9, 0), c(9, 1), c(5, 0), c(5, 1), c(5, 2), c(7, 0), c(7, 1)];
  const ctx = ctxOf(hand, { counts: [hand.length, 11, 2, 11] });
  const p = legalPlays(hand, null, 15).find(x => x.t === 'single' && rankOf(x.cards[0]) === 3);
  const e = extract(ctx, p, { deps: DEPS });
  assert.equal(e.vec.partnerFeed, 1);
  assert.ok(e.facts.some(f => f.id === 'partnerFeed' && /2/.test(f.text)));
});

check('ITEM-8 禁过红线：passForbidden=1 时 pass 标 blocked', () => {
  const ctx = ctxOf([c(8, 0), c(8, 1), c(8, 2), c(8, 3), c(4, 0)]);
  const e = extract(ctx, null, { deps: DEPS, passScore: -999 });
  assert.equal(e.vec.passForbidden, 1);
  assert.equal(e.hard.passForbidden, true);
  assert.equal(e.hard.blocked, true);
});

check('ITEM-9 拟合权重不覆盖硬线（test/baselines/value-fit.json 存在时）', () => {
  const f = 'test/baselines/value-fit.json';
  if (!existsSync(f)) return;
  const w = JSON.parse(readFileSync(f, 'utf8')).weights;
  for (const h of HARD_FEATURES) assert.equal(w[h.id], h.w, `硬线 ${h.id} 被拟合改写`);
  assert.ok(w.handsGain > 0 && w.powerCost < 0 && w.bombOpen < 0);
});

console.log(`probe-value: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
