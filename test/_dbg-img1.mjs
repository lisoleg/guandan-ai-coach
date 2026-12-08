import { mkCard, comboText } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';
const mk = (r, s, d = 0) => mkCard(r, s, d);
// img1: 左手AI(3)领 三个10带对8，开局，我27张
const hand = [
  mk(12,1),mk(12,0),mk(12,3),mk(12,2),            // QQQQ
  mk(3,0),mk(3,1),mk(3,2),mk(3,3),                // 3333
  mk(6,0),mk(6,1),mk(7,0),mk(7,1),                // 66 77
  mk(8,0),mk(8,1),mk(9,0),mk(9,1),mk(9,2),mk(9,3),// 88 9999
  mk(14,0),mk(14,1),                              // AA
  mk(4,0),mk(4,1),                                // 44
  mk(13,0),mk(11,0),mk(8,2),mk(5,0),              // K J 8 5
  mk(17,5),mk(16,4)                               // 大王小王
];
const last = { t:'trio2', rank:10, trio:10, pair:8, cards:[mk(10,0),mk(10,1),mk(10,2),mk(8,0),mk(8,1)] };
const mem = createMemory(15, 0, hand);
const log = createMatchLog(0, 15);
const r = advise({ myHand: hand, mySeat: 0, last, lastPlayer: 3, partnerSeat: 2, counts:[27,27,27,27], totalLeft: 108, log, mem, seen: [], level: 15, passes: [] });
console.log('建议:', r.combo ? comboText(r.combo, 15) : '不要', '| pass=', r.pass);
(r.story||[]).slice(2,5).forEach((s,i) => console.log(` story[${i+2}]:`, s.slice(0,120)));
console.log('--- 候选 top6:');
for (const x of (__dbg.last.scored||[]).slice(0, 6)) console.log(' ', comboText(x.p,15), 's=', Math.round(x.s), 'keep=', x.keep);
