/* fix45 探针（2026-11-25 用户截图批）
 *
 * S1 跟对Q 推对级牌（级牌2）：手 26 张含 同花顺♣3-7 + AAAA炸 + 大王 ——
 *    解释要算上反制资产：被压/被炸也不怕，手里还有同花顺和炸弹能炸回来
 *    （用户："出了炸弹，同花顺也得算下"）；①行要有 A 的计数和猜牌断张。
 * S2 自由领出推对4：手 25 张含 同花顺 + 4炸 + 大王 + 散5 ——
 *    要解释为什么没走单5：单5被压下一手大王收回，有打有收
 *    （用户："没解释为什么没出单牌5，单牌5可以有打有收-大王"）。
 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText } from '../guandan-core.js';
import { __dbg } from '../coach/brain.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const BJ = (d = 0) => [87, 195][d];           // 大王真 id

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

function dump(g, label) {
  const r = g.teach();
  console.log(`\n=== ${label} ===`);
  console.log('headline:', r.headline);
  (r.story || []).forEach((l, i) => console.log(`  ${i + 1} ${l}`));
  const d = __dbg.last;
  if (d?.scored?.length) {
    const top = d.scored[0];
    console.log(`  top facts=[${(top.facts || []).map(f => f.k).join(',')}]`);
  }
  return r;
}

/* ── S1：右手AI领对Q。手 26 张（级牌2）── */
const HAND_S1 = [
  mk(3, 2), mk(4, 2), mk(5, 2), mk(6, 2), mk(7, 2),          // ♣3-7 同花顺
  mk(14, 2), mk(14, 3), mk(14, 0), mk(14, 1),                // AAAA 炸
  mk(7, 0), mk(7, 1), mk(8, 0), mk(8, 1), mk(9, 0), mk(9, 1),// 连对7-9
  mk(15, 2), mk(15, 3),                                      // 对级牌(2)
  mk(11, 0),                                                 // J♠
  mk(6, 0), mk(6, 2),                                        // 对6
  mk(4, 2), mk(4, 0),                                        // 对4
  mk(13, 0),                                                 // K♠
  mk(10, 0), mk(5, 0),                                       // 散 10 5
  BJ(0),                                                     // 大王
];
{
  const lead = [mk(12, 1), mk(12, 2)];                       // 对Q
  const g = newGame();
  const pool = fillPool([...HAND_S1, ...lead]);
  g.hands = [HAND_S1, [lead[0], lead[1], ...pool.splice(0, 23)], pool.splice(0, 26), pool.splice(0, 26)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? HAND_S1.length : s === 1 ? 25 : 27);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(1, { t: 'pair', rank: 12, cards: lead });
  g._pass(2); g._pass(3);
  const r = dump(g, 'S1 跟对Q 推对级牌（解释要算上同花顺+炸弹反制资产）');
  const story = (r.story || []).join('\n');
  const pairLv = r.combo && r.combo.t === 'pair' && r.combo.rank === 15;
  const hasBackup = story.includes('同花顺') && story.includes('炸弹') && story.includes('炸回来');
  const hasA = story.includes('A 外面还剩');
  console.log(pairLv ? '  ✓ 推对级牌（最小够压）' : `  ✗ 推的是 ${r.combo ? comboText(r.combo, 15) : 'pass'}`);
  console.log(hasBackup ? '  ✓ 反制资产已算进解释' : '  ✗ 解释没算同花顺/炸弹反制');
  console.log(hasA ? '  ✓ ①行有 A 计数' : '  ✗ ①行缺 A 计数');
  console.log(pairLv && hasBackup && hasA ? 'PASS' : 'FAIL');
}

/* ── S2：自由领出。手 26 张（级牌2），贴近截图：顺子34567 + 同花顺♣34567 ── */
const HAND_S2 = [
  mk(3, 0), mk(3, 2), mk(4, 0), mk(4, 2), mk(5, 2), mk(6, 2), mk(7, 2), // 顺子3♠4♠5♣6♣7♣ + 同花顺♣3-7
  mk(14, 2), mk(14, 3), mk(14, 0), mk(14, 1),                // AAAA 炸
  mk(7, 0), mk(7, 1), mk(8, 0), mk(8, 1), mk(9, 0), mk(9, 1),// 连对7-9
  mk(11, 0), mk(11, 2),                                      // 对J
  mk(6, 0), mk(6, 2),                                        // 对6
  mk(4, 2), mk(4, 0),                                        // 对4
  mk(10, 0), mk(5, 0),                                       // 散 10 5（单5=有打有收）
  BJ(0),                                                     // 大王
];
{
  const g = newGame();
  const pool = fillPool(HAND_S2);
  g.hands = [HAND_S2, pool.splice(0, 27), pool.splice(0, 27), pool.splice(0, 24)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? HAND_S2.length : 27);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  const r = dump(g, 'S2 自由领出（有打有收要讲出来：单张领出说被压有大王收；整组领出说单5备选）');
  const story = (r.story || []).join('\n');
  const isSingle = r.combo && r.combo.t === 'single';
  const hasRecap = story.includes('有打有收');
  const ok = isSingle ? hasRecap : (story.includes('单5') && hasRecap);
  console.log(`  领出 ${r.combo ? comboText(r.combo, 15) : 'pass'}（${isSingle ? '单张→要求讲有打有收' : '整组→要求讲单5备选'}）`);
  console.log(ok ? 'PASS' : 'FAIL 没讲有打有收');
}

/* ── S3：自由领出、纯对子手牌（无顺子可偷）：对4 或 单5 有打有收，两者都要讲清 ── */
const HAND_S3 = [
  mk(3, 2), mk(4, 2), mk(5, 2), mk(6, 2), mk(7, 2),          // ♣3-7 同花顺
  mk(14, 2), mk(14, 3), mk(14, 0), mk(14, 1),                // AAAA 炸
  mk(8, 1), mk(8, 3), mk(9, 1), mk(9, 3),                    // 对8 对9（红/方）
  mk(11, 1), mk(11, 3),                                      // 对J
  mk(6, 1), mk(6, 3),                                        // 对6
  mk(4, 1), mk(4, 3),                                        // 对4
  mk(5, 0), mk(10, 0),                                       // 散 5 10（单5=有打有收）
  BJ(0),                                                     // 大王
];
{
  const g = newGame();
  const pool = fillPool(HAND_S3);
  g.hands = [HAND_S3, pool.splice(0, 27), pool.splice(0, 27), pool.splice(0, 24)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? HAND_S3.length : 27);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  const r = dump(g, 'S3 自由领出纯对子手牌（单5大王兜底必须被解释）');
  const story = (r.story || []).join('\n');
  const isSingle = r.combo && r.combo.t === 'single';
  const hasRecap = story.includes('有打有收');
  const ok = isSingle ? hasRecap : (story.includes('单5') && hasRecap);
  console.log(`  领出 ${r.combo ? comboText(r.combo, 15) : 'pass'}`);
  console.log(ok ? 'PASS' : 'FAIL');
}
