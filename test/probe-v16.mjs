/* v0.16 反馈复现探针：4 个用户截图场景 + 诊断输出 */
import { mkCard, rankOf, comboText } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { createMatchLog } from '../guandan-log.js';
import { createMemory } from '../guandan-partner.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const J = (big, d = 0) => mkCard(99, big ? 5 : 4, d);   // 王
const LV = 3;   // 打3（红桃3=癞子）

const ctxBase = (hand, last, lastPlayer) => ({
  myHand: hand, mySeat: 0, last, lastPlayer,
  partnerSeat: 2, counts: [hand.length, 12, 18, 13], totalLeft: 27,
  log: createMatchLog(0, LV), mem: createMemory(LV, 0, hand), seen: [], level: LV, passes: [],
});

const run = (name, hand, last, lastPlayer = 1) => {
  const r = advise(ctxBase(hand, last, lastPlayer));
  console.log(`\n===== ${name} =====`);
  console.log('建议:', r.combo ? comboText(r.combo, LV) + ' [' + r.combo.cards.map(c => rankOf(c)).join(',') + ']' : '(过)', '| pass=' + r.pass);
  console.log('text:', r.text);
  const d = __dbg.last;
  if (d) {
    console.log('精算池 top:', d.top.map(p => comboText(p, LV)).join(' | '));
    for (const x of d.scored.slice(0, 6)) {
      console.log(`  s=${x.s.toFixed(0)} keep=${x.keep ? 1 : 0} split=${x.split ? (x.split.soft ? 'soft' : 'hard') : '-'} ${comboText(x.p, LV)} :: ${x.why.slice(0, 2).join(' / ')}`);
    }
  }
};

// 场景1（截图打2改造为打3无关）：桌上三个J，手握 AAA + QQ + 四大王 + 3456 + 红桃癞
run('场景1: 三个J 在桌, 手握 AAA+QQ',
  [J(0, 0), J(0, 1), J(1, 0), J(1, 1), mk(3, 0), mk(4, 0), mk(5, 0), mk(6, 0), mk(3, 1), mk(14, 0), mk(14, 1), mk(14, 2), mk(12, 0), mk(12, 1)],
  { t: 'triple', rank: 11, cards: [mk(11, 0), mk(11, 1), mk(11, 2)] }, 1);

// 场景2: 桌上 5张炸8，手握天然同花顺 ♠9-K
run('场景2: 5张炸8 在桌, 手握 ♠9-K 同花顺',
  [mk(9, 0), mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0), mk(3, 0, 1), mk(5, 0), mk(5, 1), mk(5, 2), mk(9, 1), mk(12, 1)],
  { t: 'bomb', len: 5, rank: 8, cards: [mk(8, 0), mk(8, 1), mk(8, 2), mk(8, 3), mk(8, 0, 1)] }, 1);

// 场景3: 桌上单张4（左手AI），手握小王+8,9 等一堆
run('场景3: 单张4 在桌, 手握 8,9,10,J,Q,K,A,小王',
  [mk(8, 0), mk(9, 0), mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0), mk(14, 0), J(0), mk(5, 0), mk(6, 0), mk(7, 0), mk(4, 1), mk(4, 2), mk(7, 2), mk(10, 1), mk(11, 1), mk(9, 1), mk(6, 1), mk(5, 1), mk(13, 1)],
  { t: 'single', rank: 4, cards: [mk(4, 0)] }, 3);

{
  const LV8 = 8;
  const hand = [mk(15, 0), mk(15, 1), mk(15, 2), mk(7, 0)];
  const r = advise({
    myHand: hand, mySeat: 0, last: null, lastPlayer: null,
    partnerSeat: 2, counts: [4, 2, 6, 8], totalLeft: 27,
    log: createMatchLog(0, LV8), mem: createMemory(LV8, 0, hand), seen: [], level: LV8, passes: [],
  });
  console.log(`\n===== 场景4: 自由领出 222+7 (打8) =====`);
  console.log('建议:', r.combo ? comboText(r.combo, LV8) : '(过)', '| text:', r.text);
}
