/* fix51 探针（2026-11-28，用户 14 条反馈）
 * S1 跟三10该出KKK整组（图5：被"拆结构"pass 规则误拦）
 * S2 跟对3该出对Q整组（图6：同上）
 * S3 跟单8该往上够Q而非小9（图4）
 * S4 自由出牌单4不许宣称"外面没有更大的同类"（图8）
 */
import { mkCard, comboText } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';

let pass = 0, fail = 0;
const assert = (cond, msg) => {
  if (cond) { pass++; console.log('  ✅', msg); }
  else { fail++; console.log('  ❌', msg); }
};

const mk = (r, s, d = 0) => mkCard(r, s, d);
const LV = 2;   // 本局打 2

function newGame(levelIdx = LV) {
  return {
    level: levelIdx, myHand: [], counts: [27, 27, 27, 27], seen: new Array(196).fill(0),
    last: null, lastPlayer: -1, passCount: 0, log: [], mem: { countOf: () => 0 },
  };
}
function fillPool(exclude) {
  const pool = [];
  for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
    const c = mk(r, s, d);
    if (!exclude.includes(c)) pool.push(c);
  }
  // 洗乱
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool;
}
function dump(g, r, label) {
  const d = __dbg.last;
  console.log(`  [${label}] 建议: ${r.combo ? comboText(r.combo, g.level) : '不要'} | ${r.headline || ''}`);
  return d;
}
function setState(g, hands, turn, lead) {
  g.hands = hands;
  g.turn = turn;
  g.lastPlayer = -1; g.passCount = 0;
  g.last = null;
}

/* ── S1：右手AI领三个10，KKK+33 整组三带二该出（图5）── */
console.log('S1 跟三10：KKK+33 整组该出');
{
  const HAND = [
    mk(14, 0), mk(15, 0),                                   // A 2♠
    mk(3, 0), mk(4, 0), mk(5, 0),                           // 345
    mk(6, 0), mk(6, 1), mk(6, 2), mk(6, 3),                 // 6666 炸
    mk(7, 0), mk(8, 0), mk(9, 0), mk(10, 0), mk(11, 0),     // ♣7-J
    mk(13, 0), mk(13, 1), mk(13, 2), mk(13, 3),             // KKKK
    mk(3, 1), mk(3, 2),                                     // 对3
    mk(7, 1),
  ];
  const lead = [mk(10, 1, 1), mk(10, 2, 1), mk(10, 3, 1)];  // 右手AI 三个10
  const g = newGame();
  const pool = fillPool([...HAND, ...lead]);
  g.hands = [HAND, pool.splice(0, 27), pool.splice(0, 27), [lead[0], ...pool.splice(0, 24)]];
  g.last = { t: 'triple', rank: 10, cards: lead };
  g.lastPlayer = 3;
  g.turn = 0;
  const r = advise({ myHand: HAND, mySeat: 0, last: g.last, lastPlayer: 3, partnerSeat: 2,
    counts: [21, 26, 27, 22], totalLeft: 96, log: { partnerPlays: () => [] }, mem: g.mem,
    seen: g.seen, level: g.level, endgame: null, passes: [] });
  dump(g, r, 'S1');
  const d = __dbg.last;
  const kCand = d?.scored?.find(x => x.p.t === 'trio2' && x.p.trio === 13);
  console.log('  KKK带对3 候选:', kCand ? `s=${kCand.s} keep=${kCand.keep} after=${kCand.after} facts=${JSON.stringify((kCand.facts||[]).map(f=>f.k))}` : '(不在 scored)');
  /* fix88（2026-12-13 用户"三带二压三张不允许啊"）：撤回 fix51 的这条锁。
   * 三带二与三张是两种独立牌型、互不相压，KKK带对3 跟三个10 不是合法跟法。
   * 现在唯一能跟的是炸/同花顺（KKKK、6666、♣7-J 同花顺），跟小牌不划算就劝不要。 */
  if (r.combo && r.combo.t === 'trio2') {
    assert(false, `三带二不能跟三张，仍推荐 ${comboText(r.combo, g.level)}`);
  } else if (!r.combo) {
    assert(!/KKK\s*带\s*对\s*3|三个K带对/.test((r.story || []).join('')),
      '劝不要时不能把非法的"KKK带对3"当跟法讲（三带二压三张不允许）');
  } else {
    assert(['bomb', 'tonghua', 'saturn'].includes(r.combo.t),
      `跟三张只能用更大三张/炸/同花顺，实际 ${comboText(r.combo, g.level)}`);
  }
}

/* ── S2：左手AI领对3，对Q 整组该出（图6）── */
console.log('S2 跟对3：对Q 整组该出');
{
  const HAND = [
    mk(3, 0), mk(4, 0), mk(5, 0), mk(6, 0), mk(7, 0),      // ♣3-7 顺子
    mk(15, 0), mk(15, 1),                                   // 对2
    mk(8, 1), mk(8, 2), mk(8, 3),                           // 888
    mk(9, 1), mk(9, 2),                                     // 对9
    mk(11, 1), mk(11, 2),                                   // 对J
    mk(12, 1), mk(12, 3),                                   // 对Q（周围无同花/连对结构）
    mk(14, 1),                                              // 散A
    mk(13, 3),                                              // 散K
    mk(4, 2), mk(5, 2), mk(6, 2),
  ];
  const lead = [mk(3, 1, 1), mk(3, 2, 1)];                  // 左手AI 对3
  const g = newGame();
  const pool = fillPool([...HAND, ...lead]);
  g.hands = [HAND, [lead[0], lead[1], ...pool.splice(0, 25)], pool.splice(0, 27), pool.splice(0, 27)];
  g.last = { t: 'pair', rank: 3, cards: lead };
  g.lastPlayer = 1;
  g.turn = 0;
  const r = advise({ myHand: HAND, mySeat: 0, last: g.last, lastPlayer: 1, partnerSeat: 2,
    counts: [25, 25, 27, 27], totalLeft: 104, log: { partnerPlays: () => [] }, mem: g.mem,
    seen: g.seen, level: g.level, endgame: null, passes: [] });
  dump(g, r, 'S2');
  const d = __dbg.last;
  const qCand = d?.scored?.find(x => x.p.t === 'pair' && x.p.rank === 12);
  console.log('  对Q 候选:', qCand ? `s=${qCand.s} keep=${qCand.keep} after=${qCand.after} gain=${qCand.gain} facts=${JSON.stringify((qCand.facts||[]).map(f=>f.k))}` : '(不在 scored)');
  assert(r.combo && r.combo.t === 'pair' && r.combo.rank >= 11,
    `对子整组跟对3即可（对J/对Q都行；实际：${r.combo ? comboText(r.combo, g.level) : '不要'}）`);
}

/* ── S3：左手AI剩4张领单8，该往上够Q而不是小9（图4）── */
console.log('S3 跟单8：小9亏，该往上够Q（或讲清为什么出9）');
{
  const HAND = [
    mk(6, 0), mk(6, 1),                                     // 对6
    mk(7, 0), mk(7, 1),                                     // 对7
    mk(8, 0), mk(8, 1), mk(8, 2), mk(8, 3),                 // 8888 炸
    mk(9, 0),                                               // 9
    mk(10, 0), mk(10, 1),                                   // 对10
    mk(11, 0),                                              // J
    mk(12, 1),                                              // 单Q（散张）
    mk(3, 0), mk(4, 0), mk(5, 0), mk(6, 2), mk(7, 2),
  ];
  const lead = [mk(8, 1, 1)];                                // 左手AI 单8
  const g = newGame();
  const pool = fillPool([...HAND, ...lead]);
  g.hands = [HAND, [lead[0], ...pool.splice(0, 3)], pool.splice(0, 27), pool.splice(0, 27)];
  g.last = { t: 'single', rank: 8, cards: lead };
  g.lastPlayer = 1;
  g.turn = 0;
  const r = advise({ myHand: HAND, mySeat: 0, last: g.last, lastPlayer: 1, partnerSeat: 2,
    counts: [17, 4, 27, 27], totalLeft: 75, log: { partnerPlays: () => [] }, mem: g.mem,
    seen: g.seen, level: g.level, endgame: null, passes: [] });
  dump(g, r, 'S3');
  const c = r.combo;
  if (c && c.t === 'single' && c.rank >= 12) {
    assert(true, `出了大牌${comboText(c, g.level)}往上够`);
  } else if (c && c.t === 'single' && c.rank === 9) {
    const story = (r.story || []).join('');
    assert(story.includes('Q') && (story.includes('够') || story.includes('大牌')),
      '出小9时必须讲清"Q 档更该够"的账（为什么不出大牌）');
  } else {
    assert(!c, '要么往上够Q，要么不要——不该出小9硬压');
  }
}

/* ── S4：自由出牌单4，不许宣称"外面没有更大的同类"（图8）── */
console.log('S4 自由出牌单4：不许宣称 safe');
{
  const HAND = [
    mk(4, 0), mk(6, 0), mk(6, 1), mk(7, 0), mk(7, 1),
    mk(8, 0), mk(8, 1), mk(8, 2), mk(8, 3),
    mk(9, 0), mk(10, 0), mk(10, 1), mk(10, 2), mk(10, 3),
    mk(4, 1), mk(4, 2), mk(5, 0), mk(6, 2),
    mk(11, 0), mk(12, 0), mk(13, 0), mk(14, 0), mk(15, 0),
  ];
  const g = newGame();
  const pool = fillPool(HAND);
  g.hands = [HAND, pool.splice(0, 27), pool.splice(0, 27), pool.splice(0, 27)];
  g.turn = 0; g.last = null; g.lastPlayer = -1;
  const r = advise({ myHand: HAND, mySeat: 0, last: null, lastPlayer: -1, partnerSeat: 2,
    counts: [23, 27, 27, 27], totalLeft: 104, log: { partnerPlays: () => [] }, mem: g.mem,
    seen: g.seen, level: g.level, endgame: null, passes: [] });
  const story = (r.story || []).join('');
  assert(!/没有更大的同类|没人接得住/.test(story) || (r.combo && r.combo.rank >= 14),
    `单4/小牌不得宣称"外面没有更大的同类能压"（建议：${r.combo ? comboText(r.combo, g.level) : '不要'}）`);
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
