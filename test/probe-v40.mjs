/* fix40 探针：三场景（2026-11-23 用户截图）
 *
 * S1 跟单K：教练推出A（拆对A），但外面还有 4 张级牌能压——出A拿不到牌权
 *    还拆结构；且 altLine"我没有选A"与"出A"自相矛盾。
 * S2 跟对：推出对Q（Q 在 10JQKA 顺子里），标题必须有"要拆顺子"提示。
 * S3 对家出 4 张炸·8："这手不能出"正确，但②助攻文案写成"先压住对手"——
 *    应说"对家在主攻，不必压他"。
 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText } from '../guandan-core.js';
import { __dbg } from '../coach/brain.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const SJ = (d = 0) => [72, 180][d];           // 小王真 id
const BJ = (d = 0) => [87, 195][d];           // 大王真 id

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
  console.log('story:', JSON.stringify((r.story || []).slice(0, 4)).slice(0, 400));
  const d = __dbg.last;
  if (d?.scored) {
    for (const s of d.scored.slice(0, 8)) {
      const t = s.p ? comboText(s.p, g.level) : '(pass)';
      console.log(`  ${t} s=${s.s} gain=${s.gain} keep=${s.keep} brk=${s.brk ?? '-'} split=${s.split ? (s.split.soft ? 'soft:' : 'hard:') + s.split.kind : '-'} facts=[${(s.facts || []).map(f => f.k).join(',')}]`);
    }
    for (const s of d.scored.slice(0, 4)) {
      if (s.why?.length) console.log(`  why[${s.p ? comboText(s.p, g.level) : 'pass'}]: ${s.why.join(' | ').slice(0, 220)}`);
    }
  }
  return r;
}

/* ── S1：右手AI领单K。我手：8888 炸、33 44 55、9 10 J Q、对A、双王 ──
 * 外面：级牌(2) 剩 4 张——出单A 拆对A 且被级牌压，拿不到牌权 */
{
  const myHand = [
    mk(8, 0), mk(8, 1), mk(8, 2), mk(8, 3),            // 8888 炸
    mk(3, 0), mk(3, 1), mk(4, 0), mk(4, 1), mk(5, 0), mk(5, 1),   // 33 44 55
    mk(9, 0), mk(10, 0), mk(11, 0), mk(12, 0),         // 9 10 J Q
    mk(14, 0), mk(14, 3),                              // 对A（拆它去跟单A）
    mk(6, 2),
  ];
  const lead = [mk(13, 1)];                            // 单K
  const g = newGame();
  const pool = fillPool([...myHand, ...lead]);
  g.hands = [myHand, [lead[0], ...pool.splice(0, 10)], pool.splice(0, 2), pool.splice(0, 26)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? myHand.length : s === 1 ? 11 : s === 2 ? 2 : 26);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(1, { t: 'single', rank: 13, cards: lead });
  g._pass(2); g._pass(3);
  const r = dump(g, 'S1 跟单K（不该推拆对A的单A——外面级牌能压拿不到牌权）');
  const d = __dbg.last;
  const aCand = d.scored.find(x => x.p && x.p.t === 'single' && x.p.rank === 14);
  console.log('  单A 候选 facts:', aCand ? aCand.facts.map(f => f.k).join(',') : '无');
  const hasPBR = aCand && (aCand.facts || []).some(f => f.k === 'pairBreakRisky');
  const notA = !(r.combo && r.combo.t === 'single' && r.combo.rank === 14);
  console.log(hasPBR && notA ? 'PASS 未推荐拆对A的单A 且拆对白烧事实生效' : 'FAIL');
}

/* ── S2：上家领对10。我手：混花顺子 10JQKA（Q 在里面）+ 散Q → 对Q 拆顺子 ── */
{
  const myHand = [
    mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 1), mk(14, 0),   // ♥10JQ K♣ A♥ 混花顺子
    mk(12, 2),                                                // ♣Q 散 → 对Q 拆顺子
    mk(3, 1), mk(3, 2), mk(4, 1), mk(4, 2), mk(5, 1), mk(5, 2),
    mk(6, 1), mk(7, 1), mk(8, 1), mk(9, 1),
    SJ(0), BJ(0), mk(15, 0), mk(15, 1), mk(9, 3),
  ];
  const lead = [mk(10, 2), mk(10, 3)];               // 对10
  const g = newGame();
  const pool = fillPool([...myHand, ...lead]);
  g.hands = [myHand, [lead[0], lead[1], ...pool.splice(0, 24)], pool.splice(0, 26), pool.splice(0, 26)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? myHand.length : 26);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(1, { t: 'pair', rank: 10, cards: lead });
  g._pass(2); g._pass(3);
  const r = dump(g, 'S2 跟对10（推对Q 时标题必须带"要拆"提示）');
  if (r.combo && r.combo.t === 'pair' && r.combo.rank === 12) {
    const hasWarn = (r.headline || '').includes('要拆');
    console.log(hasWarn ? 'PASS 对Q 标题带拆结构提示' : 'FAIL 对Q 标题无拆结构提示');
  } else {
    console.log('INFO 未推荐对Q（推荐了 ' + (r.combo ? comboText(r.combo, 2) : '不要') + '），检查是否合理');
    console.log((r.combo && (r.headline || '').includes('要拆')) ? 'PASS 推荐牌标题带拆结构提示' : 'CHECK 推荐牌标题无拆提示（若无拆结构则正常）');
  }
}

/* ── S3：对家出 4 张炸·8。我手 7×5(五张炸)、双王、同花顺——不压正确，
 *       ②助攻文案应说"对家在主攻，不必压"，而非"先压住对手" ── */
{
  const myHand = [
    mk(3, 1), mk(3, 2), mk(3, 3), mk(3, 0),                 // 3333 低炸
    mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0), mk(14, 0),  // ♥10-A 同花顺
    mk(4, 1), mk(4, 2), mk(5, 1), mk(5, 2), mk(6, 1), mk(6, 2),
    mk(7, 1), mk(7, 2), mk(9, 1), mk(9, 2),
    SJ(0),
  ];
  const bomb8 = [mk(8, 0), mk(8, 1), mk(8, 2), mk(8, 3)];
  const g = newGame();
  const pool = fillPool([...myHand, ...bomb8]);
  g.hands = [myHand, pool.splice(0, 25), [bomb8[0], bomb8[1], bomb8[2], bomb8[3], mk(3, 0), mk(4, 0)], pool.splice(0, 25)];
  if (g.mem?.countOf) g.mem.countOf = (s) => (s === 0 ? myHand.length : s === 1 ? 25 : s === 2 ? 4 : 25);
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g._apply(2, { t: 'bomb', rank: 8, cards: bomb8 });
  g._pass(3);
  const r = dump(g, 'S3 对家出炸8（不压正确，②文案应说"不必压对家"）');
  const story = JSON.stringify(r.story || []);
  const bad = `${r.headline} ${r.text} ${(r.reasons || []).join(' ')} ${story}`.includes('压住对手');
  const good = story.includes('对家在主攻') || story.includes('不必压') || story.includes('喂给他');
  console.log(!bad && good ? 'PASS 助攻 pass 文案方向正确' : `FAIL (bad=${bad}, good=${good})`);
}
