/* probe-v126（2026-12-28，fix126 · 用户"这里完全可以出对Q，三个Q不是最佳组牌，因为一张Q放在顺子里了，对A也一样，一定要考虑最佳组牌"）
 *
 * 根因：跟对子候选的"拆三张"罚分（pairFromTrioFollow）用自然张数 cnt0>=3 判定，
 * 只有 trioLocked（剩下那张已被硬牌组占用）才豁免；而 trioLocked 只认
 * ['tonghua','saturn','bomb']，漏了顺子/连对/钢板/三带二等最佳组牌里的软结构。
 * 实测手牌（打3，♥3 逢人配）最佳组牌：同花顺 7-8-10-J+配、三连对 2-3-4、
 * 顺子 10-J-Q-K-A、对A、对Q、对8、单7、单5——一张Q、一张A 已排进顺子，
 * 剩下两张本就是现成对子；但引擎仍按"三个Q/三个A"罚分，把对Q压成不要，
 * 提示写成"能压这手的是对Q，但它要把手上的三个Q拆开……"。
 * 同理 trio2PairBorrow 也会把"顺子里拿走一张"的 AAA/QQQ 当成还能凑三带二的三头。
 * 修复：trioLocked 改为"剩余牌只要落在最佳组牌任一非散张组里就不算孤张"；
 * 三带二拆牌账只认最佳组牌里真实成立的三头（bestTrioRanks）。
 *
 * 用法：node test/probe-v126.mjs
 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import * as A from '../coach/arrange.js';
import { createMemory } from '../guandan-partner.js';
import { readFileSync } from 'node:fs';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const LV = 3;                      // 本局打 3，♥3 为逢人配
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log('  ✅', name); }
  catch (e) { fail++; console.log('  ❌', name, '——', e.message); }
};
const assert = (c, m) => { if (!c) throw new Error(m || 'assert'); };

/* 截图 24 张手牌（打3，♥3 逢人配）：7 8 10 J 3★ 2 2 3 3 4 4 10 J Q K A A A Q Q 8 8 7 5 */
const ranks = [7, 8, 10, 11, 3, 15, 15, 3, 3, 4, 4, 10, 11, 12, 13, 14, 14, 14, 12, 12, 8, 8, 7, 5];
const suitsArg = [1, 0, 0, 0, 1, 2, 0, 2, 2, 1, 0, 1, 1, 2, 0, 2, 3, 1, 3, 0, 2, 0, 3];
const wild = mk(3, 1, 0);
const others = []; ranks.forEach((r, i) => { if (i !== 4) others.push(r); });
const seen = new Set([wild]);
const hand = [wild];
others.forEach((r, i) => {
  let s = suitsArg[i], d = 0;
  while (seen.has(mk(r, s, d))) { if (d === 0) d = 1; else { s = (s + 1) % 4; d = 0; } }
  const c = mk(r, s, d); seen.add(c); hand.push(c);
});
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
const advise = (last = { t: 'pair', rank: 9, cards: [mk(9, 0), mk(9, 2)], len: 2 }) => B.advise({
  myHand: hand, mySeat: 0, last, lastPlayer: 3, partnerSeat: 2,
  counts: [24, 20, 17, 9], totalLeft: 85, log: noLog,
  mem: createMemory(LV, 0, hand), seen: new Array(216).fill(0), level: LV, passes: [],
});

check('ITEM-Z1 最佳组牌：顺子 10-J-Q-K-A 用掉一张Q/一张A，剩对Q、对A 各自成组', () => {
  assert(hand.length === 24 && new Set(hand).size === 24, '手牌构造有重复/数量不对');
  const g = A.arrangeHand(hand, LV).groups;
  const sh = g.find(x => x.kind === 'shunzi' && x.cards.some(c => C.rankOf(c) === 12) && x.cards.some(c => C.rankOf(c) === 14));
  assert(sh, `组牌里没有含Q和A的顺子：${g.map(x => x.kind + ':' + x.label).join(' | ')}`);
  assert(g.some(x => x.kind === 'pair' && x.cards.length === 2 && x.cards.every(c => C.rankOf(c) === 12)), '组牌里没有现成对Q');
  assert(g.some(x => x.kind === 'pair' && x.cards.length === 2 && x.cards.every(c => C.rankOf(c) === 14)), '组牌里没有现成对A');
  assert(!g.some(x => (x.kind === 'triple' || x.kind === 'trio2') && x.cards.filter(c => C.rankOf(c) === 12).length >= 3), '组牌里不该有三个Q整组');
});

check('ITEM-Z2 跟对9：提示出对Q（不再按"三个Q拆开"劝不要）', () => {
  const r = advise();
  assert(r.combo && r.combo.t === 'pair' && C.rankOf(r.combo.cards[0]) === 12,
    `应出对Q，实际 ${r.combo ? C.comboText(r.combo, LV) : 'PASS'}：${(r.text || '').slice(0, 80)}`);
  assert(!/三个Q拆开|拆开.*三个Q/.test(r.text || ''), '文案仍按"拆三个Q"解释');
});

check('ITEM-Z3 对Q候选不再挂 pairFromTrioFollow：不把顺子里那张Q当"剩余孤张"', () => {
  advise();
  const sc = B.__dbg.last?.scored || [];
  const pq = sc.find(x => x.p.t === 'pair' && C.rankOf(x.p.cards[0]) === 12);
  assert(pq, '候选里没有对Q');
  assert(pq.keep, '对Q 候选被否');
  assert(!(pq.facts || []).some(f => f.k === 'pairFromTrioFollow'), `对Q 仍被罚拆三张：${JSON.stringify(pq.facts)}`);
});

check('ITEM-Z4 对A同理：不再挂 pairFromTrioFollow（对A与对Q同一口径）', () => {
  advise();
  const sc = B.__dbg.last?.scored || [];
  const pa = sc.find(x => x.p.t === 'pair' && C.rankOf(x.p.cards[0]) === 14);
  assert(pa, '候选里没有对A');
  assert(pa.keep, '对A 候选被否');
  assert(!(pa.facts || []).some(f => f.k === 'pairFromTrioFollow'), `对A 仍被罚拆三张：${JSON.stringify(pa.facts)}`);
});

check('ITEM-Z5 三带二拆牌账只认最佳组牌里真实成立的三头（对10/对J 不误报 trio2PairBorrow）', () => {
  advise();
  const sc = B.__dbg.last?.scored || [];
  for (const rank of [10, 11]) {
    const p = sc.find(x => x.p.t === 'pair' && C.rankOf(x.p.cards[0]) === rank);
    if (!p) continue;
    assert(!(p.facts || []).some(f => f.k === 'trio2PairBorrow'),
      `对${rank} 被误报能和"三个Q/三个A"凑三带二：${JSON.stringify(p.facts)}`);
  }
});

check('ITEM-Z6 源码：拆牌豁免为 noNewOrphans 零拆损判据（fix128 泛化 + fix131 整组保全）+ bestTrioRanks 门禁', () => {
  // 直接读取源码做静态契约（防止以后有人把软结构从豁免名单里删回去）
  const code = readFileSync(new URL('../coach/brain.js', import.meta.url), 'utf8');
  assert(/const noNewOrphans = \(cand\) =>/.test(code),
    '缺 noNewOrphans 零拆损判据（fix128 应替代 trioLocked）');
  const body = code.slice(code.indexOf('const noNewOrphans'), code.indexOf('const noNewOrphans') + 2200);
  assert(/kind !== 'single' && g2\.kind !== 'wild'/.test(body),
    'noNewOrphans 未对残余成员验非散张归宿');
  assert(/const wholeKept = damaged\.filter\(g => g\.kind === 'liandui' \|\| g\.kind === 'gangban'\)/.test(body),
    'noNewOrphans 缺 fix131 钢板/三连对整组保全判据');
  assert(/cnt0 >= 3 && !noNewOrphans\(p\)/.test(code), '跟对拆三张罚分未接 noNewOrphans 豁免');
  assert(/cnt0 >= 2 && !noNewOrphans\(p\)/.test(code), '跟单拆对/拆三张罚分未接 noNewOrphans 豁免');
  assert(/const bestTrioRanks = new Set\(\)/.test(code), '缺 bestTrioRanks（最佳组牌真实三头集合）');
  assert(/n3 === 3 && bestTrioRanks\.has\(r3\)/.test(code), '三带二拆牌账未接入 bestTrioRanks');
});

if (fail) { console.log(`\nprobe-v126: ${pass} pass / ${fail} fail`); process.exit(1); }
console.log(`\nprobe-v126: ${pass} pass / 0 fail`);
