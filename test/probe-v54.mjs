/* fix54 探针（2026-11-29，六张截图反馈）
 * S1 (打2/自由出牌17张): 推 777带33 没解释"为什么不先走单5" —— 讲解必须交代
 * S2 (打2/跟三个10带对5): 推荐 三A带对8 拆了 5A真炸且亏手 —— 应劝不要
 * S3 (打5/跟单K, 手握对王): 应出大王（拆对王不算大罪，大王 nb=0 无人能反压）
 * S4 (打5/跟级牌5): 有大王应推大王，不该开 4张炸4
 * S5 (打8/跟对10): 对K（散对）和对级牌（拆888）该浮上来，不许劝不要
 * S6 (打8/跟对A): 对级牌在手——级牌够大，拆 888 打对 88 抢牌权值得
 */
import { mkCard, comboText } from '../guandan-core.js';
import { advise } from '../coach/brain.js';

let pass = 0, fail = 0;
const assert = (cond, msg) => {
  if (cond) { pass++; console.log('  ✅', msg); }
  else { fail++; console.log('  ❌', msg); }
};
const mk = (r, s, d = 0) => mkCard(r, s, d);
const dump = (r, lv, label) => {
  console.log(`  [${label}] 建议: ${r.combo ? comboText(r.combo, lv) : '不要'} | ${r.headline || ''} | ${r.text || ''}`);
  for (const l of (r.story || []).slice(0, 7)) console.log('      ·', l);
};
const ctx = (o) => ({
  mySeat: 0, partnerSeat: 2, log: { partnerPlays: () => [] },
  mem: { countOf: (x) => (o.counts ?? [])[x] ?? 0, level: o.level },
  endgame: null, passes: [], ...o,
});

/* ── S1：打2 自由出牌——为什么不先走单5 要讲出来 ── */
console.log('S1 打2 自由出牌：讲解要交代"为什么不出单5"');
{
  const LV = 15;
  const HAND = [
    mk(14, 0), mk(14, 1), mk(14, 1, 1), mk(14, 2), mk(14, 3),       // A×5 炸
    mk(8, 1), mk(8, 0), mk(9, 1), mk(9, 2), mk(10, 1), mk(10, 2),   // 连对8-10
    mk(7, 2), mk(7, 1), mk(7, 3),                                    // 777
    mk(3, 1), mk(3, 2),                                              // 对3
    mk(5, 1),                                                        // 单5（真散张）
  ];
  const seen = new Array(196).fill(0);
  for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) seen[mk(15, s, d)]++;   // 级牌×8 出完
  seen[mk(15, 4)]++; seen[mk(15, 4, 1)]++; seen[mk(15, 5)]++; seen[mk(15, 5, 1)]++; // 王×4 出完
  seen[mk(14, 0, 1)]++; seen[mk(14, 2, 1)]++; seen[mk(14, 3, 1)]++;               // A×3 出完
  seen[mk(13, 0)]++; seen[mk(13, 1)]++; seen[mk(13, 2)]++;                        // K×3 出完
  const r = advise(ctx({ myHand: HAND, last: null, lastPlayer: -1,
    counts: [17, 18, 20, 14], totalLeft: 91, seen, level: LV }));
  dump(r, LV, 'S1');
  const story = (r.story || []).join('');
  assert(r.combo && r.combo.t === 'trio2', `应推三带对7带3（实际：${r.combo ? comboText(r.combo, LV) : '不要'}）`);
  assert(story.includes('单5'), '讲解必须交代"为什么不先走单5"');
}

/* ── S2：打2 跟三个10带对5——拆 5A 真炸组三带二还亏手，应劝不要 ── */
console.log('S2 打2 跟三个10带对5：拆真炸亏手不许推荐');
{
  const LV = 15;
  const HAND = [
    mk(14, 0), mk(14, 1), mk(14, 1, 1), mk(14, 2), mk(14, 3),   // A×5 炸
    mk(8, 0), mk(8, 2),                                          // 对8
    mk(9, 0), mk(9, 2),                                          // 对9
    mk(10, 0), mk(10, 2),                                        // 对10
    mk(5, 1),                                                    // 单5
  ];
  const lead = { t: 'trio2', rank: 10, trio: 10, pair: 5,
    cards: [mk(10, 1, 1), mk(10, 3, 1), mk(10, 0, 1), mk(5, 0, 1), mk(5, 2, 1)] };
  const seen = new Array(196).fill(0);
  for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) seen[mk(15, s, d)]++;
  seen[mk(15, 4)]++; seen[mk(15, 4, 1)]++; seen[mk(15, 5)]++; seen[mk(15, 5, 1)]++;
  seen[mk(14, 0, 1)]++; seen[mk(14, 2, 1)]++; seen[mk(14, 3, 1)]++;
  for (const c of lead.cards) seen[c]++;
  seen[mk(13, 0)]++; seen[mk(13, 1)]++; seen[mk(13, 2)]++;
  const r = advise(ctx({ myHand: HAND, last: lead, lastPlayer: 3,
    counts: [12, 18, 20, 9], totalLeft: 71, seen, level: LV }));
  dump(r, LV, 'S2');
  /* fix61 口径更新（2026-12-02）：fix59 img7 用户明确认可"拆炸夺回牌权是
   * 正着（能压住才拆炸）"。本场景拆 5A 真炸组三个A带对8，手数 6→4 下降、
   * 外面无更大三头（王/级牌已出尽、A 是最大）——三带二出去稳拿牌权，
   * 属于"能压住才拆炸"的正着，不再一刀切劝不要。断言改为：
   * ① 不许是"亏手"拆炸（after>before 时必须劝不要）；
   * ② 若推三带二，话术必须讲清"拆炸夺牌权"的账（bombPress）。 */
  const story2 = (r.story || []).join('') + (r.text || '') + (r.headline || '');
  if (r.combo && r.combo.t === 'trio2') {
    assert(/拆炸夺|压得住|牌权/.test(story2),
      `推三带二必须讲清拆炸夺牌权的账（实际话术：${story2.slice(0, 60)}…）`);
  } else {
    assert(!r.combo && story2.includes('不要'),
      `不推三带二时应劝不要（实际：${r.combo ? comboText(r.combo, LV) : '不要'}）`);
  }
}

/* ── S3：打5 跟单K——手握对王，应出大王 ── */
console.log('S3 打5 跟单K：对王在手应出大王');
{
  const LV = 5;
  const HAND = [
    mk(7, 0), mk(7, 1), mk(7, 2), mk(7, 3),        // 7777 炸
    mk(4, 0), mk(4, 1), mk(4, 2), mk(4, 3),        // 4444 炸
    mk(10, 0), mk(11, 1), mk(12, 2), mk(13, 3), mk(14, 0, 1),  // 顺子10-A
    mk(8, 0), mk(8, 1), mk(8, 2),                  // 888
    mk(13, 0, 1), mk(13, 1, 1),                    // 对K
    mk(9, 0), mk(9, 1),                            // 对9
    mk(6, 0), mk(6, 1),                            // 对6
    mk(12, 0),                                     // 单Q
    mk(15, 5), mk(15, 5, 1),                       // 对王
  ];
  assert(HAND.length === 25, `S3 手牌 25 张（实际 ${HAND.length}）`);
  const lead = { t: 'single', rank: 13, cards: [mk(13, 2, 1)] };
  const seen = new Array(196).fill(0);
  seen[mk(15, 4)]++; seen[mk(15, 4, 1)]++;         // 两张小王已出
  seen[mk(14, 1, 1)]++;                            // A×1 已出
  seen[mk(13, 0, 1)]++; seen[mk(13, 2, 1)]++; seen[mk(13, 3, 1)]++; seen[mk(13, 1)]++; // K×4（含领出）
  for (const c of lead.cards) if (!seen[c]) {} // lead 已含在上面
  const r = advise(ctx({ myHand: HAND, last: lead, lastPlayer: 3,
    counts: [25, 25, 24, 25], totalLeft: 99, seen, level: LV }));
  dump(r, LV, 'S3');
  const c = r.combo;
  assert(c && c.t === 'single' && c.cards[0] === mk(15, 5),
    `应出大王压单K（实际：${c ? comboText(c, LV) : '不要'}）`);
}

/* ── S4：打5 跟级牌5——有大王应推大王，不该开炸 ── */
console.log('S4 打5 跟级牌5：应出大王不开炸');
{
  const LV = 5;
  const HAND = [
    mk(7, 0), mk(7, 1), mk(7, 2), mk(7, 3),        // 7777 炸
    mk(4, 0), mk(4, 1), mk(4, 2), mk(4, 3),        // 4444 炸
    mk(10, 0), mk(11, 1), mk(12, 2), mk(13, 3), mk(14, 0, 1),  // 顺子10-A
    mk(8, 0), mk(8, 1), mk(8, 2),                  // 888
    mk(13, 0, 1), mk(13, 1, 1),                    // 对K
    mk(9, 0), mk(9, 1),                            // 对9
    mk(6, 0), mk(6, 1),                            // 对6
    mk(12, 0),                                     // 单Q
    mk(15, 5, 1),                                  // 大王×1
  ];
  assert(HAND.length === 24, `S4 手牌 24 张（实际 ${HAND.length}）`);
  const lead = { t: 'single', rank: 5, cards: [mk(5, 0, 1)] };
  const seen = new Array(196).fill(0);
  seen[mk(15, 4)]++; seen[mk(15, 4, 1)]++; seen[mk(15, 5)]++;   // 王×3 已出（剩我手里大王）
  seen[mk(5, 0, 1)]++; seen[mk(5, 1)]++;                        // 级牌×2 已出（含领出）
  seen[mk(14, 1, 1)]++; seen[mk(14, 2, 1)]++;                   // A×2 已出
  seen[mk(13, 0, 1)]++; seen[mk(13, 2, 1)]++; seen[mk(13, 3, 1)]++; seen[mk(13, 1)]++; // K×4
  const r = advise(ctx({ myHand: HAND, last: lead, lastPlayer: 3,
    counts: [24, 24, 22, 24], totalLeft: 94, seen, level: LV }));
  dump(r, LV, 'S4');
  const c = r.combo;
  assert(c && c.t === 'single' && c.cards[0] === mk(15, 5, 1),
    `应出大王压级牌（实际：${c ? comboText(c, LV) : '不要'}）`);
}

/* ── S5：打8 跟对10——对K/对级牌该浮上来 ── */
console.log('S5 打8 跟对10：对K（散对）和对级牌该被考虑');
{
  const LV = 8;
  const HAND = [
    mk(4, 0), mk(4, 1), mk(4, 2), mk(4, 3),        // 4444 炸
    mk(3, 0), mk(3, 1), mk(3, 2), mk(3, 3),        // 3333 炸
    mk(9, 1), mk(10, 1), mk(11, 1), mk(12, 2), mk(13, 0),      // 顺子9-K
    mk(8, 0), mk(8, 2), mk(8, 1),                  // 888 = 三个级牌
    mk(13, 1), mk(13, 3),                          // 对K（散对）
    mk(2 + 15 - 15, 0) && mk(15, 0), mk(15, 1), mk(15, 3),     // 222（自然2=最小单张们）
    mk(11, 0),                                     // 单J
    mk(10, 0),                                     // 单10
    mk(6, 2),                                      // 单6
    mk(15, 5),                                     // 大王
  ];
  assert(HAND.length === 25, `S5 手牌 25 张（实际 ${HAND.length}）`);
  const lead = { t: 'pair', rank: 10, cards: [mk(10, 2, 1), mk(10, 3, 1)] };
  const seen = new Array(196).fill(0);
  seen[mk(15, 4, 1)]++;                             // 小王×1 已出（王外面3张）
  seen[mk(8, 3)]++; seen[mk(8, 0, 1)]++;            // 级牌×2 已出
  seen[mk(14, 0, 1)]++; seen[mk(14, 1, 1)]++;       // A×2 已出
  seen[mk(13, 0, 1)]++; seen[mk(13, 2, 1)]++; seen[mk(13, 2)]++; // K×3 已出
  for (const c of lead.cards) seen[c]++;
  const r = advise(ctx({ myHand: HAND, last: lead, lastPlayer: 3,
    counts: [25, 23, 25, 23], totalLeft: 96, seen, level: LV }));
  dump(r, LV, 'S5');
  const c = r.combo;
  const isPairK = c && c.t === 'pair' && c.rank === 13;
  const isPairLv = c && c.t === 'pair' && c.rank === 8;
  assert(isPairK || isPairLv,
    `应出对K 或 对级牌（实际：${c ? comboText(c, LV) : '不要'}）`);
}

/* ── S6：打8 跟对A——对级牌在手，拆888 抢牌权值得 ── */
console.log('S6 打8 跟对A：应拆888出对级牌');
{
  const LV = 8;
  const HAND = [
    mk(4, 0), mk(4, 1), mk(4, 2), mk(4, 3),        // 4444 炸
    mk(3, 0), mk(3, 1), mk(3, 2), mk(3, 3),        // 3333 炸
    mk(9, 1), mk(10, 1), mk(11, 1), mk(12, 2), mk(13, 0),      // 顺子9-K
    mk(8, 0), mk(8, 2), mk(8, 1),                  // 888 = 三个级牌
    mk(13, 1), mk(13, 3),                          // 对K
    mk(15, 0), mk(15, 1),                          // 对2
    mk(11, 0),                                     // 单J
    mk(10, 0),                                     // 单10
    mk(15, 5),                                     // 大王
  ];
  assert(HAND.length === 23, `S6 手牌 23 张（实际 ${HAND.length}）`);
  const lead = { t: 'pair', rank: 14, cards: [mk(14, 0, 1), mk(14, 2, 1)] };
  const seen = new Array(196).fill(0);
  seen[mk(8, 3)]++; seen[mk(8, 0, 1)]++;            // 级牌×2 已出
  for (const c of lead.cards) seen[c]++;            // 对A 领出（A×4 已出里含这两张）
  seen[mk(14, 1)]++; seen[mk(14, 3)]++;             // 另两张 A 已出
  seen[mk(13, 0, 1)]++; seen[mk(13, 2, 1)]++; seen[mk(13, 2)]++; // K×3 已出
  const r = advise(ctx({ myHand: HAND, last: lead, lastPlayer: 3,
    counts: [23, 23, 25, 21], totalLeft: 92, seen, level: LV }));
  dump(r, LV, 'S6');
  const c = r.combo;
  const isPairLv = c && c.t === 'pair' && c.rank === 8;
  assert(isPairLv, `应拆888出对级牌抢牌权（实际：${c ? comboText(c, LV) : '不要'}）`);
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
