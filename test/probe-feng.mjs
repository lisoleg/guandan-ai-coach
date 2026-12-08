/**
 * test/probe-feng.mjs —— v0.15 接风改动后的对局健康探针
 * 跑 N 局全自动对局，抓三类异常：
 *   A) 抛未捕获异常（进程级）
 *   B) 一局打完，seat 0 一次牌都没出过（疑似接风改动把人类位饿死）
 *   C) 一局打不完（卡死）
 * 用法：node test/probe-feng.mjs [局数]
 */
import { GuandanGame } from '../guandan-game.js';

const N = Number(process.argv[2]) || 120;
const wait = (ms) => new Promise(r => setTimeout(r, ms));

let noPlay = 0, stuck = 0, ok = 0, fengCount = 0;
const details = [];

for (let n = 0; n < N; n++) {
  try {
    let feng = 0;
    const g = new GuandanGame({
      levelIdx: n % 4, skills: { 1: 'normal', 2: 'normal', 3: 'normal' }, auto: true, autoMs: 0,
      onEvent: (e) => { if (e && e.type === 'renew' && e.by != null && e.seat === (e.by + 2) % 4) feng++; },
    });
    let turns0 = 0;
    let i = 0;
    for (; i < 3000 && g.phase !== '本局结束'; i++) await wait(2);
    if (g.phase !== '本局结束') { stuck++; details.push(`#${n} 卡死 phase=${g.phase} turn=${g.turn} replay=${g.replay.length}`); continue; }
    for (const s of g.replay) if (s.kind === 'play' && s.seat === 0) turns0++;
    for (const l of g.log) if (l.includes('没人要')) feng++;
    fengCount += feng;
    if (turns0 === 0) { noPlay++; details.push(`#${n} seat0 全程 0 出牌 lastRank=${JSON.stringify(g.lastRank)} replay=${g.replay.length}`); }
    else ok++;
  } catch (e) {
    stuck++; details.push(`#${n} 异常: ${e.message}\n${e.stack?.split('\n').slice(0, 4).join('\n')}`);
  }
}
console.log(`共 ${N} 局：正常 ${ok} ｜ seat0 零出牌 ${noPlay} ｜ 卡死/异常 ${stuck} ｜ 接风次数合计 ${fengCount}`);
for (const d of details.slice(0, 6)) console.log('  ' + d);
process.exit(noPlay || stuck ? 1 : 0);
