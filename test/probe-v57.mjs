/* ══════════════════════════════════════════════════════════════════
 * probe-v57.mjs — fix57 探针（2026-12-01）
 * 用户 14 条截图反馈：复盘虚报拆结构 / 剩一张头游 / 收官打法 / 三带二走死料
 * / 可打可不打的小对 / 拆对7跟小单 / recapAsset 炸弹口径 / 顺子vs小对
 * ══════════════════════════════════════════════════════════════════ */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText, legalPlays, rankOf, orderOfRank, isJoker, suitOf } from '../guandan-core.js';
import { __dbg, recapAsset } from '../coach/brain.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const ordOf = (c, lv) => isJoker(c) ? (suitOf(c) === 5 ? 18 : 17) : orderOfRank(rankOf(c), lv);
let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); pass++; console.log(`✅ ${name}`); }
  catch (e) { fail++; console.log(`❌ ${name}\n   ${e.message}`); }
}

function newGame(levelIdx = 0) {
  const g = new GuandanGame({ levelIdx, auto: false, onEvent: () => {} });
  g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
  g.phase = PHASE.PLAY;
  return g;
}
function fillPool(used) {
  const pool = [];
  for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
    const c = mkCard(r, s, d);
    if (!used.includes(c) && !pool.includes(c)) pool.push(c);
  }
  return pool;
}
function dump(g, label, full = false) {
  const r = g.teach();
  console.log(`\n=== ${label} ===`);
  console.log('headline:', r.headline);
  (r.story || []).forEach((l, i) => console.log(`  ${i + 1} ${l}`));
  const d = __dbg.last;
  if (d?.scored?.length) {
    const list = full ? d.scored : d.scored.slice(0, 6);
    console.log('  scored:', list.map(x =>
      `${comboText(x.p, g.level)}(s=${Math.round(x.s)}${x.keep === false ? ',keep=false' : ''})`).join(' '));
  }
  return r;
}

/* ── S1（fix57-A）：复盘 _brokeOf 与最佳组牌同口径 ── */
{
  const g = newGame();
  // 顺子4-8 抽走一张 6，剩下两张 6 成对——打对6（整对）不算拆
  const hand = [mk(4, 1), mk(5, 2), mk(6, 2), mk(7, 3), mk(8, 1),
    mk(6, 0), mk(6, 3), mk(9, 1), mk(9, 2), mk(10, 0), mk(11, 0), mk(12, 1)];
  const pair6 = [mk(6, 0), mk(6, 3)];
  check('S1a 整对6出（顺子用第三张6）→ 不算拆结构', () => {
    const brk = g._brokeOf(hand, pair6);
    if (brk) throw new Error(`旧口径会虚报，新口径仍报：${brk}`);
  });
  // 顺子10-A 里抽 A，但手上还有一张散 A：不管 arrange 把 A 排进顺子还是
  // 排成对A，都不许再冒出旧 groupsOf 的"11 张大连段"式虚报（顺子X）
  const hand2 = [mk(4, 1), mk(5, 2), mk(6, 2), mk(7, 3), mk(8, 1),
    mk(9, 1), mk(10, 0), mk(11, 0), mk(12, 1), mk(13, 1), mk(14, 3), mk(14, 1)];
  check('S1b 有散A补位时不得虚报"拆顺子"', () => {
    const brk = g._brokeOf(hand2, [mk(14, 3)]);
    if (brk && brk.includes('顺子')) throw new Error(`虚报：${brk}`);
  });
  // 真拆：顺子10-A 抽 A、没有散 A → 该报"顺子10"
  const hand3 = [mk(4, 1), mk(5, 2), mk(6, 2), mk(7, 3), mk(8, 1),
    mk(9, 1), mk(10, 0), mk(11, 0), mk(12, 1), mk(13, 1), mk(14, 3)];
  check('S1c 顺子里抽A且无补位 → 仍要报拆（不许全豁免）', () => {
    const brk = g._brokeOf(hand3, [mk(14, 3)]);
    if (!brk) throw new Error('真拆没报出来');
    if (!brk.includes('顺子')) throw new Error(`报错名：${brk}`);
  });
}

/* ── S2（fix57-C）：剩一张必出＝头游（打 J）── */
{
  const g = newGame(9);
  const last = [mk(14, 0)];                       // 对家领单A
  const pool = fillPool([mk(15, 4), ...last]);
  g.hands = [[mk(15, 4)], pool.splice(0, 10), [mk(13, 0)], pool.splice(0, 10)];
  g.turn = 0; g.lastPlayer = 2;
  g._apply(2, { t: 'single', rank: 14, cards: [...last] });
  g._pass(3);                       // 3 过完就轮到 0（0→1→2→3→0）
  const r = dump(g, 'S2 剩一张小王、对家领单A → 必出拿头游');
  check('S2 建议出小王（不劝不要）', () => {
    if (r.pass) throw new Error('仍建议不要');
    if (!r.combo || r.combo.cards[0] !== mk(15, 4)) throw new Error('没推最后一张');
    const txt = (r.text || '') + (r.story || []).join('');
    if (!/头游/.test(txt)) throw new Error('文案没讲头游');
  });
}

/* ── S3（fix57-E）：自由牌 对2 vs 三带二走死料（打 J）── */
const HAND_J = [
  mk(8, 0), mk(8, 1), mk(9, 2), mk(9, 1), mk(10, 0), mk(10, 3),   // 88 99 10 10
  mk(3, 3), mk(4, 0), mk(5, 1), mk(6, 3), mk(7, 1),               // 3-7 顺坯
  mk(14, 0), mk(14, 1), mk(14, 2),                                // A×3
  mk(13, 1), mk(13, 2),                                           // 对K
  mk(11, 1), mk(11, 2),                                           // 对J
  mk(3, 0), mk(3, 1),                                             // 对3
  mk(15, 0), mk(15, 1),                                           // 对2
  mk(12, 1), mk(9, 3),                                            // Q、散9
  mk(15, 5), mk(15, 4),                                           // 大王 小王
];
{
  const g = newGame(9);
  const pool = fillPool(HAND_J);
  g.hands = [HAND_J, pool.splice(0, 24), [mk(6, 0)], pool.splice(0, 24)];
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  const r = dump(g, 'S3 自由牌（对2/JJ/KK/AAA 在手）→ 期望三带二走死料，不裸出对2');
  check('S3 不推荐裸对2（2 该捆进三带二整走）', () => {
    const c = r.combo;
    if (c && c.t === 'pair' && ordOf(c.cards[0], g.level) === 2) {
      throw new Error(`仍推荐裸对2；story=${(r.story || []).join(' | ')}`);
    }
  });
}

/* ── S7（fix57-F）：跟对6 出对K 拆 AAAKK → 账要讲出来 ── */
{
  const g = newGame(9);
  const lead = [mk(6, 2), mk(6, 1)];
  const pool = fillPool([...HAND_J, ...lead]);
  g.hands = [HAND_J, pool.splice(0, 22), [mk(5, 0)], pool.splice(0, 22)];
  g.turn = 0;
  g._apply(3, { t: 'pair', rank: 6, cards: [...lead] });   // 3 出完轮到 0
  const r = dump(g, 'S7 跟对6（手 AAAKK）→ 对K 的账要讲三带二');
  check('S7 推对K时必须讲"三带二整组拆开"的账', () => {
    const c = r.combo;
    const isKPair = c && c.t === 'pair' && rankOf(c.cards[0]) === 13;
    if (isKPair) {
      const txt = (r.story || []).join('');
      if (!/三带二|整组/.test(txt)) throw new Error('推了对K但没讲三带二的账');
    }
  });
}

/* ── S4（fix57-H/H2）：收官（对手5/7张）领出 → 整组大牌，不是中小对J（打 8）── */
const HAND_END = [
  mk(4, 3), mk(5, 2), mk(6, 2), mk(7, 2), mk(8, 0),      // 顺子4-8（♠8=级牌自然张）
  mk(10, 3), mk(11, 3), mk(12, 3), mk(13, 3), mk(14, 3), // 顺子10-A
  mk(11, 0), mk(11, 1),                                   // 对J
  mk(7, 0), mk(7, 1), mk(9, 1), mk(9, 2),                 // 77 99
  mk(15, 5),                                              // 大王
];
{
  const g = newGame(6);
  const pool = fillPool(HAND_END);
  g.hands = [HAND_END, pool.splice(0, 5), [], pool.splice(0, 7)];
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  const r = dump(g, 'S4 收官（对手5/7张、对家已走完）→ 期望顺子/大牌，不是小对J', true);
  check('S4 收官不推荐中小对子领出', () => {
    const c = r.combo;
    if (c && c.t === 'pair' && ordOf(c.cards[0], g.level) < 16) {
      throw new Error(`收官还推对${rankOf(c.cards[0])}；story=${(r.story || []).join(' | ')}`);
    }
  });
}

/* ── S6（fix57-I）：拆对7跟小单 → 不要（打 J）── */
const HAND_S6 = [
  mk(7, 0), mk(7, 1), mk(9, 2), mk(9, 1), mk(10, 0), mk(10, 3),
  mk(13, 1), mk(13, 2), mk(13, 3),
  mk(14, 0), mk(14, 1), mk(14, 2),
  mk(15, 0), mk(15, 1), mk(15, 4),
  mk(3, 0), mk(3, 1), mk(4, 2), mk(3, 3), mk(4, 3),
];
{
  const g = newGame(9);
  const lead = [mk(5, 2)];
  const pool = fillPool([...HAND_S6, ...lead]);
  g.hands = [HAND_S6, pool.splice(0, 24), [mk(6, 0)], pool.splice(0, 24)];
  g.turn = 0;
  g._apply(1, { t: 'single', rank: 5, cards: [...lead] });
  g._pass(2); g._pass(3);
  const r = dump(g, 'S6 跟单5（最小能压的是拆对7）→ 期望不要');
  check('S6 拆对7跟小单 → 建议不要', () => {
    if (!r.pass) {
      const c = r.combo;
      throw new Error(`仍推荐出${comboText(c, g.level)}`);
    }
    const txt = (r.story || []).join('') + (r.text || '');
    if (!/对7|拆/.test(txt)) throw new Error('不要的账里没讲拆对7');
  });
}

/* ── S5（fix57-D）：recapAsset 炸弹口径 ── */
check('S5 4张A → 报"炸弹A"不报"三个A"', () => {
  const rest = [mk(14, 0), mk(14, 1), mk(14, 2), mk(14, 3), mk(6, 0), mk(6, 1)];
  const t = recapAsset(rest, 11);
  if (!/炸弹/.test(t || '')) throw new Error(`报的是：${t}`);
});
check('S5b 3张K → 仍报"三个K"', () => {
  const t = recapAsset([mk(13, 0), mk(13, 1), mk(13, 2)], 11);
  if (!/三个K/.test(t || '')) throw new Error(`报的是：${t}`);
});

/* ── S8（fix57-J）：自由牌 对5 vs 顺子4-8（img1 原案，打 2）── */
const HAND_S8 = [
  mk(7, 1), mk(8, 1), mk(9, 1), mk(10, 1), mk(15, 1),   // ♥7-10 + ♥级牌2（红桃同花顺）
  mk(4, 1, 1), mk(5, 2), mk(6, 2), mk(7, 3), mk(8, 1, 1), // 顺子4-8 坯（第二副的4/8）
  mk(10, 0), mk(11, 0), mk(12, 1), mk(13, 1), mk(14, 0),// 顺子10-A
  mk(5, 0), mk(5, 3),                                   // 对5
  mk(15, 0),                                            // 自然2
  mk(15, 5), mk(15, 4),                                 // 大王 小王
  mk(4, 0),                                             // 散4
];
{
  const g = newGame(0);   // 打 2：级牌 rank=15
  const pool = fillPool(HAND_S8);
  g.hands = [HAND_S8, pool.splice(0, 22), [mk(6, 1)], pool.splice(0, 22)];
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  const r = dump(g, 'S8 自由牌（对5 vs 顺子4-8）→ 用户：顺子更稳');
  console.log(`  S8 当前推荐：${r.combo ? comboText(r.combo, g.level) : '不要'}`);
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
