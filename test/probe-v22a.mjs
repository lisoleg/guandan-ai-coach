/** probe-v22a —— 复现"有单6+顺子+散8，开局建议出8不出6"（v0.22 已修，锁住）
 * fix57-N（2026-12-01）：旧构造的"顺子23456"违规（2 不参与顺子），且 LV=2
 * 不是合法级牌（打2 的级牌 rank=15）——旧探针一直空转报"✗ 又是出 15"。
 * 换成合法构造：顺子34567♠ + 单6♦ + 散8♦，期望开局清最散的单6。 */
import { mkCard, rankOf, comboText } from '../guandan-core.js';
import { advise } from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';
import { analyzeGuard } from '../coach/protect.js';
import { arrangeHand } from '../coach/arrange.js';

const LV = 15;   // 打2：level = 级牌 rank（本代码库约定）
const handOf = (spec) => spec.map(([r, s]) => mkCard(r, s, 0));

// 顺子 34567（黑桃）+ 单6♦ + 散8♦ + K炸 + 王等
const hand = handOf([
  [3, 0], [4, 0], [5, 0], [6, 0], [7, 0],    // 顺子 34567 ♠
  [6, 2],                                    // 单6♦
  [8, 2],                                    // 散8♦
  [13, 0], [13, 1], [13, 2], [13, 3],        // K炸
  [15, 1],                                   // 红桃2 癞子
  [14, 2], [14, 3],                          // 对A
  [15, 4],                                   // 小王
  [9, 2], [10, 2], [11, 2],                  // 散 9 10 J
]);
console.log('手牌张数:', hand.length);

const groups = arrangeHand(hand, LV).groups;
console.log('一键理牌分组:');
for (const g of groups) console.log('  ', g.kind, g.cards.map(c => rankOf(c)).join(','));

const guard = analyzeGuard(hand, LV);
const mem = createMemory(LV, 0, hand);
const log = createMatchLog(0, LV);
const r = advise({
  myHand: hand, mySeat: 0, last: null, lastPlayer: null, partnerSeat: 2,
  counts: [hand.length, 27, 27, 27], totalLeft: 108, log, mem, seen: [], level: LV, passes: [],
});
console.log('\n建议:', r.combo ? comboText(r.combo, LV) : 'pass');
console.log('推荐牌实体:', r.combo?.cards.map(c => rankOf(c) + ':' + (c % 10)).join(' '));
const whyArr = Array.isArray(r.why) ? r.why : Array.isArray(r.story) ? r.story : [String(r.text ?? '')];
console.log('为什么:', whyArr.join('\n  '));
console.log('\n手数 before=', r.minHands ?? '?', 'after=', r.afterHands ?? '?');

const single6 = r.combo && r.combo.t === 'single' ? r.combo : null;
console.log(single6 ? (rankOf(single6.cards[0]) === 6 ? '✔ 出了6' : '✗ 又是出 ' + rankOf(single6.cards[0])) : '(非单张推荐)');
