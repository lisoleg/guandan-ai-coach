/**
 * test/ab-v13.mjs —— 配对测量：同一批牌运下，本轮改动是否更强
 * 座位 2 用被测版本，座位 0/1/3 用改动前快照（ai-baseline.js），数头游率/名次/队伍胜率。
 * 用法：node test/ab-v13.mjs [局数]   用 V13=0 环境变量跑对照组
 */
import { GuandanGame } from '../guandan-game.js';
import { createAI } from '../guandan-ai.js';
import { createAI as oldAI } from './ai-baseline.js';

const N = +(process.argv[2] || 200);
const SEED0 = 70001 + (+(process.env.SEED_OFF || 0));

let first = 0, teamWin = 0, done = 0, rankSum = 0;
const t0 = Date.now();
for (let g = 0; g < N; g++) {
  const game = new GuandanGame({
    levelIdx: g % 13, auto: false, aiSeat0: true, seed: SEED0 + g,
    aiFactory: (seat, lv) => (seat === 2 ? createAI(2, lv, 'master') : oldAI(seat, lv, 'master')),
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
const ms = Date.now() - t0;
console.log(JSON.stringify({
  tag: process.env.TAG || 'current',
  done, first: +(first / Math.max(1, done)).toFixed(4),
  teamWin: +(teamWin / Math.max(1, done)).toFixed(4),
  avgRank: +(rankSum / Math.max(1, done)).toFixed(4),
  sec: Math.round(ms / 1000),
}));
