/* probe-v129（2026-12-28，fix129 · 用户"继续深入仔细地审查代码，持续迭代，修复bug和优化AI"）
 *
 * 本轮为全码深扫轮：brain.js 主打分路径（4574 行）、guandan-core.js、
 * guandan-game.js、guandan-teach.js、guandan-partner.js、js/yield.js、
 * js/partner-score.js 逐文件审读，确认 4 处真实缺陷并修复：
 *   ① partnerFeelScore 让牌账双计——missedYield 在两个循环里各数一遍，
 *      结算页"该让没让：N 次"虚报两倍（guandan-game.js:1140 结算真实调用）；
 *   ② comboTextSafe(best.play.cards, L) 传参错——传牌 id 数组而非 combo 对象，
 *      comboTextSafe 对数组取不到 t/rank/high，搭档话术恒显示"牌"（4 处）；
 *   ③ readSignals 信号1 文案与数据源相反——history 只有出牌记录（无过牌），
 *      判据是"该座位最后两手都在出X"，旧文案却写"连续两轮没跟X"；
 *   ④ judgeMyPlay 死分支——出牌生效后 teach() 因 turn!==0 早退，
 *      t.window/t.combo 两句点评永不触发（无守卫）。
 *
 * 用法：node test/probe-v129.mjs
 */
import * as C from '../guandan-core.js';
import { partnerFeelScore, explainPartnerMove, createMemory } from '../guandan-partner.js';
import { readSignals } from '../guandan-teach.js';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log('  ✅', name); }
  catch (e) { fail++; console.log('  ❌', name, '——', e.message); }
};
const assert = (c, m) => { if (!c) throw new Error(m || 'assert'); };
const mk = (r, s, d = 0) => C.mkCard(r, s, d);

/* ── S1：partnerFeelScore 双计修复 ──
 * 构造 matchLog 替身：我的出牌里 2 手 missedYield、1 手 yielded。
 * 修复前 stats.missed === 4（两个循环各数一遍），修复后必须 === 2；
 * 扣分明细同步（"有 2 次你本可以不压"），yieldScore 分母 yieldable=3。 */
const fakeLog = {
  myPlays: () => [
    { missedYield: true },
    { yielded: true },
    { missedYield: true },
    { stolePartnerWin: false },
  ],
  partnerPlays: () => [],
  finishRank: null,
};
check('ITEM-Z1 partnerFeelScore：missedYield 不再双计（2 手该让没让 → missed===2）', () => {
  const feel = partnerFeelScore(fakeLog, 0, 2, { level: 2 });
  assert(feel.stats.missed === 2, `stats.missed=${feel.stats.missed}，应为 2（旧版双计为 4）`);
  assert(feel.stats.yieldCount === 1, `stats.yieldCount=${feel.stats.yieldCount}，应为 1`);
});
check('ITEM-Z2 partnerFeelScore：扣分明细按真实次数讲（"有 2 次"不是"有 4 次"）', () => {
  const feel = partnerFeelScore(fakeLog, 0, 2, { level: 2 });
  const d = (feel.deductions || []).find(x => /次你本可以不压/.test(x.text));
  assert(d, '缺"本可以不压"扣分项');
  assert(d.text.includes('2 次') && !d.text.includes('4 次'), `文案虚报：${d.text}`);
});
check('ITEM-Z3 partnerFeelScore：yieldScore 分母正确（yieldable=3 而非 5）', () => {
  const feel = partnerFeelScore(fakeLog, 0, 2, { level: 2 });
  /* yieldScore = round(20 * 1/3) = 7（旧版 1/5 = 4） */
  assert(feel.breakdown.yieldScore === 7, `yieldScore=${feel.breakdown.yieldScore}，应为 7（1/3×20）`);
});

/* ── S2：comboTextSafe 传参修复（搭档话术不再恒显示"牌"） ──
 * explainPartnerMove 的四个调用点必须传 combo 对象（有 .cards/.t/.rank），
 * 传牌 id 数组会让 comboTextSafe 落到 shapeCn(undefined)='牌'。 */
check('ITEM-Z4 源码契约：comboTextSafe 不再传牌 id 数组（best.play.cards）', () => {
  const code = readFileSync(new URL('../guandan-partner.js', import.meta.url), 'utf8');
  assert(!/comboTextSafe\(best\.play\.cards/.test(code),
    '仍存在 comboTextSafe(best.play.cards, ...) 传参错误');
  assert(/comboTextSafe\(best\.play, L\)/.test(code), '应改为传 combo 对象 best.play');
});
check('ITEM-Z5 explainPartnerMove：bestText 输出真实牌型名（不是"牌"）', () => {
  const LV = 2;
  const play = { t: 'shunzi', high: 8, cards: [mk(4,0), mk(5,0), mk(6,0), mk(7,0), mk(8,0)] };
  const partner = { seat: 2, left: 10, aboutToWin: false, strongShape: 'pair', biggestValue: 0, biggest: null };
  const a = explainPartnerMove({
    best: { play, cost: 0, reason: ['测试理由'], beatsAllSeen: true },
    mine: null, partner, mem: { level: LV, countOf: () => 20 }, myHand: play.cards,
    lastCombo: null, seatOfLast: 3, mySeat: 0,
  });
  assert(a.bestText === '顺子 4→8', `bestText="${a.bestText}"，应为"顺子 4→8"`);
  const one = explainPartnerMove({
    best: { play, cost: 0, reason: ['测试理由'], beatsAllSeen: true },
    mine: null, partner, mem: { level: LV, countOf: () => 20 }, myHand: play.cards,
    lastCombo: play, seatOfLast: 2, mySeat: 0,
  });
  assert(!/出牌顺着他走/.test(one.oneliner) && one.oneliner.includes('顺子'),
    `oneliner 恒显示"牌"：${one.oneliner}`);
});

/* ── S3：readSignals 信号1 文案纠偏 ──
 * history 只有出牌记录：某座位最后两手都是单张5 → 判据命中，
 * 文案必须是"连续两手都在出"，绝不能出现"没跟"（旧版语义与数据源相反）。 */
check('ITEM-Z6 readSignals 信号1：文案与数据源一致（不再说"没跟"）', () => {
  const c1 = C.mkCard(5, 0, 0), c2 = C.mkCard(5, 1, 0);
  const hist = [
    { seat: 1, cards: [c1], combo: { t: 'single', rank: 5, cards: [c1] } },
    { seat: 1, cards: [c2], combo: { t: 'single', rank: 5, cards: [c2] } },
  ];
  const sigs = readSignals(hist, 2, 0);
  const s1 = sigs.find(x => x.skill === 'watch_pass');
  assert(s1, '连续两手同型应命中信号1');
  assert(!/没跟/.test(s1.text), `文案仍与数据源相反：${s1.text}`);
  assert(/连续两手都在出/.test(s1.text), `文案应为"连续两手都在出"口径：${s1.text}`);
});
check('ITEM-Z7 源码契约：readSignals 不再有"没跟"话术', () => {
  const code = readFileSync(new URL('../guandan-teach.js', import.meta.url), 'utf8');
  assert(!/没跟/.test(code), 'guandan-teach.js 仍残留"没跟"文案');
});

/* ── S4：judgeMyPlay 死分支守卫 ──
 * 静态契约：t.window/t.combo 的引用必须被 tHasAdvice 守卫——
 * teach() 在出牌生效后早退返回占位对象，无守卫就是永不触发的死代码。 */
check('ITEM-Z8 源码契约：judgeMyPlay 的 window/combo 点评有 tHasAdvice 守卫', () => {
  const code = readFileSync(new URL('../guandan-game.js', import.meta.url), 'utf8');
  assert(/const tHasAdvice = !!\(t && t\.combo && t\.combo\.cards/.test(code), '缺 tHasAdvice 守卫');
  assert(/tHasAdvice && t\.window/.test(code) && /tHasAdvice && after === before/.test(code),
    'window/combo 两句点评未挂守卫');
});

console.log(`\nprobe-v129: ${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
