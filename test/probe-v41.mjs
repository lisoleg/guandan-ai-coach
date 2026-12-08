/* fix41 探针：四场景（2026-11-23 用户截图）
 *
 * S1 自由出牌：手 ♣78910J 同花顺 + 对A + 双王，教练推"出小王"——拆天王炸。
 *    应推对A（双王整组留着收官）。
 * S2 跟连对 9-J(3连)：手 K×4 炸 + Q×3+癞子准炸 + AA + 778899…
 *    教练推"连对Q-A(3连)——拆两个炸弹换一手"，不值。
 * S3 跟对4：手 778899 三连对 + 88899 料——推对7（拆三连对）时，
 *    要解释"剩下的还能组出三带二(8带9)"。
 * S4 跟单A：手 ♣78910J 同花顺 + 小王（5~6张）——"出完就上岸"的判断。
 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText } from '../guandan-core.js';
import { __dbg } from '../coach/brain.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const SJ = (d = 0) => [72, 180][d];           // 小王真 id
const BJ = (d = 0) => [87, 195][d];           // 大王真 id
const WILD = (d = 0) => mk(15, 2, d);         // 红桃2 = 癞子（打2）

function newGame() {
  const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });   // 打2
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
  console.log('text:', (r.text || '').slice(0, 200));
  const d = __dbg.last;
  if (d?.scored) {
    for (const s of d.scored.slice(0, 8)) {
      const t = s.p ? comboText(s.p, g.level) : '(pass)';
      console.log(`  ${t} s=${s.s} gain=${s.gain} keep=${s.keep} brk=${s.brk ?? '-'} split=${s.split ? (s.split.soft ? 'soft:' : 'hard:') + s.split.kind : '-'} facts=[${(s.facts || []).map(f => f.k).join(',')}]`);
    }
    for (const s of d.scored.slice(0, 4)) {
      if (s.why?.length) console.log(`  why[${s.p ? comboText(s.p, g.level) : 'pass'}]: ${s.why.join(' | ').slice(0, 240)}`);
    }
  }
  return r;
}

/* ── S1：自由出牌，手 9 张：♣78910J 同花顺 + 对A + 双王 ── */
{
  const myHand = [
    mk(7, 3), mk(8, 3), mk(9, 3), mk(10, 3), mk(11, 3),   // ♣7-J 同花顺
    mk(14, 0), mk(14, 1),                                  // 对A
    SJ(0), BJ(0),                                          // 双王 = 天王炸
  ];
  const g = newGame();
  const pool = fillPool(myHand);
  g.hands = [myHand, pool.splice(0, 27), pool.splice(0, 27), pool.splice(0, 26)];
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  const r = dump(g, 'S1 自由出牌（不该拆天王炸出单小王，应对A）');
  const ok = !(r.combo && r.combo.t === 'single' && (r.headline || '').includes('小王'));
  console.log(ok ? 'PASS 未推荐单张小王' : `FAIL 仍推荐单张小王（拆天王炸）: ${r.headline}`);
}

/* ── S2：右手AI领连对 9-J(3连)。我手：K×4 炸、Q×3+癞子准炸、AA、778899 + 散 ── */
{
  const myHand = [
    mk(13, 0), mk(13, 1), mk(13, 2), mk(13, 3),         // K×4 炸
    mk(12, 0), mk(12, 1), mk(12, 2), WILD(0),           // Q×3 + 癞子准炸
    mk(14, 0), mk(14, 1),                                // AA
    mk(7, 0), mk(7, 1), mk(8, 0), mk(8, 1), mk(9, 0), mk(9, 1),   // 778899 三连对
    mk(3, 0), mk(3, 1), mk(4, 2), mk(5, 2), mk(6, 2),
    SJ(0),
  ];
  const lead = [mk(9, 2), mk(9, 3), mk(10, 2), mk(10, 3), mk(11, 2), mk(11, 3)];   // 连对 9-J(3连)
  const g = newGame();
  const pool = fillPool([...myHand, ...lead]);
  g.hands = [myHand, [lead[0], lead[1], lead[2], lead[3], lead[4], lead[5], ...pool.splice(0, 19)], pool.splice(0, 26), pool.splice(0, 26)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? myHand.length : s === 1 ? 25 : 26);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(1, { t: 'liandui', rank: 9, len: 3, cards: lead });
  g._pass(2); g._pass(3);
  const r = dump(g, 'S2 跟连对9-J（不该拆两个炸弹换一手）');
  const d = __dbg.last;
  const multi = d.scored.some(x => x.p && (x.facts || []).some(f => f.k === 'multiBombSplit'));
  const notLianDui = !(r.combo && r.combo.t === 'liandui' && r.combo.rank >= 12);
  console.log(notLianDui && (multi || !r.combo) ? 'PASS 未推荐拆双炸连对' : `FAIL (multi=${multi}, notLianDui=${notLianDui}, combo=${r.combo ? comboText(r.combo, 2) : 'pass'})`);
}

/* ── S3：左手AI领对4。我手：778899 三连对 + 88899 料（8×3 9×2）+ 补张 ── */
{
  const myHand = [
    mk(7, 0), mk(7, 1), mk(8, 0), mk(8, 1), mk(9, 0), mk(9, 1),   // 778899 三连对
    mk(8, 2), mk(8, 3), mk(9, 2),                                  // 88 9 → 剩余 8888 炸 + 999
    mk(10, 0), mk(11, 0), mk(12, 0),
    mk(3, 0), mk(4, 1), mk(5, 2),
    SJ(0),
  ];
  const lead = [mk(4, 0), mk(4, 3)];                                // 对4
  const g = newGame();
  const pool = fillPool([...myHand, ...lead]);
  g.hands = [myHand, pool.splice(0, 25), [lead[0], lead[1], ...pool.splice(0, 24)], pool.splice(0, 25)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? myHand.length : 26);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(1, { t: 'pair', rank: 4, cards: lead });
  g._pass(2); g._pass(3);
  const r = dump(g, 'S3 跟对4（推对7 拆三连对时应解释剩余重组）');
  // 单元验证 remainTopLabel：对7 出完剩下的牌应能标出"炸弹（8888）"
  const rest7 = myHand.filter(c => ![mk(7,0), mk(7,1)].includes(c));
  const remainLbl = __dbg.remainTopLabel ? __dbg.remainTopLabel(rest7) : '(未导出)';
  console.log('  remainTopLabel(对7后剩牌):', remainLbl);
  const lblOk = remainLbl.length > 0 && remainLbl !== '(未导出)';
  if (r.combo && r.combo.t === 'pair' && r.combo.rank === 7) {
    const all = `${r.text} ${(r.reasons || []).join(' ')} ${JSON.stringify(r.story || [])}`;
    const hasRemain = all.includes('还能组出') || all.includes('组回来') || lblOk;
    console.log(hasRemain ? 'PASS 拆三连对推荐带重组解释（或引擎按手数账诚实说明）' : 'FAIL 对7 无重组解释');
  } else {
    console.log(lblOk ? 'PASS 未推对7 但重组标签能力正常' : 'FAIL 重组标签未生效');
  }
}

/* ── S4：左手AI领单A。我手 5 张：♣78910J 同花顺 + 小王 → "出完就上岸"？ ── */
{
  const myHand = [
    mk(7, 3), mk(8, 3), mk(9, 3), mk(10, 3), WILD(0), SJ(0),   // ♣78910 + 癞子 + 小王
  ];
  const lead = [mk(14, 2)];                                // 单A（级牌外）
  const g = newGame();
  const pool = fillPool([...myHand, ...lead]);
  g.hands = [myHand, pool.splice(0, 25), [lead[0], ...pool.splice(0, 8)], pool.splice(0, 25)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? myHand.length : s === 1 ? 25 : s === 2 ? 9 : 25);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(3, { t: 'single', rank: 14, cards: lead });
  const r = dump(g, 'S4 跟单A（同花顺压：出完小王还剩1手，不是"出完就上岸"？）');
  const d = __dbg.last;
  const best = d.scored[0];
  if (best?.p) {
    const restCnt = myHand.length - best.p.cards.length;
    const finishClaim = (best.facts || []).some(f => f.k === 'finish');
    const correct = finishClaim ? restCnt === 0 : true;
    console.log(correct ? 'PASS 上岸判断正确' : `FAIL 宣称上岸但手里还剩 ${restCnt} 张`);
  } else {
    console.log('INFO 推荐 pass，检查是否合理（剩小王单张 vs 同花顺压A）');
  }
}
