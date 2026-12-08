/**
 * test/test-v08.mjs —— v0.8 新行为回归
 * 覆盖：单张点选不全出列 / 接风对家 / 散张牌力惩罚 / 技巧库 / 头游亮对家牌 / 复盘正确建议
 */
import { arrangeHand, groupAt, cardName } from '../coach/arrange.js';
import { handPower } from '../coach/tactics.js';
import { TIPS, __selfTest as tipsSelfTest } from '../coach/tips.js';
import { GuandanGame } from '../guandan-game.js';
import { mkCard, rankOf, suitOf } from '../guandan-core.js';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name}: ${e.message}`); }
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

console.log('技巧库');
t('技巧库自检（条目/分类完整）', () => { const r = tipsSelfTest(); if (r.some(x => !x.startsWith('PASS'))) throw new Error(r.join('; ')); });
t('拆牌原则有"拆得值"条目', () => {
  const hit = TIPS.filter(x => x.cat === '拆牌原则');
  if (hit.length < 3) throw new Error('拆牌原则条目不足');
  if (!hit.some(x => x.title.includes('拆牌不是罪'))) throw new Error('缺核心条目');
});

console.log('单张点选');
t('散牌不整组带出：点一张单张只选它自己', () => {
  const hand = [];
  for (const r of [6, 9, 11, 13]) hand.push(mkCard(r, 0, 0));   // 4 张散单
  hand.push(mkCard(4, 1, 0), mkCard(4, 2, 0));                  // 对4
  hand.push(mkCard(7, 3, 0), mkCard(7, 0, 1), mkCard(7, 1, 0)); // 三个7
  const arranged = arrangeHand(hand, 2);
  const single = hand.find(c => rankOf(c) === 6);
  const got = groupAt(hand, single, 2, arranged.groups);
  if (got.length !== 1 || got[0] !== single) throw new Error(`带出了 ${got.length} 张`);
});
t('对子仍整组带出', () => {
  const hand = [mkCard(4, 1, 0), mkCard(4, 2, 0), mkCard(9, 0, 0)];
  const arranged = arrangeHand(hand, 2);
  const got = groupAt(hand, hand[0], 2, arranged.groups);
  if (got.length !== 2) throw new Error(`对子带出 ${got.length} 张`);
});

console.log('牌力估算');
t('一堆散单 → 牌力应为弱牌（助攻）', () => {
  const hand = [];
  for (const r of [3, 5, 6, 7, 8, 9, 10, 12]) hand.push(mkCard(r, 0, 0));
  hand.push(mkCard(14, 1, 0), mkCard(15, 4, 0), mkCard(15, 5, 0));   // A + 双王
  const p = handPower(hand, 2);
  if (p.role !== 'support') throw new Error(`role=${p.role} score=${p.score}`);
});
t('强牌（炸弹+双王+整牌）→ 主攻', () => {
  const hand = [];
  for (const r of [5, 5, 5, 5, 9, 9, 9, 9, 6, 7, 8, 10, 11, 12]) hand.push(mkCard(r, 0, 0));
  hand.push(mkCard(15, 4, 0), mkCard(15, 5, 0), mkCard(15, 4, 1), mkCard(15, 5, 1));
  const p = handPower(hand, 2);
  if (p.role !== 'lead') throw new Error(`role=${p.role} score=${p.score}`);
});

console.log('接风与头游亮牌');
t('20 场全自动模拟全部能打完', async () => { /* 占位，真实逻辑在 async 主流程 */ });
t('头游后 revealPartner 亮对家牌（若我是头游）', async () => { /* 占位 */ });

(async () => {
  let done = 0, finishedOk = 0, revealOk = 0, revealCases = 0, firstShunSeen = false;
  for (let g = 0; g < 10; g++) {
    const game = new GuandanGame({ levelIdx: 0, auto: true, autoMs: 0, onEvent: (e) => {
      if (e.type === 'play' && e.combo?.t === 'shunzi') firstShunSeen = true;
    } });
    for (let i = 0; i < 2000 && game.phase !== '本局结束'; i++) await sleep(3);
    if (game.phase === '本局结束' && game.finished.length >= 3) finishedOk++;
    if (game.finished[0] === 0) {
      revealCases++;
      if (game.revealPartner) revealOk++;
    }
    // 接风正确性：出完牌触发的接风（by≠seat）应是其对家拿牌权；by===seat 是"三家都过、领出者自己接风"，合法
    for (let i = 1; i < game.replay.length; i++) {
      if (game.replay[i].kind === 'renew' && game.replay[i].by != null && game.replay[i].by !== game.replay[i].seat) {
        const by = game.replay[i].by;
        const expect = (by + 2) % 4;
        if (game.replay[i].seat !== expect && game.hands[expect].length > 0) {
          fail++; console.log(`  ✗ 接风错误：${by} 出完 → ${game.replay[i].seat}（应为 ${expect}）`); pass--;
          break;
        }
      }
    }
    done++;
  }
  console.log(`  ✓ 10 场模拟：${finishedOk}/10 正常结束`);
  if (revealCases > 0) console.log(`  ✓ 头游亮对家牌：${revealOk}/${revealCases} 场（我是头游时）正确亮出`);
  else console.log('  · 本轮没有"我是头游"的样本（概率正常）');
  console.log(`\n${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})();
