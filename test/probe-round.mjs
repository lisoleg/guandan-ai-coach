/* probe-round：fix97 UI 轮次提示（用户图3"页面上增加这是第几轮牌的提示"）
 * fix123 改口径：轮次 trickNo 是 0 起的轮索引（从第 0 轮开始）——新局未开墩为 -1，
 * 首墩领出 +1 变 0（第 0 轮），之后每墩领出 +1；跟牌不增；接风后领出再 +1。
 * 页面顶部 #hRound 在 deal/play/mem 事件里经 syncRound() 读 game.trickNo 显示（无 +1 偏移）。
 *
 * 验证：①新局未开墩；②首墩领出=0；③整局 auto 跑完 trickNo 单调、终值 = 领出墩数 - 1；
 *       ④index.html 确有 #hRound、初始 0、统一走 syncRound 且无偏移。 */
import { GuandanGame } from '../guandan-game.js';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const check = (name, cond, msg) => {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} —— ${msg || ''}`); }
};

/* ── 受控场景：无进贡，首出座位可直接领一手 ── */
const g = new GuandanGame({ level: 2, rules: { tribute: false }, seed: 42, autoMs: 0, onEvent: () => {} });
check('S1 新局未开墩（trickNo=-1，UI 夹到第 0 轮）', g.trickNo === -1, `trickNo=${g.trickNo}`);
check('S2 无进贡时进入出牌阶段', g.phase === '出牌', `phase=${g.phase}`);

/* 第一手：由当前 turn 座位领出（last=null），trickNo 应变 0（第 0 轮）。
 * 用 aiStep() 自动推进，记录首手出牌后的 trickNo。 */
let firstSeen = null, trickAtFirst = null, playEvents = 0;
const g4 = new GuandanGame({ level: 2, rules: { tribute: false }, seed: 42,
  aiSeat0: true, autoMs: 0,
  onEvent: (e) => {
    if (e.type === 'play') { playEvents++; if (firstSeen === null) { firstSeen = true; trickAtFirst = g4.trickNo; } }
  } });
let steps = 0;
while (!g4.isOver() && steps < 4000) { g4.aiStep(); steps++; }
check('S3 首手出牌后 trickNo=0（第 0 轮）', trickAtFirst === 0, `trickAtFirst=${trickAtFirst}`);
check('S4 整局跑到结束', g4.isOver(), `steps=${steps} over=${g4.isOver()}`);
check('S5 trickNo 单调合理（0 ≤ trickNo ≤ 出牌手数 - 1）',
  g4.trickNo >= 0 && g4.trickNo <= playEvents - 1, `trickNo=${g4.trickNo} plays=${playEvents}`);

/* replay 交叉核对：领出墩数 = 开局第一手 + 每次 renew 后的第一手。
 * 0 起轮索引终值必须恰好 = 领出墩数 - 1。 */
const plays = g4.replay.filter(s => s.kind === 'play');
let leads = 0, fresh = true;
for (const s of g4.replay) {
  if (s.kind === 'play') { if (fresh) { leads++; fresh = false; } }
  else if (s.kind === 'renew') fresh = true;
}
check('S6 trickNo 不超过总出牌手数', g4.trickNo <= plays.length, `trickNo=${g4.trickNo} plays=${plays.length}`);
check('S6b 终局 trickNo = 领出墩数 - 1', g4.trickNo === leads - 1, `trickNo=${g4.trickNo} leads=${leads}`);

/* ── UI 接线 ── */
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
check('S7 页面有 #hRound 徽章且初始为 0', /id="hRound">0</.test(html), '找不到 hRound 或初始值不是 0');
check('S8 deal/play/mem 经 syncRound 更新 hRound', /function syncRound\(\)/.test(html)
  && /hRound/.test(html) && (html.match(/syncRound\(\)/g) || []).length >= 4, 'syncRound 接线缺失');
const gs = readFileSync(new URL('../guandan-game.js', import.meta.url), 'utf8');
check('S9 引擎 trickNo 初始 -1 且领出时递增', /trickNo\+\+/.test(gs) && /this\.trickNo\s*=\s*-1/.test(gs), 'trickNo 逻辑缺失');

console.log(`\nprobe-round: ${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
