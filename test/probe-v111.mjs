/* probe-v111（2026-12-24，六张截图：牌力标定 + 四手决策）
 * 锁定：同张数均值中心化牌力、逐轮波动收敛、图3~图6 四手决策。 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { handPower } from '../coach/tactics.js';
import { createMemory } from '../guandan-partner.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const LV = 15;
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
const advise = (hand, counts) => {
  const mem = createMemory(LV, 0, hand);
  const r = B.advise({ myHand: hand, mySeat: 0, last: null, lastPlayer: -1, partnerSeat: 2,
    counts, totalLeft: counts.reduce((a, b) => a + b, 0), log: noLog, mem,
    seen: new Array(196).fill(0), level: LV, passes: [] });
  return r.combo ? C.comboText(r.combo, LV) : 'PASS';
};
const img1 = [mk(5,0),mk(5,1),mk(5,2),mk(5,3),mk(14,0),mk(14,1),mk(14,2),mk(15,0),mk(15,2),mk(15,3),
  mk(6,0),mk(6,1),mk(6,2),mk(7,0),mk(7,1),mk(7,2),mk(10,0),mk(10,1),mk(11,0),mk(11,1),
  mk(12,0),mk(12,1),mk(3,0),mk(3,1)];
const img2 = [mk(14,0),mk(14,1),mk(14,2),mk(14,3),mk(15,3)];
const img3 = [mk(14,0),mk(14,1),mk(14,2),mk(14,3),mk(12,0),mk(12,1),mk(12,2),mk(12,3),mk(8,3),mk(15,3),mk(4,1)];
const img4 = [mk(14,0),mk(14,1),mk(14,2),mk(14,3),mk(15,3),mk(5,3)];
const img5 = [mk(14,0),mk(14,1),mk(14,2),mk(14,3),mk(15,3)];
const img6 = [mk(4,0),mk(5,0),mk(7,0),mk(8,0),mk(15,1),mk(9,1),mk(9,3),mk(10,0),mk(10,3),mk(10,1),
  mk(11,1),mk(11,3),mk(12,0),mk(12,1),mk(12,3),mk(14,1),mk(14,2),mk(5,1),mk(5,2),mk(5,3),
  mk(7,1),mk(7,3),mk(15,2),mk(13,0),mk(4,3),mk(3,1),mk(15,4)];

console.log('S1 牌力：按同张数随机均值归一，不再小牌虚低/大牌虚高');
{
  const p1 = handPower(img1, LV), p2 = handPower(img2, LV);
  check('S1a 24 张 5 手 1 炸不该 99 分（<90）', () => {
    if (p1.score >= 90) throw new Error(`img1=${p1.score}`);
  });
  check('S1b 5 张 AAAA+级牌2 不该 38 分（>=75）', () => {
    if (p2.score < 75) throw new Error(`img2=${p2.score}`);
  });
  check('S1c 两手强牌与 24 张强牌分差收敛（<20）', () => {
    if (Math.abs(p2.score - p1.score) >= 20) throw new Error(`img1=${p1.score} img2=${p2.score}`);
  });
}

console.log('S2 逐轮波动：同一手牌每走一张，牌力不剧烈跳变');
{
  let seed = 4242;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  let maxJump = 0, sum = 0, n = 0;
  for (let t = 0; t < 40; t++) {
    const deck = C.makeDeck().slice();
    for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    const h = deck.slice(0, 27);
    let prev = handPower(h, LV).score;
    for (let k = 1; k <= 6; k++) {
      const cur = handPower(h.slice(0, 27 - k), LV).score;
      const d = Math.abs(cur - prev);
      maxJump = Math.max(maxJump, d); sum += d; n++;
      prev = cur;
    }
  }
  check('S2a 连续走 1 张平均 |Δ| < 9（旧版 9.9）', () => {
    if (sum / n >= 9) throw new Error(`平均 ${(sum / n).toFixed(1)}`);
  });
  check('S2b 单次 |Δ| < 40（旧版 54）', () => {
    if (maxJump >= 40) throw new Error(`max=${maxJump}`);
  });
}

console.log('S3 图3/图4/图5：留级牌收官、不拆炸保单牌、单2后炸收');
check('S3a 图3 右手剩 8 张：出单4 留级牌2 收', () => {
  const r = advise(img3, [11, 8, 15, 15]);
  if (r !== '4') throw new Error(`选了 ${r}`);
});
check('S3b 图4 右手剩 5 张：出小单5 不拆 AAAA 炸', () => {
  const r = advise(img4, [6, 5, 13, 13]);
  if (r !== '5') throw new Error(`选了 ${r}`);
});
check('S3c 图5 收尾：出单级牌2，炸弹殿后', () => {
  const r = advise(img5, [5, 4, 0, 13]);
  if (r !== '级牌') throw new Error(`选了 ${r}`);
});

console.log('S4 图6：逢人配锁在同花顺，三张10 的孤张可当单10 清掉');
check('S4a 图6 领出单10', () => {
  const r = advise(img6, [27, 27, 27, 27]);
  if (r !== '10') throw new Error(`选了 ${r}`);
});
check('S4b 逢人配自由时仍按准炸保护（不把三张10 当死孤张）', () => {
  const h = [mk(10,0), mk(10,1), mk(10,3), mk(15,4), mk(3,0), mk(4,0), mk(5,0), mk(6,0), mk(7,0)];
  const mem = createMemory(LV, 0, h);
  const r = B.advise({ myHand: h, mySeat: 0, last: null, lastPlayer: -1, partnerSeat: 2,
    counts: [9, 27, 27, 27], totalLeft: 90, log: noLog, mem,
    seen: new Array(196).fill(0), level: LV, passes: [] });
  const why = JSON.stringify(r.story?.why || []);
  if (why.includes('凑不成准炸')) throw new Error(`自由逢人配却说凑不成准炸：${why}`);
});

console.log(`\nprobe-v111：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
