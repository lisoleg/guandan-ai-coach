/* probe-v77：fix77 探针（2026-12-09）
 * 用户："要解释的应该是为什么不出单张6，我理解对子3可以用对2级牌收，拆对5根本不用考虑"
 * 局面：打2、27 张、自由出牌（截图 19:13）
 *   ① 备选该讲"拆一张6"（6 在三连对里，看着像单张）——不是"拆一张5"
 *   ② 5 是四张（炸弹坯），抽一张出来打是拆炸，玩家不考虑，不许当备选讲
 *   ③ 备选的手数差要写真实值（6→9 是 3 手，不许写"多花一手"）
 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const L = 15;
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};
const txt = (r) => (r.story || []).join(' ');
const ctx = (o) => ({
  mySeat: 0, partnerSeat: 2, level: L, seen: [], passes: [], totalLeft: 108,
  log: { partnerPlays: () => [] },
  mem: { countOf: (s) => (s === undefined ? 27 : (o.counts || [27, 27, 27, 27])[s] ?? 27), level: L },
  endgame: null, ...o,
});

console.log('probe-v77');

/* ── 复现场景：27 张，自由出牌 ──
 * 点数分布 3x2 5x4 6x3 7x3 8x2 9/10/J/Q 各1 Kx2 Ax4 2x3 = 27（与截图候选按钮一致） */
const H = [
  mk(3, 3), mk(3, 0),                                    // 3 两张
  mk(5, 0), mk(6, 0), mk(7, 0),                          // 梅花 5 6 7
  mk(15, 1),                                             // 红桃级牌 = 逢人配
  mk(14, 3), mk(14, 3, 1), mk(14, 1), mk(14, 2),         // A 四张
  mk(9, 2), mk(10, 2), mk(11, 3), mk(12, 0), mk(13, 1),  // 9 10 J Q K
  mk(5, 3), mk(5, 1), mk(5, 2),                          // 5 三张
  mk(15, 2), mk(15, 0),                                  // 级牌 2 两张
  mk(8, 3), mk(8, 1),                                    // 8 两张
  mk(6, 2), mk(6, 2, 1),                                 // 6 两张
  mk(13, 0),                                             // K
  mk(7, 0, 1), mk(7, 3),                                 // 7 两张
];
const r = B.advise(ctx({ myHand: H, counts: [27, 27, 27, 27] }));
const s = txt(r);

check('S1 备选要回答"为什么不出单张6"', () => {
  if (!/还一个选择是拆一张6/.test(s)) throw new Error(`没回答单6：${s.slice(-140)}`);
});

check('S2 5 是四张炸弹坯，不许当"拆一张5"的备选讲', () => {
  if (/拆一张5/.test(s)) throw new Error('又去讲拆5了（玩家明确说不考虑）');
});

check('S3 手数差写真实值（6→9 是 3 手）', () => {
  const m = s.match(/多花 (\d+) 手（(\d+)→(\d+)）/);
  if (!m) throw new Error('没有带真实差值的的手数账');
  if (Number(m[1]) !== Number(m[3]) - Number(m[2])) throw new Error(`差值对不上：${m[0]}`);
  if (/多花一手/.test(s)) throw new Error('还留着"多花一手"的硬编码措辞');
});

check('S4 拆组代价要讲清（三连对散了）', () => {
  if (!/三连对6就散了|三连对6 就散了/.test(s)) throw new Error('没说清拆的是什么组');
});

/* ── 对照：三张里抽一张（v72 S1c 同型）仍要讲"拆一张9" ── */
{
  const H2 = [
    mk(4, 0), mk(4, 0, 1), mk(5, 2), mk(5, 2, 1), mk(6, 3), mk(6, 2),
    mk(7, 1), mk(8, 2),
    mk(9, 0), mk(9, 1), mk(9, 3),
    mk(10, 2), mk(10, 1),
    mk(11, 1), mk(11, 1, 1), mk(12, 2), mk(12, 2, 1),
    mk(13, 1), mk(13, 1, 1),
    mk(14, 0), mk(14, 2), mk(14, 3),
    mk(3, 3), mk(3, 3, 1), mk(3, 0),
  ];
  const s2 = txt(B.advise(ctx({ myHand: H2, counts: [25, 23, 21, 26] })));
  check('S5 三张里抽一张（9）仍按原口径讲——没有被本轮的规则挤掉', () => {
    if (!/还一个选择是拆一张9/.test(s2)) throw new Error('v72 S1c 场景被挤掉');
  });
}

/* ── 对照②：领对3、手上捏着对2（级牌对）——"用对2收回来"必须讲出来 ── */
{
  const H3 = [
    mk(3, 0), mk(3, 3), mk(5, 0), mk(5, 1), mk(8, 0), mk(8, 1), mk(9, 0), mk(9, 1),
    mk(11, 0), mk(11, 1), mk(13, 0), mk(13, 1), mk(15, 2), mk(15, 0),
    mk(4, 2), mk(6, 2), mk(7, 2), mk(10, 2), mk(12, 2), mk(14, 2),
  ];
  const r3 = B.advise(ctx({ myHand: H3, counts: [20, 27, 27, 27] }));
  const s3 = txt(r3);
  check('S6 领对3要讲"对2(级牌)能把牌权收回来"', () => {
    if (!/领小对被压也不怕/.test(s3)) throw new Error(`没讲回收账：${s3.slice(0, 160)}`);
    if (!/对2/.test(s3) || !/收回来|有打有收/.test(s3)) throw new Error('没点名"对2"能收回来');
  });
}

console.log(`结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
