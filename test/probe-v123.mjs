/* probe-v123：轮次从第 0 轮起算（fix123，用户"轮次计算有问题，应该从第0轮开始，现在多算了一轮"）
 *
 * 旧实现两套口径：play 事件 `hRound = trickNo || 1`，mem 事件 `hRound = trickNo + 1`；
 * 而每次出牌后 _teachHook 必发 mem 紧跟 play，显示被顶成 trickNo+1——整局多算一轮
 * （开局第 1 轮、首墩领出后变第 2 轮）。
 * 新口径：trickNo 是 0 起的轮索引（新局 -1 → 首墩领出 0 → 第二墩 1 …），UI 统一
 * 走 syncRound() 直接显示 max(0, trickNo)，不再有任何 +1 偏移。
 *
 * 锁住：①新局未开墩；②受控单墩：领出=0、墩内跟牌/过牌不变、下一墩领出才=1；
 *       ③整局 auto 终值 = 领出墩数 - 1；④页面初始值为 0、统一走 syncRound、无偏移。 */
import { GuandanGame } from '../guandan-game.js';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const check = (name, cond, msg) => {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} —— ${msg || ''}`); }
};

/* ── ① 新局未开墩 ── */
const g = new GuandanGame({ level: 2, rules: { tribute: false }, seed: 11, autoMs: 0, onEvent: () => {} });
check('V1 新局尚未开墩：trickNo=-1（UI 显示第 0 轮，不显示第 1 轮）', g.trickNo === -1, `trickNo=${g.trickNo}`);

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
check('V2 首墩领出后 trickNo=0（第 0 轮，不是 1）', g.trickNo === 0, `trickNo=${g.trickNo}`);
/* 墩内其余三家依次过牌：轮次不能动；第三家过后 renew 清墩，轮次仍不能动 */
const others = [1, 2, 3].map(i => (s0 + i) % 4);
let midOk = true, midLog = [];
for (const s of others) {
  g._pass(s, {});
  midLog.push(g.trickNo);
  if (g.trickNo !== 0) midOk = false;
}
check('V3 墩内跟牌/过牌不增轮次（含 renew 清墩）', midOk && midLog.every(n => n === 0), `序列=${midLog.join(',')}`);
check('V3b 全员过后 last 已清空（下一手是领出）', g.last === null, `last=${JSON.stringify(g.last)}`);
lead();
check('V4 第二墩领出后 trickNo=1（每墩领出 +1）', g.trickNo === 1, `trickNo=${g.trickNo}`);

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
check('V6 终局 trickNo = 领出墩数 - 1（0 起无偏移）', g2.trickNo === leads - 1, `trickNo=${g2.trickNo} leads=${leads}`);
check('V7 终局 trickNo ≥ 0（整局至少打了一墩）', g2.trickNo >= 0, `trickNo=${g2.trickNo}`);

/* ── ④ UI 防复发 ── */
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
check('V8 页面 #hRound 初始值为 0', /id="hRound">0</.test(html), '初始值不是 0');
check('V9 页面存在统一同步函数 syncRound()', /function syncRound\(\)\s*\{[\s\S]{0,400}?Math\.max\(0,\s*n\)/.test(html), 'syncRound 缺失或未夹下限');
const roundRefs = (html.match(/\$\('hRound'\)/g) || []).length;
const writes = (html.match(/\.textContent\s*=\s*Math\.max\(0,\s*n\)/g) || []).length;
check('V10 hRound 只在 syncRound 内写入（单一写入口）', roundRefs === 1 && writes === 1, `引用点=${roundRefs} 写入点=${writes}`);
check('V11 页面不再有 +1 偏移（无 trickNo 回退 1 或额外加 1）',
  !/trickNo\s*\|\|\s*1/.test(html) && !/trickNo[^\n]{0,25}\+\s*1/.test(html), '仍存在 trickNo 偏移写法');
check('V12 deal/play/mem 三处事件都调 syncRound（新局立即回到第 0 轮）',
  /case 'deal':[\s\S]{0,400}?syncRound\(\)/.test(html)
  && /case 'mem':[^\n]*syncRound\(\)/.test(html)
  && /syncRound\(\)\s*;\s*\/\/ fix123：第几轮牌/.test(html), '事件接线缺失');
const gs = readFileSync(new URL('../guandan-game.js', import.meta.url), 'utf8');
check('V13 引擎新局 trickNo=-1 且仅在 last 为空（领出）时 ++',
  /this\.trickNo\s*=\s*-1/.test(gs) && /if \(!this\.last\) \{ this\.trickNo\+\+;/.test(gs), '引擎轮次逻辑不符');

console.log(`\nprobe-v123: ${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
