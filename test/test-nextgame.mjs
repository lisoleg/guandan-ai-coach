/**
 * test-nextgame.mjs —— v0.4 回归测试
 * 覆盖：partnerFaster 逐手估算 / 整局自动模拟 / 连局级牌推进 / 搭档角色判定
 */
import { GuandanGame } from '../guandan-game.js';
import { partnerFaster, shouldYield, ROLE } from '../js/yield.js';
import { mkCard, levelRank, levelIndexOf } from '../guandan-core.js';

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, e.message); } };

console.log('partnerFaster（让牌 ⑦ 比我快判定）');
const L = 2;
// 一手很散的牌：8 张需要 5 手 → 搭档剩 3 张明显更快
const scattered = [mkCard(3,0,0), mkCard(3,1,0), mkCard(5,0,0), mkCard(7,0,0), mkCard(9,0,0), mkCard(11,0,0), mkCard(13,0,0), mkCard(15,0,0)];
t('散牌 8 张 vs 搭档 3 张 → 比我快', () => {
  if (!partnerFaster({ partnerLeft: 3, myHand: scattered, level: L, myRest: 8, myHandCount: 5 })) throw new Error('expected true');
});
t('搭档剩 9 张 → 不算快', () => {
  if (partnerFaster({ partnerLeft: 9, myHand: scattered, level: L, myRest: 8, myHandCount: 5 })) throw new Error('expected false');
});
t('我没传手牌时退回手数×平均张数（兼容旧 ctx）', () => {
  // 旧语义：myHandCount=4 → 4×2.2=8.8 张，搭档 ≤5.8 才让
  if (partnerFaster({ partnerLeft: 4, myRest: null, myHandCount: 4 }) !== true) throw new Error('expected true');
  if (partnerFaster({ partnerLeft: 8, myRest: null, myHandCount: 4 }) !== false) throw new Error('expected false');
});
t('shouldYield ⑦ 仍然生效（unknown 角色、不拆牌）', () => {
  const v = shouldYield({ table: { owner: 2 }, partnerSeat: 2, partnerLeft: 3, partnerRole: ROLE.UNKNOWN,
    oppMin: 9, myRest: 8, myPlay: { breaks: null }, myHandCount: 5, myHand: scattered, level: L });
  if (!v.shouldYield) throw new Error('expected yield, got: ' + v.why);
});

console.log('整局自动模拟 + 连局');
async function runAutoGame(label) {
  return await new Promise((resolve, reject) => {
    const g = new GuandanGame({ level: 2, skill: 'normal', auto: true, autoMs: 0, onEvent: () => {} });
    const t0 = Date.now();
    const poll = () => {
      if (g.phase === '本局结束') return resolve(g);
      if (Date.now() - t0 > 30000) return reject(new Error(`${label} 30 秒未结束`));
      setTimeout(poll, 30);
    };
    poll();
  });
}
try {
  const g1 = await runAutoGame('第1局');
  // 双下（头游+二游同队）时牌局当场结束，只会有 2 个人出完
  t('第1局自动打完（3 人出完 或 双下结束）', () => {
    const n = g1.finished.length;
    const dd = n === 2 && g1.finished[0] % 2 === g1.finished[1] % 2;
    if (n !== 3 && !dd) throw new Error('finished=' + n);
  });
  t('lastRank 已记录', () => { if (!g1.lastRank || g1.lastRank.length < 2) throw new Error('lastRank=' + JSON.stringify(g1.lastRank)); });
  t('rankProgress 已更新', () => { const w = g1.lastRank[0] % 2; if (g1.rankProgress[w] < 1) throw new Error('rankProgress=' + g1.rankProgress); });
  t('_partnerRole 返回合法角色', () => { const r = g1._partnerRole(); if (!['lead','support','unknown'].includes(r)) throw new Error('role=' + r); });

  const winTeam = g1.lastRank[0] % 2;
  const expectIdx = Math.min(12, levelIndexOf(2) + g1.rankProgress[winTeam]);
  g1.nextGame();
  t('nextGame: 进入第 2 局', () => { if (g1.roundNo !== 2) throw new Error('roundNo=' + g1.roundNo); });
  t('nextGame: 级牌 = 起始级 + 赢方进度（序列制）', () => { if (g1.level !== levelRank(expectIdx)) throw new Error(`level=${g1.level}, expect=${levelRank(expectIdx)}`); });
  t('nextGame: 新一局 27 张起手', () => { if (g1.hands[0].length !== 27) throw new Error('hands0=' + g1.hands[0].length); });

  const g2 = await runAutoGame('第2局');
  t('第2局也能自动打完', () => {
    const n = g2.finished.length;
    const dd = n === 2 && g2.finished[0] % 2 === g2.finished[1] % 2;
    if (n !== 3 && !dd) throw new Error('finished=' + n);
  });
} catch (e) {
  fail++; console.log('  ✗ 整局自动模拟', e.message);
}

console.log(`${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
