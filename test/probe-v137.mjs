/* probe-v137.mjs — fix137（2027-01-01 用户截图：KKKK+AA 跟单8，教练让"不要"）
 * 用户："这里a很大，可以考虑出a啊，可能拿到牌权而且还有炸弹收"
 * 根因：王+级牌出完后 A 也是封顶单张（unseenBeaterCount=0），但 fix106 的
 * 封顶单张豁免只认级牌（rankOf===lv），单A 被 keepBigPair -180 keep=false 否掉。
 *
 * 用法：node test/probe-v137.mjs
 */
import assert from 'node:assert/strict';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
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
// 手牌 KKKK + AA（红桃A、方块A），跟单8
const H = [mk(13,0), mk(13,1), mk(13,2), mk(13,3), mk(14,1), mk(14,2)];
// 顶栏：王0/4、级牌0/8、A 1/8、K 3/8、Q 1/8、J 断张；炸弹威胁 3(5) 4(5) 5(5) 6(4)
const SEEN = makeSeen(H, { SJ:0, BJ:0, 15:0, 14:1, 13:3, 12:1, 11:0, 10:4, 9:5, 8:3, 7:4, 6:4, 5:5, 4:5, 3:5 });
const LAST8 = { t: 'single', rank: 8, cards: [mk(8,1,0)] };
const advise = (hand, seen, o) => B.advise({
  myHand: hand, mySeat: 0, last: LAST8, lastPlayer: 3, lastWon: false,
  partnerSeat: 2, counts: [hand.length, 19, 14, 7], totalLeft: hand.length + 40, log: noLog,
  mem: createMemory(LV, 0, hand), seen, level: LV,
  passes: [], tributeCount: 0, tributeToPartner: [], endgame: null,
  ...o,
});

console.log('probe-v137');

/* ── X1 图1 精确复现：KKKK+AA 跟单8 → 出 A（封顶单张拿牌权，炸弹收尾） ── */
check('ITEM-X1 图1：KKKK+AA 跟单8 → 出单A，不再劝"不要"', () => {
  const r = advise(H, SEEN);
  assert(r?.pass !== true && r?.combo, `仍建议不要：${r?.pass}`);
  assert(r.combo.t === 'single' && C.rankOf(r.combo.cards[0]) === 14,
    `推荐的不是单A：${r.combo.t} ${rep(r.combo.cards)}`);
  const sc = (B.__dbg.last?.scored || []).find(x => x.p.t === 'single' && C.rankOf(x.p.cards[0]) === 14);
  assert(sc && sc.keep === true, '单A 仍被 keep=false 过滤');
  assert(sc.facts.some(f => f.k === 'topSingleControl'), '单A 未记 topSingleControl fact');
  assert(sc.s > 0, `单A 分数应转正：${sc.s}`);
  const bomb = (B.__dbg.last?.scored || []).find(x => x.p.t === 'bomb');
  assert(bomb && bomb.keep === false, '炸弹不该在此时被开（应留作收尾）');
});

/* ── X2 文案：无「白拆整组/让对家继续走更值」等反向矛盾句 ── */
check('ITEM-X2 文案：出A讲清"外面压不住、稳拿牌权"，无反向矛盾句', () => {
  const r = advise(H, SEEN);
  const story = JSON.stringify(r?.story || '');
  assert(story.includes('所以这一手我出 A'), `没输出「我出 A」：${story.slice(0, 200)}`);
  assert(!/白拆整组换一次不占优的牌权|放过去让对家顺着走更值|反制资产救不回/.test(story),
    `仍有反向矛盾文案：${story.slice(0, 300)}`);
  assert(/最大的单牌|外面已经没有能压它的单张/.test(story), '没讲清 A 是外面压不住的单张');
});

/* ── X3 边界：王还在外面（有牌能压 A）时不算封顶单张，仍按 keepBigPair 处理 ── */
check('ITEM-X3 边界：王还没出完（外面有牌压A）→ 不记 topSingleControl，不拆对A', () => {
  const seenB = makeSeen(H, { SJ:1, BJ:1, 15:0, 14:1, 13:3, 12:1, 11:0, 10:4, 9:5, 8:3, 7:4, 6:4, 5:5, 4:5, 3:5 });
  const r = advise(H, seenB);
  const sc = (B.__dbg.last?.scored || []).find(x => x.p.t === 'single' && C.rankOf(x.p.cards[0]) === 14);
  assert(sc && !sc.facts.some(f => f.k === 'topSingleControl'), '王未出完却记了 topSingleControl');
  assert(!(r?.combo && r.combo.t === 'single' && C.rankOf(r.combo.cards[0]) === 14),
    '王还在外面却仍推荐拆对A');
});

/* ── X4 边界：级牌还在外面（有牌压 A）同样不算封顶单张 ── */
check('ITEM-X4 边界：级牌还在外面 → 不记 topSingleControl', () => {
  const seenL = makeSeen(H, { SJ:0, BJ:0, 15:1, 14:1, 13:3, 12:1, 11:0, 10:4, 9:5, 8:3, 7:4, 6:4, 5:5, 4:5, 3:5 });
  const r = advise(H, seenL);
  const sc = (B.__dbg.last?.scored || []).find(x => x.p.t === 'single' && C.rankOf(x.p.cards[0]) === 14);
  assert(sc && !sc.facts.some(f => f.k === 'topSingleControl'), '级牌未出完却记了 topSingleControl');
});

console.log(`probe-v137 结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
