/* fix52 探针（2026-11-29，用户截图"这里3留给333好像更合适"）
 * S1 复刻截图手牌（22张：A×6 炸 / 连对8-10 / 777 / 333 / K / 5 / 4 / 小王）：
 *    · arrange 不得把 777 组成"三带对7带3"（拆三张3 当奉献），应 777、333 各自整组
 *    · 自由出牌不得推荐 单3/对3 当探路料；应领真散张（单4）
 *    · 讲解必须把"3 留给 333"的决定讲出来
 * S2 回归：有整对可带时三带二照常组（777+44 → 777带44）
 */
import { mkCard, comboText } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { arrangeHand } from '../coach/arrange.js';

let pass = 0, fail = 0;
const assert = (cond, msg) => {
  if (cond) { pass++; console.log('  ✅', msg); }
  else { fail++; console.log('  ❌', msg); }
};

const mk = (r, s, d = 0) => mkCard(r, s, d);
const LV = 2;   // 本局打 2

function fillPool(exclude) {
  const pool = [];
  for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
    const c = mk(r, s, d);
    if (!exclude.includes(c)) pool.push(c);
  }
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool;
}
const dump = (r, g, label) => {
  console.log(`  [${label}] 建议: ${r.combo ? comboText(r.combo, g.level) : '不要'} | ${r.headline || ''}`);
  for (const l of (r.story || []).slice(0, 8)) console.log('      ·', l);
};

/* ── S1：截图复刻——3 留给 333 ── */
console.log('S1 截图复刻：三张3 不当奉献/探路料，3 留给 333');
const HAND = [
  mk(14, 0), mk(14, 1), mk(14, 1, 1), mk(14, 2), mk(14, 2, 1), mk(14, 3),  // A×6 炸
  mk(8, 0), mk(8, 3),                                                      // 对8
  mk(9, 0), mk(9, 2),                                                      // 对9
  mk(10, 0), mk(10, 2),                                                    // 对10
  mk(7, 0), mk(7, 1), mk(7, 3),                                            // 777
  mk(3, 1), mk(3, 2), mk(3, 3),                                            // 333
  mk(13, 0),                                                               // K
  mk(5, 2),                                                                // 5
  mk(4, 0),                                                                // 4
  mk(15, 4),                                                               // 小王
];
{
  assert(HAND.length === 22, `手牌 22 张（实际 ${HAND.length}）`);
  /* ① 组牌：777、333 各自成组，无"三带对7带3" */
  const arr = arrangeHand(HAND, LV);
  const kinds = arr.groups.map(g => `${g.kind}:${g.cards.map(c => c % 15 + 3).sort((a, b) => a - b).join(',')}`).join(' | ');
  console.log('  组牌:', kinds);
  console.log('  提示:', arr.tips.join(' /// '));
  const hasTrio2 = arr.groups.some(g => g.kind === 'trio2');
  const triple3 = arr.groups.some(g => g.kind === 'triple' && g.cards.every(c => c % 15 + 3 === 3));
  const triple7 = arr.groups.some(g => g.kind === 'triple' && g.cards.every(c => c % 15 + 3 === 7));
  assert(!hasTrio2, '组牌不得把对3 拆去当三带二的奉献');
  assert(triple7 && triple3, '777、333 各自整组成组');
  assert(arr.tips.some(t => t.includes('组不成 333') || t.includes('留成整组')),
    '理牌提示要把"3 留成 333"讲出来');
  /* ② 推荐：不领单3/对3 */
  const pool = fillPool(HAND);
  const r = advise({ myHand: HAND, mySeat: 0, last: null, lastPlayer: -1, partnerSeat: 2,
    counts: [22, 27, 27, 27], totalLeft: 103, log: { partnerPlays: () => [] },
    mem: { countOf: () => 0 }, seen: new Array(196).fill(0), level: LV, endgame: null, passes: [] });
  dump(r, { level: LV }, 'S1');
  const c = r.combo;
  const is3 = c && (c.t === 'single' || c.t === 'pair') && (c.rank ?? c.cards?.[0] % 15 + 3) === 3;
  assert(c && !is3, `推荐不得是单3/对3（实际：${c ? comboText(c, LV) : '不要'}）`);
  assert(c && c.t === 'single' && (c.cards[0] % 15 + 3) === 4,
    `应领真散张单4（实际：${c ? comboText(c, LV) : '不要'}）`);
  /* ③ 讲解：3 留给 333 要讲出来 */
  const story = (r.story || []).join('');
  assert(story.includes('单3我没有让你先走') || story.includes('333'),
    '讲解必须把"3 留给 333"讲出来');
}

/* ── S2：回归——有整对可带时三带二照常 ── */
console.log('S2 回归：整对奉献照常组三带二');
{
  const H2 = [
    mk(7, 0), mk(7, 1), mk(7, 3),        // 777
    mk(4, 0), mk(4, 2),                  // 整对4
    mk(13, 0), mk(12, 0), mk(11, 0),     // K Q J 散张
    mk(15, 4),                           // 小王
  ];
  const arr = arrangeHand(H2, LV);
  const t2 = arr.groups.find(g => g.kind === 'trio2');
  assert(t2 && t2.cards.length === 5, '777+整对4 应组三带二');
  assert(arr.tips.some(t => t.includes('三带对 7 带 4')), `提示应有三带对（${arr.tips.join('/')}）`);
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
