/* probe-v136.mjs — fix136（2026-12-31 截图反馈六连）
 * 图1 对家AI开局直接领级牌2；图2 跟单J 有 K/A 却出级牌2；图3 自由领出有散单6却出9；
 * 图4 三个10带对Q 烧掉能跑的大对；图6 右手AI 7777 5555 6 对手剩1/2张却先出单6。
 *
 * 用法：node test/probe-v136.mjs
 */
import assert from 'node:assert/strict';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { createAI } from '../guandan-ai.js';
import { createMemory } from '../guandan-partner.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const LV = 15;                    // 打2
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
const rep = (cs) => cs.map(c => {
  const s = C.suitOf(c), r = C.rankOf(c);
  return s === 4 ? '小王' : s === 5 ? '大王' : `${r === 15 ? '2' : r === 14 ? 'A' : r === 13 ? 'K' : r === 12 ? 'Q' : r === 11 ? 'J' : r}${['♠','♥','♦','♣'][s]}`;
}).join(' ');
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};

/* outside: {rank: 外面剩几张} 或 {SJ:1, BJ:2}；其余全标已出 */
function makeSeen(hand, outside) {
  const inHand = new Set(hand);
  const seen = new Array(196).fill(0);
  const byKey = new Map();
  for (const c of C.makeDeck()) {
    if (inHand.has(c)) continue;
    const s = C.suitOf(c), r = C.rankOf(c);
    const k = s === 4 ? 'SJ' : s === 5 ? 'BJ' : r;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(c);
  }
  for (const [k, cs] of byKey) {
    const keep = outside[k] ?? 0;
    for (let i = keep; i < cs.length; i++) seen[cs[i]] = 1;
  }
  return seen;
}
const advise = (hand, seen, o) => B.advise({
  myHand: hand, mySeat: 0, last: null, lastPlayer: null, lastWon: false,
  partnerSeat: 2, counts: [hand.length, 23, 13, 21], totalLeft: hand.length + 57, log: noLog,
  mem: createMemory(LV, 0, hand), seen, level: LV,
  passes: [], tributeCount: 0, tributeToPartner: [], endgame: null,
  ...o,
});

console.log('probe-v136');

/* ── A 图2：跟单J，手握K/A却烧级牌2 ── */
const H2 = [
  mk(11,0), mk(11,1), mk(11,3), mk(11,3,1),
  mk(8,1), mk(8,2), mk(8,2,1), mk(8,3),
  mk(3,0), mk(4,0), mk(5,3), mk(6,0), mk(7,1),
  mk(10,0), mk(10,3), mk(10,3,1),
  mk(12,1), mk(12,3),
  mk(3,1), mk(3,2),
  mk(15,3), mk(14,2), mk(13,0), mk(9,1), mk(6,3), mk(4,4),
];
const SEEN2 = makeSeen(H2, { SJ:0, BJ:0, 15:5, 14:6, 13:6, 12:4, 11:3, 10:4, 9:5, 8:3, 7:5, 6:5, 5:5, 4:5, 3:4 });
const LAST_J = { t: 'single', rank: 11, cards: [mk(11,0,1)] };

check('ITEM-A1 图2：跟单J 有K/A可压 → 出K，不烧级牌2', () => {
  const r = advise(H2, SEEN2, { last: LAST_J, lastPlayer: 3, counts: [26, 24, 13, 21], totalLeft: 84, passes: [{ seat: 2, t: 'pass' }] });
  assert(r?.combo && r.combo.t === 'single', `未推荐单张：${r?.combo ? rep(r.combo.cards) : '不要'}`);
  assert(C.rankOf(r.combo.cards[0]) === 13, `推荐的不是K：${rep(r.combo.cards)}`);
  const sc = B.__dbg.last.scored.find(x => x.p.t === 'single' && C.rankOf(x.p.cards[0]) === LV);
  assert(sc && sc.facts.some(f => f.k === 'lvWaste'), '级牌2 未记 lvWaste（仍被当封顶正解）');
  assert(sc.s < 0 || sc.s < B.__dbg.last.scored.find(x => x.p.t === 'single' && C.rankOf(x.p.cards[0]) === 13).s,
    '级牌2 分数没有低于单K');
  const story = JSON.stringify(r.story || '');
  assert(!story.includes('所以这一手我出 级牌'), `文案仍说「我出 级牌」：${story.slice(0, 200)}`);
});

check('ITEM-A2 图2边界：没有更便宜的自然牌能压时，级牌封顶仍照常出', () => {
  const H2b = H2.filter(c => !(C.rankOf(c) === 14 && C.suitOf(c) === 2) && !(C.rankOf(c) === 13 && C.suitOf(c) === 0));
  const r = advise(H2b, SEEN2, { last: LAST_J, lastPlayer: 3, counts: [24, 24, 13, 21], totalLeft: 82, passes: [{ seat: 2, t: 'pass' }] });
  assert(r?.combo && r.combo.t === 'single' && C.rankOf(r.combo.cards[0]) === LV,
    `没有更便宜单张时没出级牌：${r?.combo ? rep(r.combo.cards) : '不要'}`);
});

/* ── B 图3：自由领出有散单6却出9 ── */
const H3 = [
  mk(11,0), mk(11,1), mk(11,3), mk(11,3,1),
  mk(8,1), mk(8,2), mk(8,2,1), mk(8,3),
  mk(3,0), mk(4,0), mk(5,3), mk(6,0), mk(7,1),
  mk(10,0), mk(10,3), mk(10,3,1),
  mk(12,1), mk(12,3),
  mk(3,1), mk(3,2),
  mk(14,2), mk(9,1), mk(6,3), mk(4,4),
];
const SEEN3 = makeSeen(H3, { SJ:0, BJ:0, 15:5, 14:5, 13:6, 12:3, 11:4, 10:3, 9:3, 8:4, 7:4, 6:4, 5:4, 4:4, 3:3 });

check('ITEM-B1 图3：自由领出有散单6 → 出6（最小真散张），不出9', () => {
  const r = advise(H3, SEEN3, { counts: [24, 23, 13, 21], totalLeft: 81 });
  assert(r?.combo && r.combo.t === 'single', `未推荐单张：${r?.combo ? `${r.combo.t} ${rep(r.combo.cards)}` : '不要'}`);
  assert(C.rankOf(r.combo.cards[0]) === 6, `推荐的不是6：${rep(r.combo.cards)}`);
  const six = B.__dbg.last.scored.find(x => x.p.t === 'single' && C.rankOf(x.p.cards[0]) === 6);
  assert(six && six.facts.some(f => f.k === 'clearLoose'), '单6 未按清散张打分（没进精算池）');
});

/* ── C 图4：三个10带对Q 烧掉大对 ── */
const H4 = [mk(10,0), mk(10,3), mk(10,3,1), mk(12,1), mk(12,3), mk(3,1), mk(3,2)];
const SEEN4 = makeSeen(H4, { SJ:0, BJ:0, 15:2, 14:3, 13:0, 12:3, 11:4, 10:3, 9:3, 8:0, 7:4, 6:4, 5:4, 4:4, 3:3 });

check('ITEM-C1 图4：三个10带对3、留对Q（不烧大对凑数）', () => {
  const r = advise(H4, SEEN4, { counts: [7, 20, 3, 7], totalLeft: 37 });
  assert(r?.combo && r.combo.t === 'trio2', `未推荐三带二：${r?.combo ? `${r.combo.t} ${rep(r.combo.cards)}` : '不要'}`);
  assert(r.combo.pair === 3, `带的不是对3：${rep(r.combo.cards)}`);
  const big = B.__dbg.last.scored.find(x => x.p.t === 'trio2' && x.p.pair === 12);
  assert(big && big.keep === false, '带对Q 的候选未被剔除');
  const story = JSON.stringify(r.story || '');
  assert(story.includes('对Q留着'), `文案没说清对Q留着：${story.slice(0, 260)}`);
});

check('ITEM-C2 图4：三张整拿换带牌不算拆结构（无 structHit）', () => {
  const r = advise(H4, SEEN4, { counts: [7, 20, 3, 7], totalLeft: 37 });
  const chosen = B.__dbg.last.scored.find(x => x.p === r.combo || (x.p.t === r.combo.t && x.p.pair === 3));
  assert(chosen, '找不到选中的三带二候选');
  assert(!chosen.facts.some(f => f.k === 'structHit'), '带对3 仍被记 structHit（误判拆三张）');
  assert(!chosen.brk, `带对3 仍有 brk=${chosen.brk}`);
});

/* ── D 图1：对家AI（实战AI）开局直接领级牌 ── */
const H1AI = [
  mk(10,0), mk(11,3), mk(13,3), mk(14,0), mk(15,1),
  mk(13,1), mk(13,1,1), mk(13,2), mk(13,2,1), mk(13,3), mk(13,3,1),
  mk(3,3), mk(4,1), mk(5,2), mk(6,0), mk(7,3),
  mk(10,1), mk(10,2), mk(14,1), mk(11,0), mk(9,0),
  mk(6,2), mk(4,1,1), mk(4,4), mk(15,2),
];

check('ITEM-D1 图1：对家AI 开局领出，不把级牌当孤张单出', () => {
  const ai = createAI(2, LV, 'master');
  const p = ai.decide({ hand: H1AI, last: null, lastWon: null, lastPlayer: null, nextSeat: 3, nextCount: 27,
    counts: [26, 26, 25, 27], totalLeft: 104, history: [], passes: [], tributeCount: 0, tributeToPartner: [] });
  assert(p, '没有出牌');
  const isLvSingle = p.t === 'single' && (C.isJoker(p.cards[0]) || C.rankOf(p.cards[0]) === LV);
  assert(!isLvSingle, `仍领出级牌/王单张：${p.t} ${rep(p.cards)}`);
});

/* ── E 图6：右手AI 7777 5555 6，对手剩1/2张却先出单6 ── */
const H6 = [mk(7,0), mk(7,0,1), mk(7,2), mk(7,2,1), mk(5,0), mk(5,1), mk(5,1,1), mk(5,3), mk(6,2)];

check('ITEM-E1 图6：两炸+单6 对手剩1/2张 → 先开炸，不出单6', () => {
  const ai = createAI(1, LV, 'master');
  const p = ai.decide({ hand: H6, last: null, lastWon: null, lastPlayer: null, nextSeat: 2, nextCount: 1,
    counts: [2, 9, 1, 0], totalLeft: 12, history: [], passes: [], tributeCount: 0, tributeToPartner: [] });
  assert(p, '没有出牌');
  assert(p.t === 'bomb', `没先开炸：${p.t} ${rep(p.cards)}`);
  assert((p.why || []).some(w => w.includes('对手只剩 1 张')), `没说明开炸理由：${JSON.stringify(p.why)}`);
});

console.log(`\nprobe-v136 结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
