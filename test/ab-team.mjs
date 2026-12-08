/**
 * test/ab-team.mjs —— 队伍级配对测量（v0.14）
 * ============================================================================
 * ab-v13.mjs 只换一个座位（新 AI 在 2 号位），信号被队友稀释。
 * 这里做"整队对整队"：0/2 号位用新版，1/3 号位用改动前快照，同一批牌运。
 * 用法：node test/ab-team.mjs [局数]
 */
import { GuandanGame } from '../guandan-game.js';
import { createAI } from '../guandan-ai.js';
import { createAI as oldAI } from './ai-baseline.js';

const N = +(process.argv[2] || 200);
const SEED0 = 81001 + (+(process.env.SEED_OFF || 0));

let done = 0, teamWin = 0, first = 0, rankSum = 0, doubleDown = 0;
const t0 = Date.now();
for (let g = 0; g < N; g++) {
  const game = new GuandanGame({
    levelIdx: g % 13, auto: false, aiSeat0: true, seed: SEED0 + g,
    aiFactory: (seat, lv) => (seat % 2 === 0 ? createAI(seat, lv, 'master') : oldAI(seat, lv, 'master')),
  });
  let guard = 0;
  while (!game.isOver() && guard++ < 40000) {
    if (game.phase !== '出牌') break;
    if (!game.aiStep()) break;
  }
  if (!game.isOver()) continue;
  done++;
  const mySeat = 0;
  if (game.finished[0] === mySeat || game.finished[0] === 2) first++;
  const idx = game.finished.indexOf(mySeat);
  rankSum += idx >= 0 ? idx + 1 : 4;
  if (game.finished[0] % 2 === 0) teamWin++;
  if (game.finished[0] % 2 === 0 && game.finished[1] % 2 === 0) doubleDown++;
}
console.log(JSON.stringify({
  tag: process.env.TAG || 'team',
  done,
  teamWin: +(teamWin / Math.max(1, done)).toFixed(4),
  firstTeam: +(first / Math.max(1, done)).toFixed(4),
  doubleDown: +(doubleDown / Math.max(1, done)).toFixed(4),
  avgRankSeat0: +(rankSum / Math.max(1, done)).toFixed(4),
  sec: Math.round((Date.now() - t0) / 1000),
}));
