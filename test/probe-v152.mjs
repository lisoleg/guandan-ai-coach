/** probe-v152.mjs —— Phase 2 统一特征账 + 多步前瞻接入护栏
 * 锁定：默认零回归（lookaheadGain=0）、启用后相对归一化与带数字账、硬红线不被覆盖。
 */
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { mkCard, legalPlays, comboText } from '../guandan-core.js';
import { createAI } from '../guandan-ai.js';

const c = (r, s) => mkCard(r, s, 0);
let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); console.log(`✅ ${name}`); pass++; }
  catch (e) { console.log(`❌ ${name}：${e.message}`); fail++; }
}
function makeCtx(hand, last = null, lastPlayer = null, counts = null) {
  return {
    hand, last, lastPlayer, counts: counts || [hand.length, 8, 9, 7],
    totalLeft: (counts || [hand.length, 8, 9, 7]).reduce((a, b) => a + b, 0),
    history: [], passes: [], nextSeat: (lastPlayer ?? 0 + 1) % 4, nextCount: 8,
  };
}

check('ITEM-1 源码锁：lookaheadGain 默认 0（现役零回归）+ 相对归一化', () => {
  const src = readFileSync(new URL('../guandan-ai.js', import.meta.url), 'utf8');
  assert(/lookaheadGain\s*=\s*Number\.isFinite\(opts\.lookaheadGain\)\s*\?\s*opts\.lookaheadGain\s*:\s*0/.test(src),
    'lookaheadGain 默认值不是 0');
  assert(/import\s*\{\s*lookahead\s*\}\s*from\s*'\.\/coach\/lookahead\.js'/.test(src), '未接进 lookahead');
  assert(/const laBest\s*=\s*Math\.max\(\.\.\.laVals\.values\(\)\)/.test(src), '前瞻未按最优候选相对归一化');
});

check('ITEM-2 默认引擎确定性：同 ctx 两次 decide 出同一手', () => {
  const hand = [c(14, 0), c(3, 0), c(4, 0), c(5, 0), c(6, 2), c(7, 2), c(8, 2), c(9, 2), c(10, 2), c(9, 0), c(9, 1), c(12, 0)];
  const ctx = makeCtx(hand);
  const ai = createAI(0, 15, 'master');
  const a = ai.decide(ctx), b = ai.decide(ctx);
  assert.ok(a && b);
  assert.deepEqual(a.cards, b.cards, '默认引擎同局面两次出牌不同');
});

check('ITEM-3 前瞻启用后仍只出合法牌，且带数字账', () => {
  const hand = [c(14, 0), c(3, 0), c(4, 0), c(5, 0), c(6, 2), c(7, 2), c(8, 2), c(9, 2), c(10, 2), c(9, 0), c(9, 1), c(12, 0)];
  const last = { t: 'single', rank: 11, cards: [c(11, 1)] };
  const ctx = makeCtx(hand, last, 1);
  const ai = createAI(0, 15, 'master', { lookaheadGain: 2 });
  const p = ai.decide(ctx);
  if (p) {
    const legal = legalPlays(hand, last, 15).some(x =>
      x.t === p.t && x.cards.length === p.cards.length && x.cards.every(z => p.cards.includes(z)));
    assert.ok(legal, `出了非法牌 ${comboText(p, 15)}`);
    for (const w of p.why || []) {
      if (w.includes('往后推演 3 步')) assert.ok(/\d/.test(w), `前瞻账缺数字：${w}`);
    }
  }
});

check('ITEM-4 硬红线不被前瞻覆盖：拆真炸仍 prohibited', () => {
  const hand = [c(8, 0), c(8, 1), c(8, 2), c(8, 3), c(4, 0), c(5, 0), c(6, 0), c(7, 0), c(9, 0), c(10, 0), c(12, 0)];
  const last = { t: 'single', rank: 3, cards: [c(3, 1)] };
  const ai = createAI(0, 15, 'master', { lookaheadGain: 4 });
  const p = ai.decide(makeCtx(hand, last, 1));
  if (p) {
    const hard = hand.filter(x => [c(8, 0), c(8, 1), c(8, 2), c(8, 3)].includes(x));
    const used = hard.filter(x => p.cards.includes(x)).length;
    assert.ok(used === 0 || used === 4, `拆了真炸：${comboText(p, 15)} 用了 ${used} 张 8`);
  }
});

console.log(`probe-v152: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
