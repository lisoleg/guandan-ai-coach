/** probe-v22 —— v0.22 修复探针：出6不出8 / 几游 / 双上 / AI接管 */
import { mkCard, rankOf, suitOf, comboText } from '../guandan-core.js';
import { advise } from '../coach/brain.js';
import { brokeWhat, structuralHit } from '../coach/hand-view.js';
import { groupHand } from '../coach/hand-view.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';
import { GuandanGame } from '../guandan-game.js';

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); console.log('✅', name); pass++; }
  catch (e) { console.log('❌', name, '→', e.message); fail++; }
};
const assert = (c, m) => { if (!c) throw new Error(m || 'assert'); };
const handOf = (spec) => spec.map(([r, s]) => mkCard(r, s, 0));
const LV = 2;

/* ① 出6不出8：顺子23456 + 单6 + 散8，开局建议单6 */
t('① 顺子2-6+单6♦+散8：开局建议出6（不再被"对6"绑架）', () => {
  const hand = handOf([[15,0],[3,0],[4,0],[5,0],[6,0],[6,2],[8,2],[13,0],[13,1],[13,2],[13,3],[2,1],[14,2],[14,3],[15,4],[9,2],[10,2],[11,2]]);
  const mem = createMemory(LV, 0, hand);
  const log = createMatchLog(0, LV);
  const r = advise({ myHand: hand, mySeat: 0, last: null, lastPlayer: null, partnerSeat: 2,
    counts: [18,27,27,27], totalLeft: 108, log, mem, seen: [], level: LV, passes: [] });
  assert(r.combo && r.combo.t === 'single' && rankOf(r.combo.cards[0]) === 6,
    `应出单6，实际 ${r.combo ? comboText(r.combo, LV) : 'pass'}`);
});

/* ② groupHand 能看见 2-6 顺子（官方序找连号） */
t('② groupHand 看见 2-6 顺子：两张6不再被看成对6', () => {
  const hand = handOf([[15,0],[3,0],[4,0],[5,0],[6,0],[6,2]]);
  const gs = groupHand(hand, LV);
  const run = gs.find(g => g.kind === 'run');
  assert(run, '应有 run 组');
  const ranks = run.cards.map(rankOf).sort((a,b)=>a-b).join(',');
  assert(ranks === '3,4,5,6,15', 'run 应是 2,3,4,5,6，实际 ' + ranks);
  const out6 = brokeWhat(hand, [hand[5]], LV);   // 出散6♦
  assert(out6 === null, `出散6不应算拆，实际="${out6}"`);
});

/* ③ 散张同点替换：出顺子里的♠6 也不算拆（散着的♦6能补位） */
t('③ 出顺子里的♠6：散张♦6可补位 → brokeWhat/structuralHit 都不罚', () => {
  const hand = handOf([[15,0],[3,0],[4,0],[5,0],[6,0],[6,2],[8,2]]);
  const s6 = hand.find(c => rankOf(c) === 6 && suitOf(c) === 0);
  assert(brokeWhat(hand, [s6], LV) === null, 'brokeWhat 应为 null');
  const st = structuralHit(hand, [s6], LV);
  assert(st.penalty === 0, 'structuralHit 罚分应为 0，实际 ' + st.penalty);
});

/* ④ 没有散张补位时，拆结构仍要罚（防止豁免被滥用） */
t('④ 无散张补位：拆顺子/拆对仍罚（豁免不滥用）', () => {
  const hand = handOf([[15,0],[3,0],[4,0],[5,0],[6,0],[13,0],[13,1]]);
  const s3 = hand[1];
  assert(brokeWhat(hand, [s3], LV) !== null, '出顺子里的3且无补位应算拆');
});

/* ⑤ 双上立即结束：头游+二游同队 */
t('⑤ 双上：头游+二游同队 isOver=true，异队 false', () => {
  const g = new GuandanGame({ levelIdx: 0, onEvent: () => {} });
  g.finished = [0, 2];
  assert(g.isOver() === true, '同队 1、2 名应立即结束');
  g.finished = [0, 1];
  assert(g.isOver() === false, '异队不应结束');
});

/* ⑥ AI 接管：setAuto(true) 替打、setAuto(false) 停 */
(async () => {
await t('⑥ AI接管：setAuto(true) 自动替打，false 切回停手', async () => {
  const g = new GuandanGame({ levelIdx: 0, autoMs: 0, onEvent: () => {} });
  g.phase = '出牌'; g.turn = 0;
  g.setAuto(true);
  for (let i = 0; i < 20 && g.hands[0].length === 27; i++) await new Promise(r => setTimeout(r, 300));
  assert(g.hands[0].length < 27, '接管后应自动出牌');
  g.setAuto(false);
  await new Promise(r => setTimeout(r, 1500));   // 静置：飞行中的一手打完（符合预期）
  const n = g.hands[0].length;
  g.turn = 0;
  await new Promise(r => setTimeout(r, 2500));
  assert(g.hands[0].length === n, '切回手动后不应再自动出');
});
console.log(`\nv0.22 探针：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
})();
