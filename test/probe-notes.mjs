/**
 * test/probe-notes.mjs —— 复现 "stepNotes 为空"（test-ai 逐手点评偶发失败）
 * 一直跑自动对局，直到 seat0 的 play 步数为 0 或 异常，打印诊断信息。
 */
import { GuandanGame } from '../guandan-game.js';

const wait = (ms) => new Promise(r => setTimeout(r, ms));

for (let n = 0; n < 200; n++) {
  let err = null;
  const g = new GuandanGame({ levelIdx: 2, skills: { 1: 'normal', 2: 'normal', 3: 'normal' }, auto: true, autoMs: 0, onEvent: () => {} });
  try {
    for (let i = 0; i < 2000 && g.phase !== '本局结束'; i++) await wait(4);
  } catch (e) { err = e; }
  if (err) {
    console.log(`#${n} 异常: ${err.message}`);
    console.log(err.stack?.split('\n').slice(0, 6).join('\n'));
    break;
  }
  const plays0 = g.replay.filter(s => s.kind === 'play' && s.seat === 0).length;
  if (g.phase !== '本局结束') {
    console.log(`#${n} 卡死: phase=${g.phase} turn=${g.turn} finished=${g.finished} last=${JSON.stringify(g.last?.t)} lastPlayer=${g.lastPlayer} passCount=${g.passCount}`);
    console.log('日志尾部:', g.log.slice(-8).join(' | '));
    break;
  }
  if (plays0 === 0) {
    console.log(`#${n} seat0 全程零出牌! lastRank=${JSON.stringify(g.lastRank)} finished=${g.finished}`);
    console.log('日志尾部:', g.log.slice(-10).join(' | '));
    const firstLead = g.replay.find(s => s.kind === 'play');
    console.log('第一手:', firstLead?.seat, firstLead?.combo?.t);
    break;
  }
  if (n % 20 === 19) console.log(`#${n + 1} 局正常 (seat0 出牌 ${plays0})`);
}
console.log('probe done');
