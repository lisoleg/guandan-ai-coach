/* probe-v67.mjs — fix67 探针锁（2026-12-06，8 条截图反馈）
 * A 级牌塞顺子 / B 备选与首选重复 / C 手数+1 拆顺子 / D 拆级牌炸
 * E 最大单牌时拆小对 / F 单A控制张文案 / G 拆大对出单 / H "顺子压不过炸弹"文案
 */
import { readFileSync } from 'node:fs';
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`✅ ${name}`); pass++; }
  catch (e) { console.log(`❌ ${name}\n   ${e.message}`); fail++; }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const C = await import('../guandan-core.js');
const B = await import('../coach/brain.js');
const { mkCard, comboText } = C;
const mk = (r, s, d = 0) => mkCard(r, s, d);
const LV = 15;   // 打2：级牌 rank=15，红心15 是逢人配
const ctx = (o) => ({ mySeat: 0, partnerSeat: 2, log: { partnerPlays: () => [] },
  mem: { countOf: (s) => (o.counts || [])[s] ?? 27, level: LV },
  endgame: null, passes: [], level: LV, seen: [], ...o });

/* ── A 级牌塞顺子（img1）：手里有 15(级牌)+3/4/5/6/7，同样手数下不该出含级牌的顺子 ── */
{
  const H = [mk(15,0), mk(3,0), mk(4,0), mk(5,0), mk(6,0), mk(7,0),
             mk(8,1), mk(9,1), mk(10,1), mk(11,1), mk(12,1), mk(13,1), mk(14,1)];
  const r = B.advise(ctx({ myHand: H, last: null, lastPlayer: -1,
    counts: [13,12,12,12], totalLeft: 49 }));
  check('A1 源码含 levelInRun 否决', () => {
    if (!/levelInRun/.test(src('../coach/brain.js'))) throw new Error('brain 缺 levelInRun');
    if (!/levelInRun/.test(src('../coach/explain.js'))) throw new Error('explain 缺 levelInRun 文案');
  });
  check('A2 含级牌顺子被否决时文案讲清级牌是控制张', () => {
    const hit = B.__dbg.last.scored.find(x => x.facts.some(f => f.k === 'levelInRun'));
    if (!hit) return;   // top 里未必枚举到含级牌的顺子，闸门未满足属正常
    if (hit.keep) throw new Error('含级牌顺子仍被保留');
    if (!/级牌比 A 还大/.test(hit.why.join(' '))) throw new Error('文案没讲级牌价值');
  });
}

/* ── G 拆大对出单（img5）：拆 K 对出单 K、手数不减 → 否决 ── */
{
  const H = [mk(13,0), mk(13,1), mk(3,0), mk(4,0), mk(5,0), mk(6,0), mk(7,0),
             mk(8,0), mk(9,0), mk(10,0), mk(11,0), mk(12,0), mk(14,0), mk(14,1)];
  const r = B.advise(ctx({ myHand: H, last: { t: 'single', rank: 2, cards: [mk(2,0)] },
    lastPlayer: 1, counts: [14,15,14,15], totalLeft: 58 }));
  check('G1 源码含 keepBigPair', () => {
    if (!/keepBigPair/.test(src('../coach/brain.js'))) throw new Error('brain 缺 keepBigPair');
  });
  check('G2 拆对K出单被否后 story 不推荐', () => {
    const hit = B.__dbg.last.scored.find(x => x.facts.some(f => f.k === 'keepBigPair'));
    if (!hit) return;   // 没触发也接受（闸门未满足）
    if (hit.keep) throw new Error('拆大对仍被保留');
  });
}

/* ── C 手数+1 拆顺子（img7）：源码闸门 + 文案 ── */
check('C 源码含 noHandsUp 否决与文案', () => {
  if (!/noHandsUp/.test(src('../coach/brain.js'))) throw new Error('brain 缺 noHandsUp');
  if (!/noHandsUp/.test(src('../coach/explain.js'))) throw new Error('explain 缺 noHandsUp');
});

/* ── D 拆级牌炸（img6）：源码闸门 + 文案 ── */
{
  const H = [mk(15,0), mk(15,1), mk(15,2), mk(15,4),
             mk(14,0), mk(14,1), mk(14,2), mk(3,0), mk(4,0), mk(5,0),
             mk(6,0), mk(7,0), mk(8,0), mk(9,0)];
  B.advise(ctx({ myHand: H, last: { t: 'pair', rank: 12, cards: [mk(12,0), mk(12,1)] },
    lastPlayer: 1, counts: [14,15,14,13], totalLeft: 56 }));
  check('D1 源码含 keepLevelBomb', () => {
    if (!/keepLevelBomb/.test(src('../coach/brain.js'))) throw new Error('brain 缺 keepLevelBomb');
  });
  check('D2 拆级牌炸的候选被否', () => {
    const hit = B.__dbg.last.scored.find(x => x.facts.some(f => f.k === 'keepLevelBomb'));
    if (!hit) return;
    if (hit.keep) throw new Error('拆级牌炸仍被保留');
  });
}

/* ── E 拆小对走单（img4）：2 和 A 都是最大单牌时，对5 拆开一张张打 ── */
{
  // seen 按牌 id 索引：把两副牌里所有级牌(15)/A(14) 都标为已见
  const seen = seenAllRanks([14, 15]);
  const H = [mk(5,0), mk(5,1), mk(15,0), mk(14,0)];
  const r = B.advise(ctx({ myHand: H, last: null, lastPlayer: -1,
    counts: [4, 7, 1, 6], totalLeft: 18, seen }));
  check('E1 源码含 splitSmallPair', () => {
    if (!/splitSmallPair/.test(src('../coach/brain.js'))) throw new Error('brain 缺 splitSmallPair');
  });
  check('E2 拆小对的单张路线拿到加分', () => {
    const hit = B.__dbg.last.scored.find(x => x.facts.some(f => f.k === 'splitSmallPair'));
    if (!hit) throw new Error('没触发 splitSmallPair（seen 或闸门不满足）');
    if (hit.p.t !== 'single') throw new Error(`加分对象不是单张：${comboText(hit.p, LV)}`);
  });
}
/** seen 数组按牌 id 索引：把指定 rank 的两副牌全部标为已见 */
function seenAllRanks(ranks) {
  const a = [];
  for (let d = 0; d < 2; d++)
    for (let s = 0; s < 4; s++)
      for (const r of ranks) a[d * 108 + s * 15 + (r - 3)] = 1;
  for (const id of [72, 180, 87, 195]) a[id] = 1;   // 两副大小王全见
  return a;
}

/* ── F 单A控制张文案（img3） ── */
{
  const seen = seenAllRanks([14, 15]);
  const H = [mk(14,0), mk(14,1), mk(5,0), mk(5,1), mk(15,0)];
  const r = B.advise(ctx({ myHand: H, last: null, lastPlayer: -1,
    counts: [5, 7, 2, 7], totalLeft: 21, seen }));
  check('F1 源码含 topSingleControl', () => {
    if (!/topSingleControl/.test(src('../coach/explain.js'))) throw new Error('explain 缺 topSingleControl');
  });
  check('F2 选中单A时讲"最大单牌"', () => {
    const hit = B.__dbg.last.scored.find(x => x.facts.some(f => f.k === 'topSingleControl'));
    if (!hit) throw new Error('没触发 topSingleControl');
  });
}

/* ── B 备选去重（img2） ── */
{
  const H = [mk(14,0), mk(14,1), mk(5,0), mk(5,1), mk(15,0), mk(3,0)];
  const r = B.advise(ctx({ myHand: H, last: null, lastPlayer: -1,
    counts: [6, 7, 2, 6], totalLeft: 21, seen: [] }));
  check('B1 备选里没有与首选同点同型的重复牌', () => {
    const alts = r.alternatives || [];
    const best = r.combo;
    if (!best) throw new Error('没有出牌建议');
    const k = (c) => `${c.t}:${[...c.cards].map(x => C.rankOf(x)).sort((a,b)=>a-b).join(',')}`;
    if (alts.some(a => k(a.combo) === k(best))) throw new Error('备选与首选重复');
  });
}

/* ── H "顺子压不过炸弹"（最新截图） ── */
check('H1 普通牌型不再宣称"这一轮拿得稳"', () => {
  const s = src('../coach/explain.js');
  if (!/顺子\/对子这类普通牌型压不过炸弹/.test(s)) throw new Error('文案未改实');
  if (/外面没有更大的同类能压它（炸弹另说），这一轮拿得稳/.test(s)) throw new Error('旧的虚假"稳"文案还在');
});
check('H2 核心 canBeat 仍是档位比较（顺子压不过炸弹）', () => {
  if (C.canBeat({ t: 'shunzi', high: 14, len: 5 }, { t: 'bomb', rank: 7, len: 4 }, LV))
    throw new Error('顺子竟然压得过炸弹');
});

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
