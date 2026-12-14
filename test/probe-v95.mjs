/* probe-v95（2026-12-14，fix95：用户三条实战反馈）
 *
 * F2（A 层，真 bug）：截图"三个4拆的是三带二，关键是拿不到牌权还多出一对7不值，
 *   三个A好像可以考虑"。dumpTinyTrio2（fix80）的"手里有回收牌权的大牌"用
 *   rankOf(c)>=14 判断——把"锁在三张里的三个A"也算成能单独打出的回收牌。
 *   但三个A 绑成三张时，拿它压就是拆自己的大三头，收不回牌权，只剩白扔的一对7。
 *   probe-v80 S6 只测了"完全没有大牌"，漏掉了"有大牌但锁死"这个中间态。
 *
 * F1（C 层，博弈风格）：手上只剩炸弹+同花顺，先出小炸骗对手炸、再用同花顺压回。
 *   依赖对手真跟炸；单例不写规则，进 casebook 标 deferred，同原则满 3 例再升。
 *   S4 锁住当前行为（先甩同花顺）不是认可它，是防止风格分歧被误当 bug 硬改。
 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const ctx = (o) => {
  const cnt = o.counts || [o.myHand.length, 20, 18, 16];
  return { mySeat: 0, partnerSeat: 2, seen: [], passes: [], tributeCount: 0,
    log: { partnerPlays: () => [], partnerPassed: () => false }, endgame: null,
    mem: { countOf: (s) => (s === undefined ? cnt[2] : (cnt[s] ?? 0)), level: 5 },
    counts: cnt, totalLeft: cnt[0] + cnt[1] + cnt[2] + cnt[3], ...o };
};
const hasFact = (x, k) => (x.facts || []).some(f => f.k === k);
const scored = () => B.__dbg.last.scored || [];
const trio2Of = (trio) => scored().find(x => x.p.t === 'trio2' && x.p.trio === trio);

/* 手里三个4+对7、三个A+对10：A 全锁在三张里，没有独立回收牌 */
const LOCKED_A = [mk(4, 0), mk(4, 1), mk(4, 2), mk(7, 0), mk(7, 1),
  mk(14, 0), mk(14, 1), mk(14, 2), mk(10, 0), mk(10, 1)];
/* 同样牌型，但回收牌是"单2+小王"——fix80 原场景必须保住 */
const FREE_RECAP = [mk(4, 0), mk(4, 1), mk(4, 2), mk(7, 0), mk(7, 1),
  mk(9, 0), mk(9, 1), mk(9, 2), mk(10, 0), mk(10, 1), mk(2, 0), mk(17, 4)];
/* 只剩 炸弹 + 同花顺：F1 博弈分歧的场景 */
const BOMB_TH = [mk(4, 0), mk(4, 1), mk(4, 2), mk(4, 3),
  mk(9, 0), mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0)];

check('S1 三个A锁死在三张里：44477 不再带 dumpTinyTrio2（A 层 bug 已修）', () => {
  B.advise(ctx({ myHand: LOCKED_A, level: 5, counts: [10, 20, 18, 16] }));
  const x = trio2Of(4);
  if (!x) throw new Error('找不到 444 带的三带二候选');
  if (hasFact(x, 'dumpTinyTrio2')) throw new Error('三个A锁死仍被当成回收牌权大牌');
});

check('S2 同手牌：首选改成三个A带对10（大三头能拿牌权）', () => {
  const r = B.advise(ctx({ myHand: LOCKED_A, level: 5, counts: [10, 20, 18, 16] }));
  if (!(r.combo && r.combo.t === 'trio2' && r.combo.trio === 14))
    throw new Error(`首选 ${r.combo && r.combo.t}，三头=${r.combo && r.combo.trio}，应为三个A带对`);
});

check('S3 真有独立回收牌（小王/单2）：dumpTinyTrio2 仍触发（fix80 不回归）', () => {
  B.advise(ctx({ myHand: FREE_RECAP, level: 5, counts: [12, 20, 18, 16] }));
  const x = trio2Of(4);
  if (!x) throw new Error('找不到 444 带的三带二候选');
  if (!hasFact(x, 'dumpTinyTrio2')) throw new Error('真有小王却关掉了极小三头先抛');
});

check('S4 只剩炸弹+同花顺：当前仍先甩同花顺（F1 是 C 层，不硬改）', () => {
  const r = B.advise(ctx({ myHand: BOMB_TH, level: 5, counts: [9, 18, 18, 17] }));
  if (!(r.combo && r.combo.t === 'tonghua'))
    throw new Error(`首选 ${r.combo && r.combo.t}，与锁住的当前行为不符`);
});

check('S5 证书仍然平账：本轮改动只动 add 的条件，不动账本结构', () => {
  B.advise(ctx({ myHand: LOCKED_A, level: 5, counts: [10, 20, 18, 16] }));
  for (const x of scored()) {
    const sum = (x.parts || []).reduce((a, b) => a + b.d, 0) + (x.restScore || 0);
    if (Math.abs(sum - x.s) > 1e-6) throw new Error(`${x.p.t} 证书不平 Σ=${sum} s=${x.s}`);
  }
});

console.log(`probe-v95：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
