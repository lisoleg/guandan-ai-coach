/**
 * tune-power109.mjs —— 火力成本早期权重的逐座位 A/B 标定。
 * 用法：node test/tune-power109.mjs [powerEarly] [每座局数]
 */
import { GuandanGame } from '../guandan-game.js';
import { createAI as curAI } from '../guandan-ai.js';
import { createAI as baseAI } from './ai-pre109.js';

const k = +(process.argv[2] ?? 3);
const n = +(process.argv[3] ?? 150);

function run(skillSeat, factory, games) {
  let first = 0, teamWin = 0, done = 0, rankSum = 0;
  for (let g = 0; g < games; g++) {
    const game = new GuandanGame({
      levelIdx: g % 13, auto: false, aiSeat0: true, seed: 99001 + g,
      aiFactory: (seat, lv, skill) => (seat === skillSeat
        ? factory(seat, lv, 'master') : baseAI(seat, lv, 'master')),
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
  return { first: first / Math.max(1, done), teamWin: teamWin / Math.max(1, done),
    avgRank: rankSum / Math.max(1, done), done };
}
const SEATS = { 1: '右手AI', 2: '对家AI', 3: '左手AI' };
console.log(`火力成本早期权重 k=${k}（默认 4），各 ${n} 局`);
for (const [seat, name] of Object.entries(SEATS)) {
  const A = run(+seat, (s, lv, sk) => curAI(s, lv, sk, { powerEarly: k }), n);
  const B = run(+seat, (s, lv, sk) => curAI(s, lv, sk, { powerEarly: 4 }), n);
  console.log(`  ${name}: 头游 ${(B.first * 100).toFixed(1)}%→${(A.first * 100).toFixed(1)}% `
    + `(${(100 * (A.first - B.first)).toFixed(1)}pp) ｜ 名次 ${B.avgRank.toFixed(3)}→${A.avgRank.toFixed(3)} `
    + `｜ 队伍 ${(B.teamWin * 100).toFixed(1)}%→${(A.teamWin * 100).toFixed(1)}%`);
}
