/* probe-v128（2026-12-28，fix128 · 用户"要敢于拆牌，根据最佳组牌来拆，不仅仅是三张的情况"）
 *
 * 根因：fix126 的最佳组牌豁免（trioLocked）只挂在"跟对拆三张"一处，且判据
 * 只查"剩余张在不在最佳组牌的组里"——查不出"剩余张所在的组被候选抽走了同伴"
 * （三个J出对J剩孤J 会误放行）。其余拆结构罚点（跟单拆对/拆三张、拆连对/
 * 钢板跟小牌）完全不接最佳组牌账：出散Q/散K（最佳组牌里本来就是散张，
 * 根本没拆任何东西）也按"拆对/拆三张"罚。
 * 修复：新增 noNewOrphans 零拆损判据——候选碰到的非散张组的残余成员，
 * 重排后各自仍有归宿（或残余为空）＝没有任何拆损，敢于出；三处罚点
 * （跟单拆对/拆三张、跟对拆三张、拆连对/钢板跟小牌）统一接入。
 *
 * 用法：node test/probe-v128.mjs
 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import * as A from '../coach/arrange.js';
import { createMemory } from '../guandan-partner.js';
import { readFileSync } from 'node:fs';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log('  ✅', name); }
  catch (e) { fail++; console.log('  ❌', name, '——', e.message); }
};
const assert = (c, m) => { if (!c) throw new Error(m || 'assert'); };

const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
const mkHand = (ranks, LV) => {
  const seen = new Set(); const hand = [];
  for (const r of ranks) {
    let s = 0, d = 0;
    while (seen.has(mk(r, s, d))) { s = (s + 1) % 4; if (s === 0) { s = 1; d = d ? 0 : 1; } }
    const c = mk(r, s, d); seen.add(c); hand.push(c);
  }
  return hand;
};
const advise = (hand, last, LV) => B.advise({
  myHand: hand, mySeat: 0, last, lastPlayer: 3, partnerSeat: 2,
  counts: [hand.length, 20, 17, 20], totalLeft: 108 - hand.length - 57, log: noLog,
  mem: createMemory(LV, 0, hand), seen: new Array(216).fill(0), level: LV, passes: [],
});

/* ── S1：同花顺占一张Q + 散Q，跟单9 ──
 * 组牌：同花顺 8-9-10-J-Q（Q♥ 在内）+ 顺子 4-5-6-7-8 + 散 Q♠。
 * 出散Q♠ 跟单 9：最佳组牌里它本来就是散张，根本没拆任何东西——
 * 旧版按"手上两张Q（cnt0>=2）拆对"罚；fix128 零拆损 → 不罚。
 * 出同花顺里的 10/J 仍按拆同花顺拦（真拆）。 */
const h1 = mkHand([4, 5, 6, 7, 8, 8, 9, 10, 11, 12, 12], 2);

check('ITEM-Y1 组牌：同花顺 8-J 占一张Q，另一张Q 是散张', () => {
  const g = A.arrangeHand(h1, 2).groups;
  const th = g.find(x => x.kind === 'tonghua' && x.cards.some(c => C.rankOf(c) === 12));
  assert(th, `没有占Q的同花顺：${g.map(x => x.kind + ':' + x.label).join(' | ')}`);
  assert((g.filter(x => x.kind === 'single' && x.cards.some(c => C.rankOf(c) === 12))).length === 1,
    '散张里应恰有一张Q（另一张在同花顺里）');
});

check('ITEM-Y2 跟单9：推荐出散Q（零拆损敢出，不再按"拆对Q"罚）', () => {
  const r = advise(h1, { t: 'single', rank: 9, cards: [mk(9, 1)], len: 1 }, 2);
  assert(r.combo && r.combo.t === 'single' && C.rankOf(r.combo.cards[0]) === 12,
    `应出单Q，实际 ${r.combo ? C.comboText(r.combo, 2) : '不要'}：${(r.text || '').slice(0, 80)}`);
  assert(!/拆|散架/.test(r.text || ''), '文案仍按拆牌解释');
});

check('ITEM-Y3 散Q候选不挂 pairBreakRisky；同花顺里的 10/J 仍被拦（真拆不误放）', () => {
  advise(h1, { t: 'single', rank: 9, cards: [mk(9, 1)], len: 1 }, 2);
  const sc = B.__dbg.last?.scored || [];
  const q = sc.find(x => x.p.t === 'single' && C.rankOf(x.p.cards[0]) === 12);
  assert(q, '候选里没有单Q');
  assert(q.keep, '散Q 候选被否');
  assert(!(q.facts || []).some(f => f.k === 'pairBreakRisky'), `散Q 仍被罚拆对：${JSON.stringify(q.facts)}`);
  for (const rk of [10, 11]) {
    const x = sc.find(y => y.p.t === 'single' && C.rankOf(y.p.cards[0]) === rk);
    if (x) assert(!x.keep, `同花顺里的单${rk} 应被拦（真拆），却放行了`);
  }
});

/* ── S2（负例）：真对K（无结构占用），跟单9 出单K ──
 * 最佳组牌：同花顺 4-8 + 对K——出单K 是真拆对（剩孤K），
 * 防止零拆损判据过宽把真拆也放行。 */
const h2 = mkHand([4, 5, 6, 7, 8, 8, 13, 13, 9], 2);

check('ITEM-Y4 真对K 跟单9：仍挂 pairBreakRisky（防过宽）', () => {
  advise(h2, { t: 'single', rank: 9, cards: [mk(9, 1)], len: 1 }, 2);
  const sc = B.__dbg.last?.scored || [];
  const k = sc.find(x => x.p.t === 'single' && C.rankOf(x.p.cards[0]) === 13);
  assert(k, '候选里没有单K');
  assert((k.facts || []).some(f => f.k === 'pairBreakRisky'),
    `真拆对K 没有罚分：${JSON.stringify(k.facts)}`);
});

/* ── S3（负例）：真三张Q（无结构占用），跟对9 出对Q ──
 * 最佳组牌：三张Q 整组——出对Q 剩孤Q 是真拆（fix47 原始诉求）。
 * fix128 之前 trioLocked 会误放行（剩余Q在 triple 组里）；现在
 * noNewOrphans 查"组被候选抽走同伴"→ 残余Q重排是散张 → 仍罚。 */
const h3 = mkHand([4, 5, 6, 7, 8, 12, 12, 12, 20], 2);

check('ITEM-Y5 真三张Q 跟对9：仍挂 pairFromTrioFollow（fix47 语义保留）', () => {
  advise(h3, { t: 'pair', rank: 9, cards: [mk(9, 1), mk(9, 2)], len: 2 }, 2);
  const g = A.arrangeHand(h3, 2).groups;
  assert(g.some(x => x.kind === 'triple' && x.cards.every(c => C.rankOf(c) === 12)),
    `组牌里应有三个Q整组：${g.map(x => x.kind + ':' + x.label).join(' | ')}`);
  const sc = B.__dbg.last?.scored || [];
  const pq = sc.find(x => x.p.t === 'pair' && C.rankOf(x.p.cards[0]) === 12);
  assert(pq, '候选里没有对Q');
  assert((pq.facts || []).some(f => f.k === 'pairFromTrioFollow'),
    `真拆三张Q 没有罚分：${JSON.stringify(pq.facts)}`);
});

/* ── S4：顺子占一张Q + 对Q，跟对9 ──
 * 组牌：顺子 8-Q（Q♥ 在内）+ 对Q（另两张）——fix126 的原始场景，
 * 在 noNewOrphans 新判据下必须继续成立。 */
const h4 = mkHand([4, 5, 6, 7, 8, 9, 10, 11, 12, 12, 12, 20], 2);

check('ITEM-Y6 顺子占Q+对Q 跟对9：出对Q、不挂 pairFromTrioFollow（fix126 回归）', () => {
  const r = advise(h4, { t: 'pair', rank: 9, cards: [mk(9, 1), mk(9, 2)], len: 2 }, 2);
  const sc = B.__dbg.last?.scored || [];
  const pq = sc.find(x => x.p.t === 'pair' && C.rankOf(x.p.cards[0]) === 12);
  assert(pq, '候选里没有对Q');
  assert(pq.keep, '对Q 候选被否');
  assert(!(pq.facts || []).some(f => f.k === 'pairFromTrioFollow'),
    `对Q 仍被罚拆三张：${JSON.stringify(pq.facts)}`);
  assert(r.combo && r.combo.t === 'pair' && C.rankOf(r.combo.cards[0]) === 12,
    `应出对Q，实际 ${r.combo ? C.comboText(r.combo, 2) : '不要'}`);
});

/* ── Z7：源码静态契约——noNewOrphans 三处罚点统一接入 ── */
check('ITEM-Y7 源码：noNewOrphans 定义 + 三处罚点接入（含连对/钢板）', () => {
  const code = readFileSync(new URL('../coach/brain.js', import.meta.url), 'utf8');
  assert(/const noNewOrphans = \(cand\) =>/.test(code), '缺 noNewOrphans 零拆损判据');
  const body = code.slice(code.indexOf('const noNewOrphans'), code.indexOf('const noNewOrphans') + 900);
  assert(/damaged/.test(body) && /arrangeHand\(myHand\.filter/.test(body),
    'noNewOrphans 未实现"被碰组残余成员重排验归宿"');
  assert(/cnt0 >= 2 && !noNewOrphans\(p\)/.test(code), '跟单拆对/拆三张罚分未接零拆损豁免');
  assert(/cnt0 >= 3 && !noNewOrphans\(p\)/.test(code), '跟对拆三张罚分未接零拆损豁免');
  assert(/&& !noNewOrphans\(p\)\) \{/.test(code), '连对/钢板罚分未接零拆损豁免');
  assert(/bestTrioRanks\.has\(r3\)/.test(code), '三带二拆牌账 bestTrioRanks 门禁丢失（fix126 回归）');
});

if (fail) { console.log(`\nprobe-v128: ${pass} pass / ${fail} fail`); process.exit(1); }
console.log(`\nprobe-v128: ${pass} pass / 0 fail`);
