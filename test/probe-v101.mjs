/* probe-v101（2026-12-16，fix101 · 用炸/同花顺压对家的普通牌）
 * 随机审计（5253 个跟牌场景）+ 自对弈：压对家分支 TIER>0 旧罚分
 *   aboutToWin ? -10 : -80
 * 压不住炸弹候选"手数下降+整组+natural"的加分 → AI 会拿 4 张炸去压对家的
 * 三个7/连对；对家只剩 ≤2 张（马上走完）时只罚 -10 更是符号反了。
 * 技巧页《慎接对家牌，不挡自家路》：不要压对家，唯一例外=自己出完这手就赢。
 * 用法：node test/probe-v101.mjs
 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { TIP_REF } from '../coach/explain.js';
import { readFileSync } from 'node:fs';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const assert = (c, m) => { if (!c) throw new Error(m); };
const isBoom = (c) => !!c && ['bomb', 'tonghua', 'saturn'].includes(c.t);

// 手牌：4张8炸 + 三K + 散牌（与随机审计命中的真实场景同型）
const HAND = [mk(8, 0), mk(8, 1), mk(8, 2), mk(8, 3),
  mk(13, 0), mk(13, 1), mk(13, 2), mk(4, 0), mk(6, 1), mk(9, 2), mk(10, 3), mk(11, 0), mk(12, 1)];
const P_TRIPLE7 = { t: 'triple', rank: 7, cards: [mk(7, 0), mk(7, 1), mk(7, 2)] };
const seenFor = (last) => { const s = new Array(196).fill(0); for (const c of (last?.cards || [])) s[c] = 1; return s; };
function run(hand, last, counts, lastPlayer = 2, lv = 11) {
  return B.advise({ myHand: hand, mySeat: 0, last, lastPlayer, partnerSeat: 2, counts,
    totalLeft: counts.reduce((a, b) => a + b, 0), log: noLog,
    mem: { countOf: (s) => (s === undefined ? counts[2] : (counts[s] ?? 0)), level: lv },
    seen: seenFor(last), level: lv, passes: [] });
}
const chosenFacts = (r) => ((B.__dbg.last?.scored || []).find(x => x.p === r.combo)?.facts || []).map(f => f.k);

check('S1 对家出三个7（对手3张）：不拿4张炸压对家，该过（随机审计原案）', () => {
  const r = run(HAND, P_TRIPLE7, [13, 3, 5, 26], 2, 11);
  assert(!isBoom(r.combo), `仍在炸对家：${r.combo ? C.comboText(r.combo, 11) : 'pass'}`);
  const bombs = ((B.__dbg.last?.scored || []).filter(x => ['bomb', 'tonghua', 'saturn'].includes(x.p.t)));
  assert(bombs.length >= 1, '这手牌应该至少有4张8炸候选');
  for (const b of bombs) {
    assert(b.keep === false, `炸候选 ${C.comboText(b.p, 11)} 没被剪掉（s=${b.s}）`);
    assert((b.facts || []).some(f => f.k === 'bombOverPartner' && f.urgent === 0), '炸候选缺 bombOverPartner 事实');
  }
  const story = (r.story || []).join(' ');
  assert(!/这炸必须开|这炸.*救命/.test(story), `文案还在劝开炸：${story.slice(-160)}`);
});

check('S2 对家剩2张（马上走完）只罚 -10 的符号错：更要让，绝不炸他', () => {
  const r = run(HAND, P_TRIPLE7, [13, 3, 2, 26], 2, 11);
  assert(!isBoom(r.combo), `对家快走完还在炸他：${r.combo ? C.comboText(r.combo, 11) : 'pass'}`);
  const bombs = ((B.__dbg.last?.scored || []).filter(x => ['bomb', 'tonghua', 'saturn'].includes(x.p.t)));
  for (const b of bombs) {
    assert(b.keep === false && (b.facts || []).some(f => f.k === 'bombOverPartner' && f.urgent === 1),
      '对家快走完的炸候选没有 urgent=1 的 bombOverPartner 剪枝');
  }
  const story = (r.story || []).join(' ');
  assert(/对家只剩 2 张|对家.*走完/.test(story), `没讲对家剩2张要喂他：${story.slice(0, 160)}`);
});

check('S3 对照：不误杀正常压对家——对家出单3，单4压得住就出单4', () => {
  const last = { t: 'single', rank: 3, cards: [mk(3, 0)] };
  const r = run(HAND, last, [13, 20, 2, 20], 2, 7);
  assert(r.combo && r.combo.t === 'single' && !isBoom(r.combo), `应出普通单张：实际 ${r.combo ? C.comboText(r.combo, 7) : 'pass'}`);
  assert(C.orderOfRank(C.rankOf(r.combo.cards[0]), 7) <= 6, `应是最小够压的单张，实际单${C.rankOf(r.combo.cards[0])}`);
});

check('S4 技巧页唯一例外：自己出完这手就走完——4张8炸压对家允许', () => {
  const r = run([mk(8, 0), mk(8, 1), mk(8, 2), mk(8, 3)], P_TRIPLE7, [4, 20, 10, 20], 2, 11);
  assert(r.combo && r.combo.t === 'bomb', `出完就赢该出炸：实际 ${r.combo ? C.comboText(r.combo, 11) : 'pass'}`);
  assert(!chosenFacts(r).includes('bombOverPartner'), '出完就赢不该挂 bombOverPartner 罚');
});

check('S5 对照：同一手牌/张数，对手（seat1）领三个7 仍然开炸', () => {
  const r = run(HAND, P_TRIPLE7, [13, 3, 5, 26], 1, 11);
  assert(r.combo && r.combo.t === 'bomb', `对手剩3张领三个7应开炸：实际 ${r.combo ? C.comboText(r.combo, 11) : 'pass'}`);
});

check('S6 源锁：剪枝/文案/技巧页映射在位', () => {
  const brain = readFileSync(new URL('../coach/brain.js', import.meta.url), 'utf8');
  assert(/add\('bombOverPartner', partnerHard \? -420 : \(partner\.aboutToWin \? -400 : -260\)\)/.test(brain), '压对家炸罚分缺失');
  assert(/bombOverPartner[\s\S]{0,200}?keep = false/.test(brain), '压对家炸未走剪枝 keep=false');
  assert(TIP_REF.bombOverPartner === 'dont-block-partner', 'TIP_REF 未挂《慎接对家牌，不挡自家路》');
});

console.log(`\nprobe-v101：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
