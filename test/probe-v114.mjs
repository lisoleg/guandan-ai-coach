/* probe-v114（2026-12-25，fix114 · 用户新截图「多一手多出很多单牌没必要吧」）
 *
 * 场景：打 2（lv=15），我 22 张 = 6张10炸 + 顺子4→8 + 三个3带对级牌2
 *   + 对J + 9♥9♦ + 6♠(第二副)6♦；王/8张K/4张A/4张级牌2 已出。
 * 对手出 555带33（或 444带55 / 333带44），唯一能压的普通牌型是
 * 「三个6带对9」——但 6 长在顺子 4→8 里，出完手数 6→7、顺子散成多张单牌。
 *
 * 根因：paybackBigPair(+55) 把嵌在「三个3带对级牌2」里的对2 误当成
 *   额外留着的一手稳牌权，既加 55 分又豁免 noHandsUp，把拆顺子涨手
 *   的三个6带对9 顶成首选（标题「只能这么压（手数会到7），要拆顺子4」）。
 * 修复：payback 只认【出牌前后都在最佳组牌里独立成一对】的大对/级牌对，
 *   嵌在别组里或靠拆别组才腾出来的都不算回收资产。
 *
 * 用法：node test/probe-v114.mjs
 */
import { readFileSync } from 'node:fs';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { arrangeHand } from '../coach/arrange.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const LV = 15;
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
const HAND = [
  mk(10,0), mk(10,1), mk(10,1,1), mk(10,2), mk(10,2,1), mk(10,3),
  mk(4,2), mk(5,0), mk(6,0), mk(7,0), mk(8,1),
  mk(3,1), mk(3,2), mk(3,3), mk(15,0), mk(15,2),
  mk(11,1), mk(11,0),
  mk(9,1), mk(9,2), mk(6,0,1), mk(6,2),
];
const LAST = [
  { t:'trio2', rank:5, trio:5, pair:3, cards:[mk(5,1),mk(5,2),mk(5,3),mk(3,0),mk(3,0,1)] },
  { t:'trio2', rank:4, trio:4, pair:5, cards:[mk(4,0),mk(4,1),mk(4,3),mk(5,1),mk(5,3)] },
  { t:'trio2', rank:3, trio:3, pair:4, cards:[mk(3,0),mk(3,0,1),mk(3,3),mk(4,1),mk(4,3)] },
];
function seenOf(last) {
  const seen = new Array(196).fill(0);
  for (const c of last.cards) seen[c]++;
  for (const d of [0, 1]) for (const s of [4, 5]) seen[mk(15, s, d)]++;
  for (const d of [0, 1]) for (const s of [1, 3]) seen[mk(15, s, d)]++;
  for (let i = 0; i < 4; i++) seen[mk(14, i % 4, Math.floor(i / 4))]++;
  for (const d of [0, 1]) for (const s of [0, 1, 2, 3]) seen[mk(13, s, d)]++;
  return seen;
}
function run(hand, last, seenMut) {
  const seen = seenOf(last);
  if (seenMut) seenMut(seen);
  return B.advise({ myHand: hand, mySeat: 0, partnerSeat: 2, last, lastPlayer: 3,
    counts: [hand.length, 23, 17, 18], totalLeft: hand.length + 58,
    seen, level: LV, log: noLog, mem: createMemory(LV, 0, hand), passes: [] });
}
const is66699 = (p) => p && p.t === 'trio2' && p.trio === 6 && p.pair === 9;

check('ITEM-J1 三种桌面三带二都劝「不要」，不出拆顺子的三个6带对9', () => {
  for (const last of LAST) {
    const r = run(HAND, last);
    if (!r.pass || is66699(r.combo)) {
      throw new Error(`桌面 ${C.comboText(last, LV)} 仍出 ${r.combo ? C.comboText(r.combo, LV) : '不要'}：${r.headline}`);
    }
  }
});

check('ITEM-J2 三个6带对9 命中 noHandsUp 剪枝，且无 paybackBigPair 假账', () => {
  run(HAND, LAST[0]);
  const x = (B.__dbg.last.scored || []).find(y => is66699(y.p));
  if (!x) throw new Error('三个6带对9 没进 scored');
  const ks = (x.facts || []).map(f => f.k);
  if (x.keep) throw new Error('拆顺子涨手的三个6带对9 仍 keep=true');
  if (!ks.includes('noHandsUp')) throw new Error('未命中 noHandsUp');
  if (ks.includes('paybackBigPair')) throw new Error('仍把嵌在三带二里的级牌对算成回收资产');
});

check('ITEM-J3 组牌口径：级牌对2 原本嵌在「三个3带对级牌」里，不是独立对子', () => {
  const gs = arrangeHand(HAND, LV).groups || [];
  const own = gs.filter(g => g.cards.some(c => !C.isJoker(c) && !C.isWildCard(c, LV) && C.rankOf(c) === LV));
  if (!(own.length === 1 && own[0].kind === 'trio2')) {
    throw new Error(`级牌对2 的分组应嵌在 trio2，实际 ${own.map(g => g.kind).join(',')}`);
  }
});

check('ITEM-J4 正例不误伤：独立对K 时假账判定不触发，候选不被误剪', () => {
  /* 把级牌对2 换独立对K、并拆掉三个3（避免组牌拿对K 当三带二的带牌） */
  const hand2 = HAND.map(c => c === mk(15,0) ? mk(13,0)
    : c === mk(15,2) ? mk(13,1) : c === mk(3,3) ? mk(4,1) : c);
  const r = run(hand2, LAST[0], (s) => { s[mk(13,0)] = 0; s[mk(13,1)] = 0; });
  const gs = arrangeHand(hand2, LV).groups || [];
  const own = gs.filter(g => g.cards.some(c =>
    !C.isJoker(c) && !C.isWildCard(c, LV) && C.rankOf(c) === 13));
  if (!(own.length === 1 && own[0].kind === 'pair' && own[0].cards.length === 2)) {
    throw new Error('正例里对K 应独立成 pair');
  }
  const x = (B.__dbg.last.scored || []).find(y => is66699(y.p));
  if (!x || !x.keep) throw new Error('有独立对K 时拆顺子候选被 paybackFake/noHandsUp 误剪');
  if (r.pass) throw new Error('有独立对K 真能收回牌权时仍劝不要');
});

check('ITEM-J5 劝不要的文案不许拿嵌组对子当「能收回牌权」', () => {
  const r = run(HAND, LAST[0]);
  const all = [r.headline || '', ...(r.reasons || []), ...(r.story || [])].join(' ');
  if (/手里还留着对2|对2能自己拿回牌权|对2.*稳牌权/.test(all)) {
    throw new Error(`文案拿嵌在三带二里的对2 当回收资产：${all.slice(-220)}`);
  }
  if (!/手数反而涨到 7|要拆顺子4/.test(all)) throw new Error(`没讲清手数与拆顺子的账：${all.slice(-220)}`);
});

check('ITEM-J6 版本唯一口径：package.json / Android / iOS 三端一致', () => {
  const v = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  const g = readFileSync(new URL('../android/app/build.gradle', import.meta.url), 'utf8');
  const p = readFileSync(new URL('../ios/App/App.xcodeproj/project.pbxproj', import.meta.url), 'utf8');
  if (!g.includes(`versionName "${v}"`)) throw new Error('Android versionName 与 package.json 不一致');
  if (!p.includes(`MARKETING_VERSION = ${v};`)) throw new Error('iOS MARKETING_VERSION 与 package.json 不一致');
});

console.log(`\nprobe-v114：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
