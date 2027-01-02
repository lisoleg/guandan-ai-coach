/** probe-v153.mjs —— 结果真值采样搜索（coach/pimc.js）不变量探针
 * 锁定：默认关闭零回归、未知牌池口径、世界采样合法性、推演/胜率确定性、
 *       结果真值改写用例（默认出单7 → PIMC 出对J，胜率高 0.41）、不允许看别人手牌。
 * 旧码证伪点：ITEM-1 源码锁（无 pimc 导入/选项）与 ITEM-4（旧码忽略 pimcSamples，仍出单7）。
 */
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { mkCard, makeDeck, legalPlays, comboText } from '../guandan-core.js';
import { createAI } from '../guandan-ai.js';
import { hiddenPool, dealWorlds, pimcWinRates, simulate } from '../coach/pimc.js';

const c = (r, s, d = 0) => mkCard(r, s, d);
let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); console.log(`✅ ${name}`); pass++; }
  catch (e) { console.log(`❌ ${name}：${e.message}`); fail++; }
}
const sig = (p) => p ? `${p.t}:${p.cards.length}:${p.cards.slice().sort((a, b) => a - b).join(',')}` : 'pass';

check('ITEM-1 源码锁：pimcSamples 默认 0 + 只在 >0 时执行 + 模块导出完整', () => {
  const src = readFileSync(new URL('../guandan-ai.js', import.meta.url), 'utf8');
  assert(/pimcSamples\s*=\s*Number\.isFinite\(opts\.pimcSamples\)\s*\?\s*opts\.pimcSamples\s*:\s*0/.test(src),
    'pimcSamples 默认值不是 0（现役必须零回归）');
  assert(/import\s*\{\s*pimcWinRates\s*\}\s*from\s*'\.\/coach\/pimc\.js'/.test(src), '未接进 pimcWinRates');
  assert(/if\s*\(pimcSamples\s*>\s*0\s*&&\s*ctx\.hand\.length\s*<=\s*pimcMaxHands\)/.test(src), 'PIMC 执行门控缺失');
  const psrc = readFileSync(new URL('../coach/pimc.js', import.meta.url), 'utf8');
  assert(/export function hiddenPool/.test(psrc) && /export function dealWorlds/.test(psrc)
    && /export function pimcWinRates/.test(psrc) && /export function mulberry32/.test(psrc),
    'pimc.js 导出缺失');
});

/* 夹具：2027-01-03 自博弈随机残局的确定性快照（打 2 = level 15）
 * 我手 6 张（J♠ 10♥ J♥ Q♥ Q♥ 7♣），对家 4 张，上家 5 张，下家 4 张；其余 89 张已打出。 */
const level = 15;
const MY = [8, 22, 23, 24, 132, 157];
const P2 = [49, 34, 40, 119], E1 = [165, 141, 53, 126, 38], E3 = [56, 1, 153, 2];
const counts = [MY.length, E1.length, P2.length, E3.length];
const played = makeDeck().filter(x => !MY.includes(x) && !P2.includes(x) && !E1.includes(x) && !E3.includes(x));
const history = played.map(x => ({ seat: 0, cards: [x] }));
const ctx = {
  hand: MY.slice(), last: null, lastPlayer: null, nextSeat: 1, nextCount: counts[1],
  counts: counts.slice(), totalLeft: counts.reduce((a, b) => a + b, 0),
  history, passes: [],
};

check('ITEM-2 未知牌池口径：牌池张数 == 其他三家剩余总数，且不含我的手牌/已出牌', () => {
  const info = hiddenPool(MY, counts, history, 0);
  assert.equal(info.ok, true, '真实局面牌池应当对得上');
  assert.equal(info.pool.length, 13);
  assert.equal(info.need, 13);
  const seen = new Set(history.flatMap(h => h.cards));
  for (const c0 of info.pool) { assert.ok(!MY.includes(c0), '牌池混入我的手牌'); assert.ok(!seen.has(c0), '牌池混入已出牌'); }
  // 公开计数被篡改（对不上）时必须放弃，不许瞎猜
  const bad = hiddenPool(MY, [6, 9, 9, 9], history, 0);
  assert.equal(bad.ok, false, '计数与牌池不一致时应判不可用');
  assert.equal(dealWorlds(MY, [6, 9, 9, 9], history, 0, { samples: 4, seed: 7 }).worlds.length, 0);
});

check('ITEM-3 采样世界合法性 + 确定性：5 个世界逐家张数吻合、互斥、两次同种子一致', () => {
  const { worlds, info } = dealWorlds(MY, counts, history, 0, { samples: 5, seed: 20270103 });
  assert.equal(worlds.length, 5);
  for (const w of worlds) {
    assert.equal(w[0], null, '我的座位不应被采样');
    assert.equal(w[1].length, counts[1]);
    assert.equal(w[2].length, counts[2]);
    assert.equal(w[3].length, counts[3]);
    const all = [...w[1], ...w[2], ...w[3]];
    assert.equal(new Set(all).size, 13, '同一世界内出现重复牌');
    for (const c0 of all) assert.ok(info.pool.includes(c0), '采样出了牌池以外的牌');
  }
  const again = dealWorlds(MY, counts, history, 0, { samples: 5, seed: 20270103 }).worlds;
  assert.deepEqual(again, worlds, '同种子两次采样不一致（不可复现）');
});

check('ITEM-4 结果真值改写用例：默认出单7 → PIMC 启用出对J，且对J 的推演胜率显著更高', () => {
  const a0 = createAI(0, level, 'master');
  const p0 = a0.decide(ctx);
  assert.equal(sig(p0), sig({ t: 'single', cards: [157] }), `默认应出单7，实际 ${p0 ? comboText(p0, level) : 'pass'}`);
  const a1 = createAI(0, level, 'master', { pimcSamples: 16, pimcWeight: 150, pimcMaxHands: 8 });
  const p1 = a1.decide(ctx);
  assert.ok(p1 && p1.t === 'pair', `PIMC 应改写为对子，实际 ${p1 ? comboText(p1, level) : 'pass'}`);
  assert.ok(p1.cards.includes(8) && p1.cards.includes(23), `应出对J(8,23)，实际 ${p1.cards}`);
  const wr = pimcWinRates({
    hand: MY, ctx, level, seat: 0,
    cands: [{ play: p0 }, { play: p1 }, { play: null }], samples: 32, seed: 20270103,
  });
  assert.ok(wr && wr[1] > wr[0] + 0.2, `对J 胜率应明显高于单7：${wr}`);
  // 同局面两次调用必须一致（确定性）
  const p1b = createAI(0, level, 'master', { pimcSamples: 16, pimcWeight: 150, pimcMaxHands: 8 }).decide(ctx);
  assert.equal(sig(p1b), sig(p1), 'PIMC 启用后同局面两次决策不一致');
});

check('ITEM-5 默认零回归：默认引擎不留 pimc 账、推演不吞负值/非法牌', () => {
  const a0 = createAI(0, level, 'master');
  a0.decide(ctx);
  const sc = a0.__dbg.last?.scored || [];
  assert.ok(sc.length > 0, '调试账本为空');
  for (const x of sc) assert.ok(x.pimc == null, '默认引擎不应写 pimc 账（说明执行了搜索）');
  const a1 = createAI(0, level, 'master', { pimcSamples: 8, pimcWeight: 150, pimcMaxHands: 8 });
  const p1 = a1.decide(ctx);
  const legal = legalPlays(MY, null, level).some(x => x.t === p1.t && x.cards.length === p1.cards.length
    && x.cards.every(z => p1.cards.includes(z)));
  assert.ok(legal, 'PIMC 改写后出了非法牌');
  // simulate 终止性：空手/一边倒都不许死循环
  const r1 = simulate({ hands: [[c(5, 0)], [c(6, 0)], [], [c(4, 0)]], turn: 0, last: null, leader: -1, level, myTeam: 0 });
  assert.ok(r1 === 0 || r1 === 1);
  const r2 = simulate({ hands: [[], [c(6, 0)], [c(5, 0)], []], turn: 1, last: null, leader: -1, level, myTeam: 0 });
  assert.ok(r2 === 0 || r2 === 1);
});

console.log(`probe-v153: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
