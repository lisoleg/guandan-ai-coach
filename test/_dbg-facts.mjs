import { mkCard, comboText } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';
const mk = (r, s, d = 0) => mkCard(r, s, d);
const hand = [mk(5,1),mk(6,1),mk(7,1),mk(8,1),mk(9,1),mk(10,1),mk(11,1),mk(12,1),mk(13,1),mk(15,1),
  mk(10,0),mk(10,3),mk(11,0),mk(11,3),mk(12,0),mk(12,3),
  mk(3,0),mk(3,3),mk(4,0),mk(4,2),mk(5,0),mk(14,2)];
const last = { t:'single', rank:14, cards:[mk(14,2,1)] };
const mem = createMemory(15, 0, hand);
const log = createMatchLog(0, 15);
advise({ myHand: hand, mySeat: 0, last, lastPlayer: 3, partnerSeat: 2, counts:[22,15,16,15], totalLeft: 108, log, mem, seen: [mk(14,2,1)], level: 15, passes: [] });
const top = __dbg.last.scored.find(x => x.p.t === 'single');
console.log('级牌候选 facts:', JSON.stringify(top.facts));
console.log('级牌候选 why:', top.why);
console.log('brk=', top.brk && top.brk.text, '| keep=', top.keep);
