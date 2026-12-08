/* probe-v70（2026-12-06，用户"这是两个炸弹和一个准炸弹啊"）
 * 锁定：准炸坯子（三张+配）在配被同花顺占住时，文案必须单列，不能只报真炸数。 */
import { readFileSync } from 'node:fs';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const LV = 15;                     // 打2 → 级牌 rank 15，♥2 是逢人配
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

const ctxOf = (H) => ({
  mySeat: 0, partnerSeat: 2, log: { partnerPlays: () => [] },
  mem: { countOf: () => H.length, level: LV }, endgame: null, passes: [],
  level: LV, seen: [], counts: [H.length, 27, 27, 27], totalLeft: 100,
  myHand: H, last: null, lastPlayer: -1,
});

/* 同花顺 ♠3♠4♠5♠6 + ♥2(配) / 4张炸 8888 / QQQ 三张 —— 正是用户那手：
 * 2 个真炸 + 1 门准炸坯子（配只有一张，跟同花顺二选一） */
const H_BOTH = [
  mk(3, 0), mk(4, 0), mk(5, 0), mk(6, 0), mk(15, 1),
  mk(8, 0), mk(8, 1), mk(8, 2), mk(8, 3),
  mk(12, 0), mk(12, 1), mk(12, 2),
  mk(10, 2), mk(11, 3), mk(17, 5),
];
/* 同一副牌去掉配：没有配就不该谈"三张+配"坯子 */
const H_NOWILD = H_BOTH.filter(c => !C.isWildCard(c, LV));

console.log('S1 有配 + 同花顺 + 8888 + QQQ：2 真炸 + 1 门坯子');
const r1 = B.advise(ctxOf(H_BOTH));
const t1 = (r1.story || []).join('');

check('S1a 报出 2 个真炸（同花顺 + 8888）', () => {
  if (!/2 个真炸（4张炸\/同花顺都算）/.test(t1) && !/还有 2 个炸弹（4张炸\/同花顺都算）/.test(t1))
    throw new Error(`炸弹数没报 2：${t1.slice(0, 120)}`);
});
check('S1b 准炸坯子单列并点出 Q', () => {
  const m = /另有 1 门准炸坯子（([^）]*)）/.exec(t1);
  if (!m) throw new Error('没有单列准炸坯子——用户就是数出 3 门才质疑的');
  if (!/Q/.test(m[1])) throw new Error(`坯子没点出 Q：${m[1]}`);
});
check('S1c 说清"配只一张、跟同花顺二选一"', () => {
  if (!/配只一张[，、]?跟同花顺二选一/.test(t1)) throw new Error('没交代配是共享的，会让人以为能同时成两手');
});
check('S1d 提示总长 ≤ 620', () => {
  if (t1.length > 620) throw new Error(`超长 ${t1.length}`);
});

console.log('S2 无配：不得凭空报坯子');
const r2 = B.advise(ctxOf(H_NOWILD));
const t2 = (r2.story || []).join('');
check('S2 无配时不出现"准炸坯子"', () => {
  if (/准炸坯子/.test(t2)) throw new Error('手里没配却报"三张+配"，属于编账');
});

console.log('S3 源码闸门');
check('S3a brain.js 有 wildsAll 闸门', () => {
  const s = src('../coach/brain.js');
  if (!/wildsAll = myHand\.filter\(c => isWildCard\(c, lv\)\)\.length/.test(s))
    throw new Error('缺 wildsAll 判定');
  if (!/bombsDraft = wildsAll > 0 \? draftRanks\.length : 0/.test(s))
    throw new Error('bombsDraft 没按 wildsAll 收口');
});
check('S3b brain.js 把 quasiDraft 传给 explain', () => {
  const s = src('../coach/brain.js');
  if (!/quasiDraft: bombsDraft, quasiDraftRanks: bombsDraftRanks/.test(s))
    throw new Error('trace 没带 quasiDraft');
});
check('S3c explain.js 两条炸弹盘点都走 draftText', () => {
  const s = src('../coach/explain.js');
  const n = (s.match(/draftText\(tr\)/g) || []).length;
  if (n < 2) throw new Error(`只有 ${n} 处用了 draftText（nextLine 与备选账都要）`);
});
check('S3d 坯子不并进 bombsLeft（手数账不能虚高）', () => {
  const s = src('../coach/brain.js');
  if (!/return n \+ quasiN;/.test(s)) throw new Error('bombsLeft 混入了 draft');
});

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
