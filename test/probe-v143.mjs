/* probe-v143 —— fix143：残局"两手链可被接住"口径修正 + forecast 同花顺被炸压制的大小基准
 * 用户指令：继续push代码和改进ai 修复bug。
 * 修复点（旧码对照均能复现失败）：
 *   ① guandan-ai.js leftoverContestable：
 *      - 对子/三张"外面能接"必须外面真有 ≥2/≥3 张同点（旧版把散单加起来凑数，
 *        单张小王也计入对子的 ≥2）；
 *      - trio2 的比较基准用三头点（旧版取全部实体牌最大——555+QQ 被当 Q 大小）；
 *      - 双王火箭能压一切非炸牌型、也能压炸弹——旧版漏算，炸弹两手链会被误判
 *        "外面接不住"而随便走，其实对手双王一压就翻盘。
 *   ② coach/forecast.js beatersCount：bomb/tonghua 的大小基准用 combo.rank/high——
 *      旧版拿 cards[0]（同花顺的最低张），我方 9-K 同花顺会被 10×5 的炸"压住"误判。
 *   ③ forecastPlay 新增 bombsOut（外面可能还有几组炸弹），explain 的
 *      "外面压不住、能拿到牌权"在有炸时补一句问号。 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import assert from 'node:assert';
import { makeDeck, mkCard } from '../guandan-core.js';
import { buildMemory } from '../guandan-ai.js';
import { __test as AI } from '../guandan-ai.js';
import { forecastPlay } from '../coach/forecast.js';
import { __test as exTest } from '../coach/explain.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LV = 15;   // 打2
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name}\n     ${e.message}`); }
};
const mk = (r, s, d) => mkCard(r, s, d ?? 0);

/* 造 mem：除 hand 之外全部算"已出"（外面只剩 keep 里指定的牌） */
function seenMem(rest, keep) {
  const hand = [...rest, ...keep];
  const hist = [];
  for (const c of makeDeck()) if (!hand.includes(c)) hist.push({ cards: [c] });
  return buildMemory(hist, LV);
}

console.log('probe-v143');

/* ── Z1 对子口径：外面只有散单 → 接不住；有真对 → 接得住 ── */
check('ITEM-Z1 对Q 两手链：外面只有单K/单A → false；外面有对K → true', () => {
  const rest = [mk(12, 0), mk(12, 1)];
  const m1 = seenMem(rest, [mk(13, 0), mk(14, 0)]);
  assert.equal(AI.leftoverContestable(rest, LV, m1, [1, 3], [3, 1, 0, 1]), false,
    '散单 K+A 凑不成对子，旧版 biggerThan>=2 误判接得住');
  const m2 = seenMem(rest, [mk(13, 0), mk(13, 1)]);
  assert.equal(AI.leftoverContestable(rest, LV, m2, [1, 3], [3, 1, 0, 1]), true,
    '外面真有对K，应判接得住');
});

/* ── Z2 trio2 口径：比较基准用三头点；外面散单 7/8/9 凑不成三张 ── */
check('ITEM-Z2 trio2 555+66：外面只有散单 7/8/9 → false；外面有三张7 → true', () => {
  const rest = [mk(5, 0), mk(5, 1), mk(5, 2), mk(6, 0), mk(6, 1)];
  const m1 = seenMem(rest, [mk(7, 0), mk(8, 0), mk(9, 0)]);
  assert.equal(AI.leftoverContestable(rest, LV, m1, [1, 3], [3, 1, 0, 1]), false,
    '散单 7/8/9 凑不成三张，旧版 biggerThan>=3 误判接得住');
  const m2 = seenMem(rest, [mk(3, 0), mk(7, 0), mk(7, 1), mk(7, 2)]);
  assert.equal(AI.leftoverContestable(rest, LV, m2, [1, 3], [3, 1, 0, 1]), true,
    '外面有三张7，可组 777+X 压 555+66，应判接得住');
});

/* ── Z3 炸弹 + 双王火箭：外面只有双王 → 火箭能压炸 → true ── */
check('ITEM-Z3 炸弹两手链：外面只有双王（火箭）→ true（旧版漏算火箭）', () => {
  const rest = [mk(5, 0), mk(5, 1), mk(5, 2), mk(5, 3)];
  const m = seenMem(rest, [mk(15, 4), mk(15, 5)]);
  assert.equal(AI.leftoverContestable(rest, LV, m, [1, 3], [4, 1, 0, 1]), true,
    '双王火箭能压炸弹，旧版漏算判"接不住"');
});

/* ── Z4 同花顺被炸压制：我方 9-K 同花顺（high=K），外面 5 张 10 的炸压不了 ── */
check('ITEM-Z4 forecast 同花顺 beaters：9-K 同花顺外面 10×5 炸 → beaters=0（旧版误判 5）', () => {
  const sf = [mk(9, 0), mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0)];
  const seen = new Array(196).fill(0);
  const hand = [...sf];
  const poolCards = [];
  for (const c of makeDeck()) {
    if (hand.includes(c)) continue;
    seen[c] = 1;                                  // 其余全部已出
  }
  // 外面只留 5 张 10（第二副 10♠ + 四张花色 10）
  const tens = [mk(10, 1), mk(10, 2), mk(10, 3), mk(10, 0, 1), mk(10, 1, 1)];
  for (const c of tens) seen[c] = 0;
  const f = forecastPlay(hand, { t: 'tonghua', cards: sf, high: 13 }, LV, { seen, oppMin: 10 });
  assert.equal(f.beaters, 0, `10×5 炸压不了 K 高的同花顺，旧版按低张 9 比较误判 beater=${f.beaters}`);
  assert.equal(f.bombsOut, 1, `外面 5 张 10 是一组炸弹，bombsOut=${f.bombsOut}`);
});

/* ── Z5 explain forecast 句：有炸补问号、无炸保持原文 ── */
check('ITEM-Z5 explain forecast：bombsOut=2 且压不住 → 句子含「2 组炸弹可能在外」；无炸不加', () => {
  const s1 = exTest.sent({ k: 'forecast', gap: 2, beaters: 0, bombsOut: 2, ahead: 0 });
  assert(/2 组炸弹可能在外/.test(s1), `缺炸弹问号：${s1}`);
  assert(/还差 2 次牌权/.test(s1), `缺数字：${s1}`);
  const s2 = exTest.sent({ k: 'forecast', gap: 2, beaters: 0, ahead: 0 });
  assert(!/炸弹/.test(s2), `无炸不应提炸弹：${s2}`);
  assert(s2.includes('能拿到牌权'), `原文案丢了：${s2}`);
});

/* ── Z6 源码锁：leftoverContestable 新口径 / bombsOutCount / brain fact 带 bombsOut ── */
check('ITEM-Z6 源码锁：rocketOut/higherRankLeft、bombsOutCount、fact.bombsOut', () => {
  const ai = readFileSync(join(ROOT, 'guandan-ai.js'), 'utf8');
  assert(/rocketOut = \(\)/.test(ai), 'guandan-ai.js 缺 rocketOut');
  assert(/higherRankLeft = \(need, ord\)/.test(ai), 'guandan-ai.js 缺 higherRankLeft');
  const fc = readFileSync(join(ROOT, 'coach/forecast.js'), 'utf8');
  assert(/export function bombsOutCount/.test(fc), 'forecast.js 缺 bombsOutCount');
  assert(/play\.high \?\? Math\.max/.test(fc), 'beatersCount 未用 high 作同花顺大小基准');
  const br = readFileSync(join(ROOT, 'coach/brain.js'), 'utf8');
  assert(/bombsOut: f\.bombsOut/.test(br), 'brain forecast fact 缺 bombsOut');
});

console.log(`probe-v143 结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
