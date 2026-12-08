/* fix44 探针：六场景（2026-11-24 用户截图批）
 *
 * S1 跟单8：手 7777 + 顺子10JQKA + 999 + 666 + 88 + 333 + 44 ——
 *    最小跟单 9 要拆三个9，抢不到牌权 → 应建议"不要"（没有不拆结构的单张）。
 * S2 自由领出：同手牌 —— 有对4（在三带3带4里）和对8（在三带6带8里），
 *    同手数 → 应出对4（领出先小后大），不该"大牌先稳住、小的后面走"。
 * S3 跟三个J带对3：手 KKK + 33 + 88 + 44 + 散 —— 带牌越小越好 → KKK带33。
 * S4 跟对3（级牌6）：手 ♥3457+红桃6癞子=人造同花顺 + 4♠（对4要拆同花顺）
 *    + 干净的对6 —— 应出对6，不该拆同花顺出对4。
 * S5 对家已走完：手 7777 + 5 张散 —— 对手领对Q 应开炸拦二游，不该"炸弹先留着"。
 * S6 残局10张：残局搜索解释要说明"为什么是这条最快"，不是随手按组牌拆。
 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText } from '../guandan-core.js';
import { __dbg } from '../coach/brain.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const SJ = (d = 0) => [72, 180][d];           // 小王真 id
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
  console.log('text:', (r.text || '').slice(0, 220));
  const d = __dbg.last;
  if (d?.scored) {
    for (const s of d.scored.slice(0, 6)) {
      const t = s.p ? comboText(s.p, g.level) : '(pass)';
      console.log(`  ${t} s=${s.s} gain=${s.gain} keep=${s.keep} brk=${s.brk ?? '-'} facts=[${(s.facts || []).map(f => f.k).join(',')}]`);
    }
    for (const s of d.scored.slice(0, 3)) {
      if (s.why?.length) console.log(`  why[${s.p ? comboText(s.p, g.level) : 'pass'}]: ${s.why.join(' | ').slice(0, 200)}`);
    }
  }
  return r;
}

/* ── S1：左手AI领单8。手 22 张 ── */
const HAND_A = [
  mk(7, 0), mk(7, 1), mk(7, 2), mk(7, 3),                    // 7777 炸
  mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0), mk(14, 0),     // ♥10-A 顺子
  mk(9, 1), mk(9, 2), mk(9, 3),                              // 999
  mk(6, 0), mk(6, 1), mk(6, 2),                              // 666
  mk(8, 0), mk(8, 1),                                        // 88
  mk(3, 0), mk(3, 1), mk(3, 2),                              // 333
  mk(4, 0), mk(4, 1),                                        // 44
];
{
  const lead = [mk(8, 2)];                                   // 单8
  const g = newGame();
  const pool = fillPool([...HAND_A, ...lead]);
  g.hands = [HAND_A, [lead[0], ...pool.splice(0, 25)], pool.splice(0, 26), pool.splice(0, 26)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? HAND_A.length : 26);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(1, { t: 'single', rank: 8, cards: lead });
  g._pass(2); g._pass(3);
  const r = dump(g, 'S1 跟单8（出9拆三个9 抢不到牌权 → 应不要）');
  const isSingle9 = r.combo && r.combo.t === 'single' && r.combo.rank === 9;
  const d = __dbg.last;
  const passShown = !r.combo;
  const riskyTagged = (d?.scored || []).some(x => x.p?.t === 'single' && x.p.rank === 9
    && (x.facts || []).some(f => f.k === 'pairBreakRisky' && f.trio));
  console.log(riskyTagged ? '  ✓ 单9 已被标记"拆三个9跟单白烧"' : '  ✗ 单9 未标记拆三张');
  console.log(!isSingle9 ? 'PASS 未推荐单9拆三张' : `FAIL 仍推荐单9: ${r.headline}`);
}

/* ── S2：同一手牌自由领出（对4 vs 对8）── */
{
  const g = newGame();
  const pool = fillPool(HAND_A);
  g.hands = [HAND_A, pool.splice(0, 27), pool.splice(0, 27), pool.splice(0, 26)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? HAND_A.length : 27);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  const r = dump(g, 'S2 自由领出（对8 与 对4 同手数 → 应出对4）');
  if (r.combo && r.combo.t === 'pair') {
    console.log(r.combo.rank === 4 ? 'PASS 领出对4（最小的对）' : `FAIL 领出对${r.combo.rank} 而不是对4`);
  } else {
    console.log(`INFO 领出的是 ${comboText(r.combo, 15) || 'pass'}（非对子，看是否整组走）`);
  }
}

/* ── S3：左手AI领三个J带对3。手 15 张：KKK + 33 + 88 + 44 + 散 ── */
{
  const myHand = [
    mk(13, 0), mk(13, 1), mk(13, 2),           // KKK
    mk(3, 0), mk(3, 1),                        // 33
    mk(8, 0), mk(8, 1),                        // 88
    mk(4, 0), mk(4, 1),                        // 44
    mk(12, 0), mk(10, 0), mk(14, 0), mk(6, 0), mk(7, 0), mk(9, 0),
  ];
  const lead = [mk(11, 1), mk(11, 2), mk(11, 3), mk(3, 2), mk(3, 3)];   // JJJ+33
  const g = newGame();
  const pool = fillPool([...myHand, ...lead]);
  g.hands = [myHand, [lead[0], lead[1], lead[2], lead[3], lead[4], ...pool.splice(0, 20)], pool.splice(0, 26), pool.splice(0, 26)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? myHand.length : 25);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(1, { t: 'trio2', trio: 11, rank: 11, pair: 3, cards: lead });
  g._pass(2); g._pass(3);
  const r = dump(g, 'S3 跟JJJ带33（带牌越小越好 → KKK带33）');
  const ok = r.combo && r.combo.t === 'trio2' && r.combo.pair === 3;
  console.log(ok ? 'PASS KKK带33（带牌最小）' : `FAIL 带的不是对3: ${r.combo ? comboText(r.combo, 15) : 'pass'}`);
}

/* ── S4：右手AI领对3（级牌6）。手 14 张：人造同花顺 + 干净对6 ── */
{
  const myHand = [
    mk(3, 2), mk(4, 2), mk(5, 2), mk(7, 2), mk(6, 2),    // ♥3457 + 红桃6癞子 = 同花顺34567
    mk(4, 0),                                            // 4♠（对4 = 4♥4♠ 要拆同花顺）
    mk(6, 0), mk(6, 1),                                  // 66 干净
    mk(9, 0), mk(9, 1),                                  // 99
    mk(12, 0), mk(14, 1), mk(5, 0), mk(10, 0),
  ];
  const lead = [mk(3, 0), mk(3, 1)];                     // 对3
  const g = newGame(4);                                  // 级牌6
  const pool = fillPool([...myHand, ...lead]);
  g.hands = [myHand, pool.splice(0, 25), pool.splice(0, 25), [lead[0], lead[1], ...pool.splice(0, 24)]];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? myHand.length : 25);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(3, { t: 'pair', rank: 3, cards: lead });
  const r = dump(g, 'S4 跟对3（对4拆人造同花顺 → 应出干净的对6）');
  const ok = r.combo && r.combo.t === 'pair' && r.combo.rank >= 6;
  console.log(ok ? 'PASS 未拆同花顺跟对4' : `FAIL ${r.combo ? comboText(r.combo, 6) : 'pass'}: ${r.headline}`);
}

/* ── S5：对家已走完（头游）。右手AI(剩8张)领对Q。手 9 张：7777 + 5 散 ── */
{
  const myHand = [
    mk(7, 0), mk(7, 1), mk(7, 2), mk(7, 3),    // 7777 炸
    mk(3, 0), mk(4, 1), mk(5, 2), mk(6, 3), mk(9, 0),   // 散张（不同花色，不凑同花顺）
  ];
  const lead = [mk(12, 1), mk(12, 2)];         // 对Q
  const g = newGame();
  const pool = fillPool([...myHand, ...lead]);
  const p1 = [lead[0], lead[1], ...pool.splice(0, 6)];            // 右手AI 8张
  g.hands = [myHand, p1, [], pool.splice(0, 26)];                 // 对家走完
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? myHand.length : s === 1 ? 8 : s === 2 ? 0 : 26);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(1, { t: 'pair', rank: 12, cards: lead });
  g._pass(3);                                // 对家(2)已走完不表态；只等左手(3)表态
  g.turn = 0;
  const r = dump(g, 'S5 对家走完、对手领对Q（应开炸拦二游）');
  const ok = r.combo && r.combo.t === 'bomb';
  console.log(ok ? 'PASS 开炸拦对手' : `FAIL 未开炸: ${r.combo ? comboText(r.combo, 15) : 'pass'}`);
}

/* ── S6：残局（对家头游 + 右手二游已走完，只剩我和左手AI）10 张自由领出 ── */
{
  const myHand = [
    mk(15, 0),                                   // 2
    mk(3, 0), mk(3, 1),                          // 33
    mk(5, 1), mk(6, 0), mk(9, 0),
    mk(11, 0), mk(11, 1),                        // JJ
    SJ(0), BJ(0),                                // 双王
  ];
  const g = newGame();
  const pool = fillPool(myHand);
  const done2 = pool.splice(0, 27);              // 对家的牌（已走完，手牌置空）
  const done3 = pool.splice(0, 27);              // 右手AI 的牌（已走完，手牌置空）
  g.hands = [myHand, pool.splice(0, 8), [], []];
  void done2; void done3;
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? myHand.length : s === 1 ? 8 : 0);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  const r = dump(g, 'S6 残局10张（解释要说明为什么这条最快）');
  const txt = `${r.text || ''} ${(r.reasons || []).join(' ')}`;
  const explained = txt.includes('最快') || txt.includes('每种出法') || txt.includes('模拟');
  console.log(explained ? 'PASS 残局解释带"为什么最快"' : 'FAIL 残局解释没说为什么');
}
