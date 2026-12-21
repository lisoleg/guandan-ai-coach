/* probe-v105.mjs — fix105 六图反馈固化（2026-12-20/21）
 * 图1 对家对10：文案不能把"拆顺子10"说成"拆炸弹/同花顺"，还要报手数 9→13
 * 图2 对家三个5：拆真炸 99999 出三个9，手数没减，不该说"账划算"
 * 图3 三个J带对10（逢人配算进三头）：_findCombo 必须认成 trio=11/pair=10，同点压不住
 * 图4 残局自由领出：先出对9（留对A收），不是对K/对A/单6
 * 图5 一键理牌：445566 两侧有 2/3 与 7/8 时拆成 23456 + 45678 两手顺子
 */
import { readFileSync } from 'node:fs';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { GuandanGame } from '../guandan-game.js';
import { createMemory } from '../guandan-partner.js';
import { arrangeHand, groupIsLegal } from '../coach/arrange.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const S = C.SUIT;
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };

const run = (hand, counts, last, lastPlayer, lv) => {
  const mem = createMemory(lv, 0, hand);
  const used = new Set([...hand, ...(last?.cards || [])]);
  const pool = C.makeDeck().filter(id => !used.has(id));
  const seen = new Array(196).fill(0);
  let pi = 0;
  const take = (n) => pool.slice(pi, pi += n);
  for (const s2 of [1, 2, 3]) {
    let need = 27 - counts[s2];
    const cards = [];
    if (s2 === lastPlayer && last) { cards.push(...last.cards); need -= last.cards.length; }
    if (need > 0) cards.push(...take(need));
    if (cards.length) { mem.play({ seat: s2, cards }); for (const c of cards) seen[c]++; }
  }
  return B.advise({ myHand: hand, mySeat: 0, last, lastPlayer, partnerSeat: 2, counts,
    totalLeft: counts.reduce((a, b) => a + b, 0), log: noLog, mem, seen, level: lv, passes: [] });
};

console.log('probe-v105');

/* ── 图1：对家领对10，手 99999 333 444 10-A 555 JJ 88 A 10 王王（27 张） ── */
const H1 = [mk(9,S.SPADE),mk(9,S.HEART),mk(9,S.DIAMOND),mk(9,S.DIAMOND,1),mk(9,S.CLUB),
  mk(3,S.SPADE),mk(3,S.CLUB),mk(3,S.HEART),
  mk(4,S.HEART),mk(4,S.DIAMOND),mk(4,S.CLUB),
  mk(10,S.SPADE),mk(11,S.SPADE),mk(12,S.DIAMOND),mk(13,S.CLUB),mk(14,S.DIAMOND),
  mk(5,S.SPADE),mk(5,S.HEART),mk(5,S.DIAMOND),
  mk(11,S.HEART),mk(11,S.CLUB),
  mk(8,S.HEART),mk(8,S.DIAMOND),
  mk(14,S.DIAMOND,1),mk(10,S.HEART),mk(15,S.BIG_JOKER),mk(15,S.SMALL_JOKER)];
const last1 = { t:'pair', rank:10, cards:[mk(10,S.HEART,1),mk(10,S.DIAMOND,1)] };
const r1 = run(H1, [27,27,25,25], last1, 2, 2);
const s1 = [r1.text, ...(r1.story || [])].join(' ');
check('S1 图1 pass：最省跟法点名拆顺子10 + 手数 9→13，不误称炸弹', () => {
  if (!r1.pass) throw new Error('本手该不要');
  if (!/拆顺子10/.test(r1.headline + r1.text)) throw new Error(`标题/正文没讲拆顺子10：${r1.headline}`);
  if (!/9 涨到 13|从 9 涨到 13/.test(r1.text)) throw new Error(`没报手数 9→13：${r1.text}`);
  if (!/最省的跟法是对J/.test(s1)) throw new Error('没说明为什么不出对J');
  if (/对A能压，但它要拆手上的同花顺\/炸弹/.test(s1)) throw new Error('对A 的备选账张冠李戴（成同花顺/炸弹）');
});

/* ── 图2：对家三个5，手 99999 333 444 10-A 555 88 A 10 王王（25 张） ── */
const H2 = H1.filter(c => c !== mk(11,S.HEART) && c !== mk(11,S.CLUB));
const last2 = { t:'triple', rank:5, cards:[mk(5,S.CLUB),mk(5,S.CLUB,1),mk(5,S.CLUB,2)] };
const r2 = run(H2, [25,25,20,22], last2, 2, 2);
const s2 = [r2.text, ...(r2.story || [])].join(' ');
check('S2 图2 pass：拆真炸 99999 三个9、手数没减，无"账划算"', () => {
  if (!r2.pass) throw new Error('拆真炸压对家小牌不该建议出');
  if (!/拆炸弹9/.test(r2.headline + r2.text)) throw new Error(`没点名拆炸弹9：${r2.headline}`);
  if (!/手数还是 8 手（没减）/.test(r2.text)) throw new Error(`没报手数没减：${r2.text}`);
  if (/账划算|拆准炸/.test(s2)) throw new Error('仍用"拆准炸账划算"骗自己');
  const t9 = (B.__dbg.last?.scored || []).find(x => x.p?.t === 'triple' && x.p.rank === 9);
  if (!t9 || t9.keep !== false || !t9.facts.some(f => f.k === 'keepBomb'))
    throw new Error('三个9未被硬剪枝（keepBomb 缺失）');
});

/* ── 图3：逢人配算进三头，_findCombo 必须认成三个J带对10 ── */
check('S3 图3 同点逢人配三头：_findCombo 认 trio=11/pair=10', () => {
  const cards = [mk(11,S.SPADE,1),mk(11,S.DIAMOND),mk(8,S.HEART),mk(10,S.SPADE,1),mk(10,S.DIAMOND,1)];
  const combo = GuandanGame.prototype._findCombo.call({ level: 8 }, cards, null);
  if (!combo || combo.t !== 'trio2' || combo.trio !== 11 || combo.pair !== 10)
    throw new Error(`实际：${combo ? C.comboText(combo, 8) : 'null'}`);
});

const H3 = [mk(12,S.SPADE),mk(12,S.HEART),mk(12,S.DIAMOND),mk(12,S.CLUB),
  mk(10,S.HEART),mk(10,S.DIAMOND),mk(10,S.CLUB),
  mk(11,S.HEART),mk(11,S.CLUB),mk(11,S.SPADE),
  mk(14,S.SPADE),mk(13,S.SPADE),mk(13,S.CLUB),
  mk(9,S.HEART),mk(9,S.HEART,1),mk(8,S.DIAMOND),mk(8,S.CLUB),mk(4,S.HEART),mk(15,S.SMALL_JOKER)];
const played3 = [mk(11,S.SPADE,1),mk(11,S.DIAMOND),mk(8,S.HEART),mk(10,S.SPADE,1),mk(10,S.DIAMOND,1)];
const r3 = run(H3, [21,21,24,20], { t:'trio2', trio:11, pair:10, cards:played3 }, 1, 3);
const s3 = [r3.text, ...(r3.story || [])].join(' ');
check('S4 图3 同点压不住：pass 且讲清三头只比点数', () => {
  if (!r3.pass) throw new Error(`同点三带二不该压：${C.comboText(r3.combo, 3)}`);
  if (!/同点压不住/.test(s3)) throw new Error('没讲同点压不住');
  if (!/逢人配算进了三头/.test(s3)) throw new Error('没讲三头里的逢人配');
});

/* ── 图4：对家已走完，我 10 张 JJJ/AA/KK/99/6 自由领出 ── */
const H4 = [mk(11,S.HEART),mk(11,S.CLUB),mk(11,S.SPADE),
  mk(14,S.SPADE),mk(14,S.SPADE,1),
  mk(13,S.SPADE),mk(13,S.CLUB),
  mk(9,S.HEART),mk(9,S.HEART,1),mk(6,S.SPADE)];
const r4 = run(H4, [10,7,0,5], null, 0, 3);
const s4 = [r4.text, ...(r4.story || [])].join(' ');
check('S5 图4 残局领对：先出对9、留对A收，不推对K/单6', () => {
  if (r4.pass) throw new Error('自由领出不该 pass');
  const c = r4.combo;
  if (c?.t !== 'pair' || c.rank !== 9) throw new Error(`实际推荐：${C.comboText(c, 3)}`);
  if (!/对A/.test(s4) || !/收回来|有打有收/.test(s4)) throw new Error('没讲对A收牌权');
  const kept = (B.__dbg.last?.scored || []).filter(x => x.keep);
  if (!kept.length || kept[0].p.t !== 'pair' || kept[0].p.rank !== 9)
    throw new Error(`对9 不是第一候选：${kept.slice(0, 3).map(x => x.p.t + (x.p.rank ?? '')).join(',')}`);
  const s6 = kept.find(x => x.p.t === 'single' && x.p.rank === 6);
  if (s6 && s6.s >= kept[0].s) throw new Error('单6 分数没被压下去');
});

/* ── 图5：一键理牌 445566 → 23456 + 45678 ── */
const H5 = [mk(9,S.SPADE),mk(9,S.HEART),mk(9,S.DIAMOND),mk(9,S.DIAMOND,1),mk(9,S.CLUB),mk(9,S.CLUB,1),
  mk(4,S.SPADE),mk(4,S.HEART),mk(4,S.HEART,1),mk(5,S.SPADE),mk(5,S.CLUB),mk(6,S.SPADE),mk(6,S.HEART),
  mk(7,S.HEART),mk(8,S.HEART),mk(3,S.CLUB),mk(3,S.DIAMOND),mk(15,S.SPADE),mk(13,S.CLUB),
  mk(12,S.SPADE),mk(12,S.HEART),mk(12,S.DIAMOND),mk(11,S.HEART),mk(11,S.DIAMOND),mk(15,S.BIG_JOKER)];
check('S6 图5 理牌：两条顺子（2→6 / 4→8）取代三连对 4→6，分组全部合法', () => {
  const a = arrangeHand(H5, 2);
  const shun = a.groups.filter(g => g.kind === 'shunzi');
  if (shun.length !== 2) throw new Error(`顺子数=${shun.length}：${a.groups.map(g => g.kind).join(',')}`);
  if (!a.tips.some(t => t.includes('顺子 2→6')) || !a.tips.some(t => t.includes('顺子 4→8')))
    throw new Error(`提示缺两条顺子：${a.tips.join(' /// ')}`);
  if (a.groups.some(g => g.kind === 'liandui' && g.cards.some(c => C.rankOf(c) === 4)))
    throw new Error('仍把 445566 理成三连对');
  for (const g of a.groups) if (!groupIsLegal(g.cards, g.kind, 2)) throw new Error(`非法分组：${g.kind}`);
});

/* ── 回归：不能把所有 445566 都拆顺子（probe-v66 S2 的手：拆了反而多手） ── */
check('S7 回归：QQ KK AA 可与 9/10/J 组连对时不乱拆顺子', () => {
  const H = [mk(12,0),mk(12,2),mk(12,3),mk(14,1),mk(14,2),mk(11,1),mk(11,3),
    mk(10,1),mk(10,2),mk(13,1),mk(13,2),mk(7,0),mk(7,2),mk(8,0),mk(8,2),mk(9,0),mk(9,2),mk(3,0)];
  const a = arrangeHand(H, 5);
  if (!a.groups.some(g => g.kind === 'liandui')) throw new Error(`连对被误拆：${a.groups.map(g => g.kind).join(',')}`);
});

check('S8 源码锁：splitNoGain / leadBigPairFirst / twoStraightRanks 三处都在', () => {
  const br = src('../coach/brain.js'), ar = src('../coach/arrange.js'), p = src('../guandan-partner.js');
  if (!/splitNoGain/.test(br) || !/leadBigPairFirst/.test(br)) throw new Error('brain 缺 fix105 账目');
  if (!/twoStraightRanks/.test(ar)) throw new Error('arrange 缺顺子前瞻');
  if (!/拆完手数没减/.test(p)) throw new Error('partner yield 文案未区分硬资产');
});

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
