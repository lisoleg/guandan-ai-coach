/* probe-v82（2026-12-10，fix82 用户截图"应该解释下为什么不出单牌6……按最佳组牌有
 * 一个单牌6，当然6可以留着666的可能，但拆了667788就会多出一个对子，而对子已经
 * 不少不好走了"）
 *
 * 核心：备选单张"拆一张6"的账要按真实牌面讲三件事——
 *   ① 抽走三张里的一张，只剩对6、还白搭一张单6（对子堆里又多一门难走的对子）；
 *   ② 三个6配癞子本来能凑炸（准炸），抽掉就没了；
 *   ③ 手数差、外面能压几张照旧按实数写（fix77 已锁）。
 * 场景沿用 probe-v77 的 27 张截图局面（打2、♥2 癞子、6 三张、7 三张、8 两张）。
 */
import { readFileSync } from 'node:fs';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const LV = 15;
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const ctx = (o) => ({
  mySeat: 0, partnerSeat: 2, level: LV, seen: [], passes: [], totalLeft: 108,
  log: { partnerPlays: () => [] },
  mem: { countOf: (s) => (s === undefined ? 27 : 27), level: LV },
  endgame: null, ...o,
});

console.log('probe-v82');

const H = [
  mk(3, 3), mk(3, 0),
  mk(5, 0), mk(6, 0), mk(7, 0),
  mk(15, 1), // 红桃级牌 = 逢人配
  mk(14, 3), mk(14, 3, 1), mk(14, 1), mk(14, 2),
  mk(9, 2), mk(10, 2), mk(11, 3), mk(12, 0), mk(13, 1),
  mk(5, 3), mk(5, 1), mk(5, 2),
  mk(15, 2), mk(15, 0),
  mk(8, 3), mk(8, 1),
  mk(6, 2), mk(6, 2, 1),
  mk(13, 0),
  mk(7, 0, 1), mk(7, 3),
];
const r = B.advise(ctx({ myHand: H, counts: [27, 27, 27, 27] }));
const s = (r.story || []).join(' ');
const aq = (r.story || []).find(l => /还一个选择是拆一张6/.test(l)) || '';

check('S1 备选仍讲"拆一张6"（fix77 不回归）', () => {
  if (!aq) throw new Error(`备选6不在提示里：${s.slice(0, 200)}`);
});

check('S2 讲清"抽一张只剩对6、白搭单6、对子已多"', () => {
  if (!/只剩对6/.test(aq)) throw new Error(`没讲只剩对6：${aq}`);
  if (!/白搭一张单6/.test(aq)) throw new Error(`没讲白搭单6：${aq}`);
  if (!/对子已经不少/.test(aq)) throw new Error('没讲对子已经不少');
});

check('S3 讲清"三个6配癞子能凑炸、抽一张就没了"', () => {
  if (!/三个6配癞子本来能凑炸/.test(aq)) throw new Error(`没讲666准炸：${aq}`);
  if (!/抽一张只剩对6/.test(aq)) throw new Error('没讲抽掉准炸后只剩对6');
});

check('S4 手数差与压牌数仍按实数写（fix77 不回归）', () => {
  if (!/多花 3 手（6→9）/.test(aq)) throw new Error(`手数差不是真值：${aq}`);
  if (!/58 张比它大/.test(aq)) throw new Error('被压张数口径变了');
});

check('S5 总长不过 620 护栏', () => {
  const n = (r.story || []).join('').length;
  if (n > 620) throw new Error(`总长 ${n} 超护栏`);
});

/* 对照场景：手里没有癞子时，不许凭空说"配癞子能凑炸" */
check('S6 没有癞子时不说"配癞子能凑炸"', () => {
  const H2 = H.filter(c => c !== mk(15, 1));
  const r2 = B.advise(ctx({ myHand: H2, counts: [26, 27, 27, 27] }));
  const s2 = (r2.story || []).join(' ');
  if (/配癞子本来能凑炸/.test(s2)) throw new Error('无癞子却说能凑炸');
});

/* 源码闸门：新字段只能从真实牌面算，不许硬编码数字 */
check('S7 准炸判定按实战张数（trioBefore===3 && wildN>0）', () => {
  const src = readFileSync(new URL('../coach/brain.js', import.meta.url), 'utf8');
  if (!/trioBefore === 3 && wildN > 0/.test(src))
    throw new Error('准炸判定丢了实战张数条件');
});

console.log(`结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exitCode = 1;
