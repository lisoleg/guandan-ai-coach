/**
 * diag-fix103-ab.mjs —— fix103 的干净 A/B：座位2 = 被测版本，座位0/1/3 = 修复前版本
 * 同一个 seed 下分别跑"修复前当座位2"和"修复后当座位2"，直接对比谁更强。
 * 用法：node test/diag-fix103-ab.mjs [局数]
 */
import { GuandanGame } from '../guandan-game.js';
import { createAI as newAI } from '../guandan-ai.js';
import { createAI as oldAI } from './ai-pre103.js';

function headToHead(factory, games) {
  let first = 0, teamWin = 0, done = 0, rankSum = 0;
  for (let g = 0; g < games; g++) {
    const game = new GuandanGame({
      levelIdx: g % 13, auto: false, aiSeat0: true, seed: 90001 + g,
      aiFactory: (seat, lv, skill) => (seat === 2 ? factory(2, lv, 'master') : oldAI(seat, lv, 'master')),
    });
    let guard = 0;
    while (!game.isOver() && guard++ < 40000) {
      if (game.phase !== '出牌') break;
      if (!game.aiStep()) break;
    }
    if (!game.isOver()) continue;
    done++;
    if (game.finished[0] === 2) first++;
    const ri = game.finished.indexOf(2);
    rankSum += ri >= 0 ? ri + 1 : 4;
    if (game.finished[0] % 2 === 0) teamWin++;
  }
  return {
    first: first / Math.max(1, done), teamWin: teamWin / Math.max(1, done),
    avgRank: rankSum / Math.max(1, done), done,
  };
}

const n = +(process.argv[2] || 200);
const A = headToHead(newAI, n);   // 修复后
const B = headToHead(oldAI, n);   // 修复前
console.log(`A/B 头对头（各 ${n} 局，座位0/1/3 固定为修复前版本）`);
console.log(`  头游率：修复前 ${(B.first * 100).toFixed(1)}% ｜ 修复后 ${(A.first * 100).toFixed(1)}%  (${((A.first - B.first) * 100).toFixed(1)}pp)`);
console.log(`  平均名次：修复前 ${B.avgRank.toFixed(3)} ｜ 修复后 ${A.avgRank.toFixed(3)}  (${(A.avgRank - B.avgRank).toFixed(3)})`);
console.log(`  队伍胜率：修复前 ${(B.teamWin * 100).toFixed(1)}% ｜ 修复后 ${(A.teamWin * 100).toFixed(1)}%  (${((A.teamWin - B.teamWin) * 100).toFixed(1)}pp)`);
