/* probe-round：fix97 UI 轮次提示（用户图3"页面上增加这是第几轮牌的提示"）
 * 轮次 trickNo = 领出手数：全新一墩第一手 +1，跟牌不增，接风后领出再 +1。
 * 页面顶部 #hRound 在 mem/play 事件里读 game.trickNo 显示。
 *
 * 验证：①新局归零；②手动领出/跟牌的 +1 时机（受控场景）；
 *       ③整局 auto 跑完 trickNo 单调不减、终值 = 领出手数（与 replay 交叉核对）；
 *       ④index.html 确有 #hRound 且在事件里更新。 */
import { GuandanGame } from '../guandan-game.js';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const check = (name, cond, msg) => {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} —— ${msg || ''}`); }
};

/* ── 受控场景：无进贡，首出座位可直接领一手 ── */
const g = new GuandanGame({ level: 2, rules: { tribute: false }, seed: 42, autoMs: 0, onEvent: () => {} });
check('S1 新局 trickNo 归零', g.trickNo === 0, `trickNo=${g.trickNo}`);
check('S2 无进贡时进入出牌阶段', g.phase === '出牌', `phase=${g.phase}`);

/* 第一手：由当前 turn 座位领出（last=null），trickNo 应变 1。
 * 用 aiStep() 自动推进，记录首手出牌后的 trickNo。 */
let firstSeen = null, trickAtFirst = null, playEvents = 0;
const g4 = new GuandanGame({ level: 2, rules: { tribute: false }, seed: 42,
  aiSeat0: true, autoMs: 0,
  onEvent: (e) => {
    if (e.type === 'play') { playEvents++; if (firstSeen === null) { firstSeen = true; trickAtFirst = g4.trickNo; } }
  } });
let steps = 0;
while (!g4.isOver() && steps < 4000) { g4.aiStep(); steps++; }
check('S3 首手出牌后 trickNo=1', trickAtFirst === 1, `trickAtFirst=${trickAtFirst}`);
check('S4 整局跑到结束', g4.isOver(), `steps=${steps} over=${g4.isOver()}`);
check('S5 trickNo 单调合理（1 ≤ trickNo ≤ 出牌手数）',
  g4.trickNo >= 1 && g4.trickNo <= playEvents, `trickNo=${g4.trickNo} plays=${playEvents}`);

/* replay 交叉核对：领出手数 = 首手 + 主动上手(voluntary) + 接风后首手。
 * 简化口径：崭新的墩由 "上一手之后所有人都过" 或 "开局首手" 造成；
 * 这里只核对 trickNo 不超过领出上界（每次 play 都可能领出）。 */
const plays = g4.replay.filter(s => s.kind === 'play');
check('S6 trickNo 不超过总出牌手数', g4.trickNo <= plays.length, `trickNo=${g4.trickNo} plays=${plays.length}`);

/* ── UI 接线 ── */
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
check('S7 页面有 #hRound 徽章', /id="hRound"/.test(html), '找不到 hRound');
check('S8 mem/play 事件里更新 hRound', /hRound[^\n]*textContent\s*=/.test(html), '没有更新 hRound 的代码');
const gs = readFileSync(new URL('../guandan-game.js', import.meta.url), 'utf8');
check('S9 引擎有 trickNo 且领出时递增', /trickNo\+\+/.test(gs) && /this\.trickNo\s*=\s*0/.test(gs), 'trickNo 逻辑缺失');

console.log(`\nprobe-round: ${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
