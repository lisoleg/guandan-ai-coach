/* probe-v134.mjs — fix134（2026-12-30 两条截图反馈）
 * 图1（第9轮跟单Q）：推单A拆三张A（AAA+逢人配是准炸坯子、外面还有级牌能压），
 *   且文案自相矛盾——③「我出 A」④「我没有选单A：它要把手上的三张A拆开」
 *   ⑥「防守阶段拆对A——单张A比对A好用」三处打架；
 * 图2（第8轮自由出牌）：推大王不止单10——「手数一样就出大的」把天王炸拆了
 *   当散牌清，违反自家「小牌开路、大牌收官」口诀。
 *
 * 用法：node test/probe-v134.mjs
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const LV = 15;                    // 打2
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
const seen0 = () => new Array(196).fill(0);
const rep = (cs) => cs.map(c => {
  const r = ((c % 108) % 15) + 3, s = Math.floor((c % 108) / 15);
  return s === 4 ? '小王' : s === 5 ? '大王' : (r === 15 && s === 1) ? '★' : `${r === 15 ? '2' : r}${['♠','♥','♦','♣'][s]}`;
}).join(' ');
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

console.log('probe-v134');

/* ── 图1 手牌（截图逐张）：7♥8♥9♥ 小王 ★ 6♣7♣9♣10♣ ★ A♠A♠A♣ 大王 ── */
const H_FOLLOW = [
  mk(7,1,0), mk(8,1,0), mk(9,1,0), mk(15,4,0), mk(15,1,0),
  mk(6,3,0), mk(7,3,0), mk(9,3,0), mk(10,3,0), mk(15,1,1),
  mk(14,0,0), mk(14,0,1), mk(14,3,0), mk(15,5,0),
];
const LAST_Q = { t: 'single', rank: 12, cards: [mk(12,0,0)] };

/* ── X1 图1 精确复现：拆三张A抽单A被硬拦（quasiTearBeatable），推荐不再是单A ── */
check('ITEM-X1 跟单Q：拆准炸抽单A(外面有级牌能压)被硬拦，不再「账划算」', () => {
  const r = B.advise({ myHand: H_FOLLOW, mySeat: 0, last: LAST_Q, lastPlayer: 3, lastWon: false,
    partnerSeat: 2, counts: [14, 16, 8, 15], totalLeft: 53, log: noLog, mem: createMemory(LV, 0, H_FOLLOW),
    seen: seen0(), level: LV, passes: [{ seat: 2 }, { seat: 1 }],
    tributeCount: 0, tributeToPartner: [], endgame: null });
  const rows = B.__dbg.last?.scored || [];
  const aRows = rows.filter(x => x.p.t === 'single' && x.p.cards.length === 1 && C.rankOf(x.p.cards[0]) === 14);
  assert(aRows.length >= 1, '候选池里没有单A');
  const light = aRows.find(x => (x.facts || []).some(f => f.k === 'trio2LeftBigPair'));
  assert(!light, `拆准炸抽单A仍走「账划算」轻罚：${aRows.map(x => rep(x.p.cards) + ' s=' + Math.round(x.s)).join(' | ')}`);
  assert(aRows.every(x => !x.keep), '单A候选未被硬拦（keep 应全为 false）');
  assert(aRows.some(x => (x.facts || []).some(f => f.k === 'quasiTearBeatable')),
    '没有记 quasiTearBeatable 事实（拆准炸+单张被压的双输账）');
  const chosen = r?.combo;
  const bad = chosen && chosen.t === 'single' && chosen.cards.length === 1 && C.rankOf(chosen.cards[0]) === 14;
  assert(!bad, `仍推荐拆三张A出单A：${chosen && rep(chosen.cards)}`);
  const aRow = aRows[0];
  assert(!(aRow.facts || []).some(f => f.k === 'akSplitDefense'),
    '三张A+癞子+单张被压的组合不该再生成「防守拆对A」贴士（与硬拦叙事打架）');
});

/* ── X2 fix40 守卫：首选与备选是同点重复单张时，「我没有选单X」不得输出 ── */
check('ITEM-X2 文案守卫：「我没有选单X」绝不与推荐的同点单张同框（100 随机局扫描）', () => {
  const brainSrc = src('../coach/explain.js');
  assert(/comboText\(tr\.chosen, tr\.lv\) === name0/.test(brainSrc),
    'explain.js 守卫未比对裸名（单张带「单」前缀会绕过 fix40 守卫）');
  let scanned = 0;
  for (let it = 0; it < 120 && scanned < 60; it++) {
    let s = 0;
    const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
    s = it * 7919 + 17;
    const deck = [...C.makeDeck()];
    for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    const n = 8 + Math.floor(rnd() * 10);
    const hand = deck.slice(0, n);
    const others = deck.slice(n, n + 12);
    const free = rnd() < 0.4;
    let last = null, lastPlayer = -1;
    if (!free) {
      const shapes = [
        { t: 'single', rank: 3 + Math.floor(rnd() * 12) },
        { t: 'pair', rank: 3 + Math.floor(rnd() * 12) },
        { t: 'triple', rank: 3 + Math.floor(rnd() * 10) },
      ];
      last = { ...shapes[Math.floor(rnd() * shapes.length)] };
      last.cards = others.slice(0, last.t === 'single' ? 1 : last.t === 'pair' ? 2 : 3);
      lastPlayer = 1;
    }
    let r;
    try {
      r = B.advise({ myHand: hand, mySeat: 0, last, lastPlayer, lastWon: false,
        partnerSeat: 2, counts: [n, 10, 10, 10], totalLeft: n + 30,
        log: noLog, mem: createMemory(LV, 0, hand), seen: seen0(), level: LV,
        passes: [], tributeCount: 0, tributeToPartner: [], endgame: null });
    } catch { continue; }
    const chosen = r?.combo;
    if (!chosen) continue;
    scanned++;
    const chosenName = C.comboText(chosen, LV);
    const chosenRank = chosen.t === 'single' && !C.isJoker(chosen.cards[0]) ? C.rankOf(chosen.cards[0]) : null;
    const story = JSON.stringify(r?.story || '');
    const re = /我没有选(?:单|对)?([^：。；]+?)：/g;
    let m2;
    while ((m2 = re.exec(story)) !== null) {
      const alt = m2[1].trim();
      const clash = alt === chosenName
        || (chosenRank !== null && alt.replace(/^单/, '') === chosenName);
      assert(!clash, `推荐 ${chosen.t}(${chosenName}) 的同时说「我没有选${m2[0]}」——自相矛盾`);
    }
  }
  assert(scanned >= 30, `有效扫描局数不足：${scanned}`);
});

/* ── X3 图2 精确复现：双王在手、对手都深，自由领出不拆天王炸单领大王 ── */
const H_FREE = [...H_FOLLOW, mk(10,2,0)];
check('ITEM-X3 自由领出：双王在手不单领大王（saturnSplit 中盘加档 -320）', () => {
  const r = B.advise({ myHand: H_FREE, mySeat: 0, last: null, lastPlayer: -1, lastWon: false,
    partnerSeat: 2, counts: [15, 16, 8, 16], totalLeft: 55, log: noLog, mem: createMemory(LV, 0, H_FREE),
    seen: seen0(), level: LV, passes: [], tributeCount: 0, tributeToPartner: [], endgame: null });
  const chosen = r?.combo;
  const bad = chosen && chosen.t === 'single' && chosen.cards.length === 1 && C.isJoker(chosen.cards[0]);
  assert(!bad, `自由领出仍单领王（拆天王炸）：${chosen && rep(chosen.cards)}`);
  /* 中盘加档：六张全单手牌里王单张必进候选池，事实必须带 n=320 */
  const hand6 = [mk(15,5,0), mk(15,4,0), mk(14,0,0), mk(13,0,0), mk(12,1,0), mk(11,2,0)];
  B.advise({ myHand: hand6, mySeat: 0, last: null, lastPlayer: -1, lastWon: false,
    partnerSeat: 2, counts: [6, 20, 20, 20], totalLeft: 66, log: noLog, mem: createMemory(LV, 0, hand6),
    seen: seen0(), level: LV, passes: [], tributeCount: 0, tributeToPartner: [], endgame: null });
  const sat = (B.__dbg.last?.scored || []).find(x => (x.facts || []).some(f => f.k === 'saturnSplit'));
  assert(sat, '双王在手自由领出没有生成 saturnSplit 事实');
  assert.equal((sat.facts.find(f => f.k === 'saturnSplit') || {}).n, 320,
    '对手都深(≥10)时 saturnSplit 未加档到 -320');
  assert(!C.isJoker((B.__dbg.last?.usable || [])[0]?.p?.cards?.[0] ?? 0), '推荐仍是王单张');
});

/* ── X4 口径保留：三张无癞子拆单，「防守拆对A」贴士照常生成（A8 覆盖不丢） ── */
check('ITEM-X4 三张无癞子拆单张：akSplitDefense 贴士仍生成', () => {
  /* 防守定位（牌力弱、对手都深）——主攻定位下 ⑨ 本来就不生成，属正常口径 */
  const hand = [mk(14,0,0), mk(14,3,0), mk(14,2,0), mk(3,0,0), mk(4,1,0), mk(8,2,0), mk(6,3,0), mk(12,1,0), mk(9,1,0), mk(5,3,0)];
  const last = { t: 'single', rank: 12, cards: [mk(12,0,0)] };
  B.advise({ myHand: hand, mySeat: 0, last, lastPlayer: 1, lastWon: false,
    partnerSeat: 2, counts: [10, 24, 22, 24], totalLeft: 80, log: noLog, mem: createMemory(LV, 0, hand),
    seen: seen0(), level: LV, passes: [],
    tributeCount: 0, tributeToPartner: [], endgame: null });
  const rows = B.__dbg.last?.scored || [];
  const aRow = rows.find(x => x.p.t === 'single' && x.p.cards.length === 1 && C.rankOf(x.p.cards[0]) === 14);
  assert(aRow, '候选池里没有单A');
  assert((aRow.facts || []).some(f => f.k === 'akSplitDefense'),
    '三张A无癞子拆单张未生成 akSplitDefense（技巧覆盖会掉）');
});

/* ── X5 强度护栏：图1/图2 状态下推荐不得劣于「不要」的兜底叙事矛盾 ── */
check('ITEM-X5 图2 状态：首选不是王单张，小单/结构优先清出去', () => {
  const r = B.advise({ myHand: H_FREE, mySeat: 0, last: null, lastPlayer: -1, lastWon: false,
    partnerSeat: 2, counts: [15, 16, 8, 16], totalLeft: 55, log: noLog, mem: createMemory(LV, 0, H_FREE),
    seen: seen0(), level: LV, passes: [], tributeCount: 0, tributeToPartner: [], endgame: null });
  const top = (B.__dbg.last?.usable || [])[0];
  assert(top, '没有可用推荐');
  const isJokerSingle = top.p.t === 'single' && top.p.cards.length === 1 && C.isJoker(top.p.cards[0]);
  assert(!isJokerSingle, `首选还是王单张：${rep(top.p.cards)}`);
  assert(top.p.t !== 'bomb' && top.p.t !== 'tonghua', '首选不应是炸弹/同花顺（中盘空放硬牌）');
});

console.log(`\nprobe-v134 结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
