/* probe-v123：页面轮次从第 1 轮起算（fix123/124，用户"现在多算了一轮"→"还是应该从第一轮开始"）
 *
 * 旧实现两套口径：play 事件 `hRound = trickNo || 1`，mem 事件 `hRound = trickNo + 1`；
 * 而每次出牌后 _teachHook 必发 mem 紧跟 play，显示被顶成 trickNo+1——整局多算一轮
 * （开局第 1 轮、首墩领出后变第 2 轮）。
 * 现口径：引擎 trickNo = 领出次数（新局 0 → 首墩领出 1 → 之后每墩领出 +1），页面
 * 统一走 syncRound() 显示 max(1, trickNo)：从第 1 轮起算、开局未开墩也显示第 1 轮，
 * 不再有任何 +1 偏移。
 *
 * 锁住：①新局未开墩；②受控单墩：领出=1、墩内跟牌/过牌不变、下一墩领出才=2；
 *       ③整局 auto 终值 = 领出墩数；④页面初始值为 1、统一走 syncRound、无偏移。 */
import { GuandanGame } from '../guandan-game.js';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const check = (name, cond, msg) => {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} —— ${msg || ''}`); }
};

/* ── ① 新局未开墩 ── */
const g = new GuandanGame({ level: 2, rules: { tribute: false }, seed: 11, autoMs: 0, onEvent: () => {} });
check('V1 新局尚未开墩：trickNo=0（页面显示第 1 轮）', g.trickNo === 0, `trickNo=${g.trickNo}`);

/* ── ② 受控单墩：完全手动驱动，屏蔽 AI 自动推进 ── */
g._aiDrive = () => {};
g.auto = false;
const s0 = g.turn;
const lead = () => {
  const c = g.hands[s0][0];
  const combo = g._findCombo([c], null);
  if (!combo) throw new Error('领出单张构造失败');
  g._apply(s0, combo, {});
};
lead();
check('V2 首墩领出后 trickNo=1（第 1 轮，不是 2）', g.trickNo === 1, `trickNo=${g.trickNo}`);
/* 墩内其余三家依次过牌：轮次不能动；第三家过后 renew 清墩，轮次仍不能动 */
const others = [1, 2, 3].map(i => (s0 + i) % 4);
let midOk = true, midLog = [];
for (const s of others) {
  g._pass(s, {});
  midLog.push(g.trickNo);
  if (g.trickNo !== 1) midOk = false;
}
check('V3 墩内跟牌/过牌不增轮次（含 renew 清墩）', midOk && midLog.every(n => n === 1), `序列=${midLog.join(',')}`);
check('V3b 全员过后 last 已清空（下一手是领出）', g.last === null, `last=${JSON.stringify(g.last)}`);
lead();
check('V4 第二墩领出后 trickNo=2（每墩领出 +1）', g.trickNo === 2, `trickNo=${g.trickNo}`);

/* ── ③ 整局 auto 交叉核对 ── */
const g2 = new GuandanGame({ level: 2, rules: { tribute: false }, seed: 42, aiSeat0: true, autoMs: 0, onEvent: () => {} });
let steps = 0;
while (!g2.isOver() && steps < 4000) { g2.aiStep(); steps++; }
let leads = 0, fresh = true;
for (const s of g2.replay) {
  if (s.kind === 'play') { if (fresh) { leads++; fresh = false; } }
  else if (s.kind === 'renew') fresh = true;
}
check('V5 整局跑完', g2.isOver(), `steps=${steps}`);
check('V6 终局 trickNo = 领出墩数（第 1 轮起算无偏移）', g2.trickNo === leads, `trickNo=${g2.trickNo} leads=${leads}`);
check('V7 终局 trickNo ≥ 1（整局至少打了一墩）', g2.trickNo >= 1, `trickNo=${g2.trickNo}`);

/* ── ④ UI 防复发 ── */
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
check('V8 页面 #hRound 初始值为 1（从第一轮开始）', /id="hRound">1</.test(html), '初始值不是 1');
check('V9 页面存在统一同步函数 syncRound() 且从第 1 轮起算',
  /function syncRound\(\)\s*\{[\s\S]{0,400}?Math\.max\(1,\s*n\)/.test(html), 'syncRound 缺失或未从 1 起算');
const roundRefs = (html.match(/\$\('hRound'\)/g) || []).length;
const writes = (html.match(/\.textContent\s*=\s*Math\.max\(1,\s*n\)/g) || []).length;
check('V10 hRound 只在 syncRound 内写入（单一写入口）', roundRefs === 1 && writes === 1, `引用点=${roundRefs} 写入点=${writes}`);
check('V11 页面不再有 +1 偏移（无 trickNo 回退 1 或额外加 1）',
  !/trickNo\s*\|\|\s*1/.test(html) && !/trickNo[^\n]{0,25}\+\s*1/.test(html), '仍存在 trickNo 偏移写法');
check('V12 deal/play/mem 三处事件都调 syncRound（新局立即回到第 1 轮）',
  /case 'deal':[\s\S]{0,400}?syncRound\(\)/.test(html)
  && /case 'mem':[^\n]*syncRound\(\)/.test(html)
  && /syncRound\(\)\s*;\s*\/\/ fix124：第几轮牌/.test(html), '事件接线缺失');
const gs = readFileSync(new URL('../guandan-game.js', import.meta.url), 'utf8');
check('V13 引擎新局 trickNo=0 且仅在 last 为空（领出）时 ++',
  /this\.trickNo\s*=\s*0/.test(gs) && /if \(!this\.last\) \{ this\.trickNo\+\+;/.test(gs), '引擎轮次逻辑不符');

console.log(`\nprobe-v123: ${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
