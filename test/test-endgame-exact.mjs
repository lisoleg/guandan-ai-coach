/**
 * test/test-endgame-exact.mjs —— v0.19 两家残局·精确穷举（任务 #46/#56）
 * 覆盖：推牌口径 / 必胜·必败判定 / 过牌活路 / teach() 端到端 / AI decide 接入
 */
import assert from 'node:assert';
import { mkCard, comboText } from '../guandan-core.js';
import { deduceOppHand, solveEndgameExact } from '../guandan-teach.js';
import { GuandanGame, PHASE } from '../guandan-game.js';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name}: ${e.message}`); }
};
const mk = (r, s, d = 0) => mkCard(r, s, d);
const LV = 15;   // 打2
const FULL = [];
for (let d = 0; d < 2; d++) for (let s = 0; s <= 5; s++) for (let r = 3; r <= 15; r++) FULL.push(mk(r, s, d));

/* ── 1. 推牌口径 ── */
t('推牌：全牌堆 − 我手 − 已出 = 对手手牌（张数吻合才可用）', () => {
  const mine = [mk(4, 0), mk(5, 1)];
  const oppTrue = [mk(6, 2), mk(7, 3)];
  const seen = new Array(196).fill(0);
  for (const c of FULL) if (!mine.includes(c) && !oppTrue.includes(c)) seen[c] = 1;
  const got = deduceOppHand(mine, seen, 2);
  assert(got && got.length === 2 && got.every(c => oppTrue.includes(c)), '应精确推出 [6♣,7♦]');
  assert(deduceOppHand(mine, seen, 3) === null, '张数不吻合 → null（信息不足拒用）');
});

/* ── 2. 必胜/必败判定 ── */
t('必败：我[单4,单5] 对[单6,单7] —— 他6压4领7/压5即头游', () => {
  const r = solveEndgameExact({ A: [mk(4,0), mk(5,1)], O: [mk(6,2), mk(7,3)], last: null }, LV, { budget: 500 });
  assert(r.canWin === false, `应判必败，实际 ${r.canWin}`);
});
t('必胜：我[对A,单K] 对[对K,单3] —— 先领对A（他压不住）再K收官', () => {
  const r = solveEndgameExact({ A: [mk(14,0), mk(14,1), mk(13,2)], O: [mk(13,0), mk(13,3), mk(3,1)], last: null }, LV, { budget: 800 });
  assert(r.canWin === true && r.bestMove && r.bestMove.t === 'pair' && r.bestMove.rank === 14, `应领对A，实际 ${r.bestMove ? comboText(r.bestMove, LV) : 'null'}`);
});
t('必胜：炸弹跨型压单A —— 5张炸压住再收官', () => {
  const r = solveEndgameExact({ A: [mk(15,1), mk(3,0), mk(3,1), mk(3,2), mk(3,3), mk(5,2)], O: [mk(14,0), mk(13,1)], last: { t: 'single', rank: 14, cards: [mk(14,2)] } }, LV, { budget: 800 });
  assert(r.canWin === true && r.bestMove && r.bestMove.t === 'bomb', `应出炸，实际 ${r.bestMove ? comboText(r.bestMove, LV) : 'null'}`);
});
t('过牌活路：我[单5,单K] 对[单4,单3]、桌上单A —— 过牌后他领什么我都收', () => {
  const r = solveEndgameExact({ A: [mk(5,1), mk(13,2)], O: [mk(4,3), mk(3,1)], last: { t: 'single', rank: 14, cards: [mk(14,2)] } }, LV, { budget: 500 });
  assert(r.canWin === true && r.bestPass === true && r.bestMove === null, '应判"过牌必胜"');
});
t('2 的封锁：对手多一张2卡我 → 同局面判必败', () => {
  const r = solveEndgameExact({ A: [mk(5,1), mk(13,2)], O: [mk(4,3), mk(3,1), mk(15,0)], last: { t: 'single', rank: 14, cards: [mk(14,2)] } }, LV, { budget: 500 });
  assert(r.canWin === false, '多张2应卡死');
});

/* ── 3. teach() 端到端 ── */
t('teach()：两家残局给出精确穷举结论（含节点数）', () => {
  const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });
  g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
  const myHand = [mk(14,0), mk(14,1), mk(13,2)];          // 对A + K
  const oppHand = [mk(13,0), mk(13,3), mk(3,1)];          // 对K + 3
  g.hands = [myHand, oppHand, [], []];
  g.finished = [2, 3];
  const seen = new Array(196).fill(0);
  for (const c of FULL) if (![...myHand, ...oppHand].includes(c)) seen[c] = 1;
  g.seen = seen;
  g.phase = PHASE.PLAY; g.turn = 0; g.last = null; g.lastPlayer = null;
  const r = g.teach();
  assert(r.text.includes('残局精确穷举'), `应出现精确穷举文案，实际：${r.text.slice(0, 60)}`);
  assert(r.combo && r.combo.t === 'pair' && r.combo.rank === 14, '应推荐领对A');
});

/* ── 4. AI decide 接入（顶层不能 await，用 async 包装） ── */
async function main() {
  const { createAI } = await import('../guandan-ai.js');
  /** 造一个 seen 累计用的 history：除我手/对手手/桌牌外全部"已出" */
  const histFor = (hand, oppTrue, onTable = []) => {
    const skip = [...hand, ...oppTrue, ...onTable];
    const hist = [];
    for (const c of FULL) if (!skip.includes(c)) hist.push({ seat: 1, cards: [c], combo: { t: 'single', rank: 15 } });
    return hist;
  };
  t('AI decide（master）：必胜残局直接照精确路线走', () => {
    const ai = createAI(3, LV, 'master');
    const hand = [mk(14,0), mk(14,1), mk(13,2)];
    const oppTrue = [mk(13,0), mk(13,3), mk(3,1)];
    const play = ai.decide({
      hand, last: null, lastPlayer: null, counts: [3, 0, 0, 3], totalLeft: 6,
      history: histFor(hand, oppTrue), passes: [],
    });
    assert(play && play.t === 'pair' && play.rank === 14, `应领对A，实际 ${play ? comboText(play, LV) : 'null'}`);
  });
  t('AI decide（master）：守门改道——启发式领小炸必败，穷举纠正为领大炸', () => {
    const ai = createAI(3, LV, 'master');
    const hand = [mk(3,0), mk(3,1), mk(3,2), mk(3,3), mk(9,0), mk(9,1), mk(9,2), mk(9,3)];
    const oppTrue = [mk(8,0), mk(8,1), mk(8,2), mk(8,3)];
    const play = ai.decide({
      hand, last: null, lastPlayer: null, counts: [4, 0, 0, 8], totalLeft: 12,
      history: histFor(hand, oppTrue), passes: [],
    });
    assert(play && play.t === 'bomb' && play.rank === 9, `应改走4张炸·9（领3炸必败），实际 ${play ? comboText(play, LV) : 'null'}`);
    assert((play.why?.[0] || '').includes('残局精确穷举'), '理由应标注精确穷举改道');
  });
  t('AI decide（master）：跟不动但过牌必胜 → 返回 null（过）', () => {
    const ai = createAI(3, LV, 'master');
    const hand = [mk(5,1), mk(13,2)];
    const oppTrue = [mk(4,3), mk(3,1)];
    const play = ai.decide({
      hand, last: { t: 'single', rank: 14, cards: [mk(14,2)] }, lastPlayer: 1,
      counts: [2, 0, 0, 2], totalLeft: 4, history: histFor(hand, oppTrue, [mk(14,2)]), passes: [],
    });
    assert(play === null, `应返回 null（过牌），实际 ${play ? comboText(play, LV) : 'null'}`);
  });
  t('AI decide（normal）：非高手档不接精确穷举（保持原有行为）', () => {
    const ai = createAI(3, LV, 'normal');
    const hand = [mk(14,0), mk(14,1), mk(13,2)];
    const oppTrue = [mk(13,0), mk(13,3), mk(3,1)];
    const play = ai.decide({
      hand, last: null, lastPlayer: null, counts: [3, 0, 0, 3], totalLeft: 6,
      history: histFor(hand, oppTrue), passes: [],
    });
    assert(play && !(play.why?.[0] || '').includes('残局精确穷举'), 'normal 档不走精确穷举');
  });
  console.log(`\n残局精确穷举：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
}
main();
