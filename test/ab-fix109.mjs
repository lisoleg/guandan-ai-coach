/**
 * ab-fix109.mjs —— 逐座位干净 A/B：被测座位 = 修复后版本，其余三座 = 修复前版本。
 * 同一 seed 下各跑 N 局，直接对比头游率 / 平均名次 / 队伍胜率。
 * 用法：node test/ab-fix109.mjs [每座局数]
 */
import { GuandanGame } from '../guandan-game.js';
import { createAI as newAI } from '../guandan-ai.js';
import { createAI as oldAI } from './ai-pre109.js';

function run(skillSeat, factory, games) {
  let first = 0, teamWin = 0, done = 0, rankSum = 0;
  for (let g = 0; g < games; g++) {
    const game = new GuandanGame({
      levelIdx: g % 13, auto: false, aiSeat0: true, seed: 99001 + g,
      aiFactory: (seat, lv, skill) => (seat === skillSeat
        ? factory(seat, lv, 'master') : oldAI(seat, lv, 'master')),
    });
    let guard = 0;
    while (!game.isOver() && guard++ < 40000) {
      if (game.phase !== '出牌') break;
      if (!game.aiStep()) break;
    }
    if (!game.isOver()) continue;
    done++;
    if (game.finished[0] === skillSeat) first++;
    const ri = game.finished.indexOf(skillSeat);
    rankSum += ri >= 0 ? ri + 1 : 4;
    if (game.finished[0] % 2 === skillSeat % 2) teamWin++;
  }
  return {
    first: first / Math.max(1, done), teamWin: teamWin / Math.max(1, done),
    avgRank: rankSum / Math.max(1, done), done,
  };
}

const n = +(process.argv[2] || 200);
const SEATS = { 1: '右手AI', 2: '对家AI', 3: '左手AI' };
for (const [seat, name] of Object.entries(SEATS)) {
  const A = run(+seat, newAI, n);
  const B = run(+seat, oldAI, n);
  console.log(`\n${name}（座位${seat}，各 ${n} 局）`);
  console.log(`  头游率：修复前 ${(B.first * 100).toFixed(1)}% ｜ 修复后 ${(A.first * 100).toFixed(1)}%  (${((A.first - B.first) * 100).toFixed(1)}pp)`);
  console.log(`  平均名次：修复前 ${B.avgRank.toFixed(3)} ｜ 修复后 ${A.avgRank.toFixed(3)}  (${(A.avgRank - B.avgRank).toFixed(3)})`);
  console.log(`  队伍胜率：修复前 ${(B.teamWin * 100).toFixed(1)}% ｜ 修复后 ${(A.teamWin * 100).toFixed(1)}%  (${((A.teamWin - B.teamWin) * 100).toFixed(1)}pp)`);
}
