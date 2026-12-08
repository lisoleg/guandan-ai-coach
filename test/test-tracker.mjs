/**
 * test-tracker.mjs —— 记牌训练专项测试
 * 1) 纯函数自检（tracker.js __self_test）
 * 2) 真实对局中的不变量：王/级牌 outside + 在手 + 已出 = 总数；断张只增不减；
 *    断张与威胁不重叠；各家持炸估算之和 ≈ 威胁总数
 */
import { GuandanGame } from '../guandan-game.js';
import { rankOf, suitOf, isJoker, isWildCard } from '../guandan-core.js';
import { cardTracker, trackerLines, trackerAnswer, __self_test } from '../coach/tracker.js';

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ ' + msg); } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/* 1) 纯函数自检 */
console.log('— 纯函数自检 —');
try { ok(__self_test() === true, 'tracker.__self_test 全部断言通过'); }
catch (e) { ok(false, 'self_test 异常: ' + e.message); }

/* 2) 真实对局不变量 */
console.log('— 真实对局不变量（5 场自动对局抽样校验） —');
let checked = 0, bad = 0;
const sample = (game, tag) => {
  const t = game.tracker();
  const seen = game.seen;
  const cnt = (pred) => { let n = 0; for (let c = 0; c < 196; c++) if (seen[c] && pred(c)) n += seen[c]; return n; };
  const mine = (pred) => game.hands[0].filter(pred).length;
  // 王：outside + 已出 + 在手 = 4
  const jokSeen = cnt(isJoker), jokMine = mine(isJoker);
  if (t.jokers.total + jokSeen + jokMine !== 4) { bad++; console.log(`  ✗ [${tag}] 王 out=${t.jokers.total} 已出=${jokSeen} 在手=${jokMine} ≠ 4`); }
  // 级牌（含逢人配、不含王——王 rankOf 也是 15，必须显式排除）：outside + 已出 + 在手 = 8
  const lvSeen = cnt(c => !isJoker(c) && !isWildCard(c, game.level) && rankOf(c) === game.level)
    + cnt(c => isWildCard(c, game.level));
  const lvMine = mine(c => !isJoker(c) && rankOf(c) === game.level);
  if (t.levelLeft + lvSeen + lvMine !== 8) { bad++; console.log(`  ✗ [${tag}] 级牌 out=${t.levelLeft} 已出=${lvSeen} 在手=${lvMine} ≠ 8`); }
  // 断张与威胁不重叠
  if (t.dead.some(r => t.threats.some(x => x.rank === r))) { bad++; console.log(`  ✗ [${tag}] 断张与威胁重叠`); }
  // 估算和 ≈ 威胁总数
  const sum = t.seatEst.reduce((n, e) => n + e.est, 0);
  if (Math.abs(sum - t.bombTotal) > 0.15) { bad++; console.log(`  ✗ [${tag}] 估算和 ${sum} ≠ 威胁 ${t.bombTotal}`); }
  checked++;
};

for (let g = 0; g < 5; g++) {
  let prevDead = [];
  let game = null;
  game = new GuandanGame({ levelIdx: g % 13, auto: true, autoMs: 0, onEvent: (e) => {
    if (e.type === 'mem' && game) {
      const t = game.tracker();
      if (!t) return;
      // 断张只增不减
      const gone = prevDead.filter(r => !t.dead.includes(r));
      if (gone.length) { bad++; console.log(`  ✗ [g${g}] 断张回退：${gone} 不再断`); }
      prevDead = [...t.dead];
      if (checked % 7 === 0) sample(game, `g${g}#${checked}`);
      checked++;
    }
  } });
  for (let i = 0; i < 3000 && game.phase !== '本局结束'; i++) await sleep(2);
  sample(game, `g${g} 终局`);
}
ok(bad === 0 && checked > 50, `5 场对局 ${checked} 次抽样校验全部一致（发现问题 ${bad} 处）`);

/* 3) UI 行文本 */
console.log('— 面板文本 —');
const t0 = cardTracker({ seen: new Array(196).fill(0), myHand: [], level: 15, counts: [27, 27, 27, 27] });
const lines = trackerLines(t0, 15);
ok(lines.length === 7 && lines.every(l => typeof l === 'string' && l.length >= 4), 'trackerLines 输出 7 行（含同花顺威胁行）');
ok(lines[0].includes('大王') && lines[1].includes('同花顺威胁') && lines[4].includes('断张') && lines[6].includes('持炸估算'), '行内容覆盖 王/同花顺/断张/持炸估算');
ok(typeof trackerAnswer(t0, 15) === 'string' && trackerAnswer(t0, 15).includes('王剩'), 'trackerAnswer 可用于复盘对答案');

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
