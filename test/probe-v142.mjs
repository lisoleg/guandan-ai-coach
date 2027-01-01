/* probe-v142.mjs — fix142（2027-01-01 截图反馈）
 * 用户："不理解为什么不出最小的单张8，也没解释"
 * 场景：打2、开局 27 张、自由领出。手牌 3×2 4×2 5×4 6×3 8 9×3 10×2 J×3 Q×2 K A×2 2×2(其中♥2=逢人配)
 *   最佳组牌：同花顺 J♥Q♥K♥A♥+配、炸 5555、连对 99TTJJ、三带二 666+44、对33、散 8 / 9 / Q / A / 级牌2
 * 根因：
 *   ① `deadQuasiLoose` 无条件 +72（fix111 遗留）：三个9里两张在连对、一张散着、
 *      逢人配锁在同花顺里 → 单9 被硬加 72 分（153）压过更小的真散张 8（84）和
 *      现成整组对3（130），"散牌越小越先走"倒挂。
 *   ② 该 72 分在 coach/explain.js 里没有任何文案（无 deadQuasiLoose case），
 *      玩家只看到"9 是手上最散的孤张"，看不到为什么不是 8。
 * 修复：
 *   ① 72 分只在手上还压着 ≥2 张比它更小的真散张时才给（probe-v111 图6：3/4 两张小散
 *      + 死准炸10）；只有一张更小散张（8）时按大小顺序来，只留账本与解释。
 *   ② explain 补 deadQuasiLoose / quasiLater 文案；首选不是单张时新增 looseAsk 一行
 *      "为什么不先走最小的散单8？……三个9凑不成准炸……"（带手数/外面张数）。
 *   ③ 顺带：forecast 的 after 态补记刚打出去的牌（旧版把打出的牌当"还在外面"，
 *      7 张 K 打掉一对 K 后会误判对 Q 仍被对 K 压，少算控制牌）。
 *
 * 用法：node test/probe-v142.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkCard, comboText, rankOf, suitOf } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { __test as exTest } from '../coach/explain.js';
import { forecastPlay, raceState } from '../coach/forecast.js';
import { createMemory } from '../guandan-partner.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const mk = (r, s, d = 0) => mkCard(r, s, d);
const LV = 15;   // 打2
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };

/* 截图手牌（27 张） */
const HAND = [
  mk(11, 1, 0), mk(12, 1, 0), mk(13, 1, 0), mk(14, 1, 0), mk(15, 1, 0),          // J♥ Q♥ K♥ A♥ 2♥(配)
  mk(5, 1, 0), mk(5, 2, 0), mk(5, 2, 1), mk(5, 3, 0),                              // 5×4
  mk(9, 3, 0), mk(9, 2, 0), mk(10, 2, 0), mk(10, 0, 0), mk(11, 3, 0), mk(11, 3, 1), // 9×2 10×2 J♣×2
  mk(6, 0, 0), mk(6, 2, 0), mk(6, 3, 0), mk(4, 0, 0), mk(4, 1, 0),                  // 6×3 4×2
  mk(3, 1, 0), mk(3, 3, 0), mk(15, 3, 0), mk(14, 2, 0), mk(12, 1, 1),              // 3×2 2♣ A♦ Q♥
  mk(8, 0, 0), mk(9, 3, 1),                                                         // 8♠ + 第三张9
];
const run = (hand) => advise({
  myHand: hand, mySeat: 0, partnerSeat: 2, level: LV,
  counts: [hand.length, 27, 27, 27], totalLeft: hand.length + 81,
  last: null, lastPlayer: -1, seen: new Array(196).fill(0), passes: [],
  log: noLog, mem: createMemory(LV, 0, hand), endgame: null,
});

console.log('probe-v142');

/* ── Z1 单9 不再被 +72 抬到第一；单9 分低于 单8；对3 成为首选 ── */
check('ITEM-Z1 截图手：首选 对3；单9 分数 < 单8（无 +72 倒挂）且带 deadQuasiLoose 账本', () => {
  const r = run(HAND);
  assert(r.combo, '应有推荐');
  assert.equal(r.combo.t, 'pair', `首选应为对子，实际 ${r.combo.t}`);
  assert.equal(rankOf(r.combo.cards[0]), 3, `首选应为对3，实际 ${comboText(r.combo, LV)}`);
  const sc = __dbg.last.scored || [];
  const s8 = sc.find(x => x.p.t === 'single' && rankOf(x.p.cards[0]) === 8);
  const s9 = sc.find(x => x.p.t === 'single' && rankOf(x.p.cards[0]) === 9);
  assert(s8 && s9, '单8 / 单9 都应进精算池');
  assert(s9.s < s8.s, `单9(${s9.s}) 不应高于 单8(${s8.s})`);
  assert((s9.facts || []).some(f => f.k === 'deadQuasiLoose'), '单9 仍应带 deadQuasiLoose 事实');
  const has72 = sc.some(x => x.p.t === 'single' && rankOf(x.p.cards[0]) === 9
    && (x.parts || []).some(p => p.k === 'misc' && p.d === 72));
  assert(!has72, '本手单9 不应再拿 +72');
});

/* ── Z2 讲解必须回答"为什么不先走最小的散单8"，带手数/外面张数/三个9的账 ── */
check('ITEM-Z2 讲解含「为什么不先走最小的散单8」+ 45 张能压 + 三个9凑不成准炸，长度 ≤620', () => {
  const r = run(HAND);
  const story = (r.story || []).join('');
  assert(story.includes('为什么不先走最小的散单8'), `没回答单8：${story.slice(0, 160)}`);
  assert(/单8 出完也是 9 手/.test(story), '缺单8 的手数账');
  assert(/外面还有 45 张比它大/.test(story), '缺单8 被压张数（应为 45）');
  assert(story.includes('三个9凑不成准炸'), '缺三个9 的账');
  assert(story.includes('现成整组') && story.includes('含全场最小的牌'), '缺为什么先走对3 的理由');
  assert(story.length <= 620, `提示超长 ${story.length} 字`);
});

/* ── Z3 对照：手上有两张更小真散张时，+72 仍然保留（probe-v111 图6 领单10） ── */
check('ITEM-Z3 对照图6：有 3/4 两张更小真散张 → 仍领单10（+72 保留）', () => {
  const img6 = [mk(4, 0), mk(5, 0), mk(7, 0), mk(8, 0), mk(15, 1), mk(9, 1), mk(9, 3), mk(10, 0), mk(10, 3), mk(10, 1),
    mk(11, 1), mk(11, 3), mk(12, 0), mk(12, 1), mk(12, 3), mk(14, 1), mk(14, 2), mk(5, 1), mk(5, 2), mk(5, 3),
    mk(7, 1), mk(7, 3), mk(15, 2), mk(13, 0), mk(4, 3), mk(3, 1), mk(15, 4)];
  const r = advise({
    myHand: img6, mySeat: 0, partnerSeat: 2, level: LV, counts: [27, 27, 27, 27], totalLeft: 108,
    last: null, lastPlayer: -1, seen: new Array(196).fill(0), passes: [],
    log: noLog, mem: createMemory(LV, 0, img6), endgame: null,
  });
  assert(r.combo && r.combo.t === 'single' && rankOf(r.combo.cards[0]) === 10,
    `图6 应仍领单10，实际 ${r.combo ? comboText(r.combo, LV) : 'PASS'}`);
  const sc = __dbg.last.scored || [];
  const s10 = sc.find(x => x.p.t === 'single' && rankOf(x.p.cards[0]) === 10);
  assert(s10 && (s10.parts || []).some(p => p.k === 'misc' && p.d === 72), '图6 单10 应仍带 +72');
});

/* ── Z4 explain 补齐 deadQuasiLoose / quasiLater 文案；源码锁 ── */
check('ITEM-Z4 deadQuasiLoose / quasiLater 有文案（带数字）；源码锁 72 分条件 + looseAsk', () => {
  const t1 = exTest.sent({ k: 'deadQuasiLoose', rank: 10 }, {});
  assert(t1 && t1.includes('凑不成准炸') && t1.includes('10'), `deadQuasiLoose 文案缺失/无数字：${t1}`);
  const t2 = exTest.sent({ k: 'quasiLater', rank: 9, mine: 8 }, {});
  assert(t2 && t2.includes('9') && t2.includes('8'), `quasiLater 文案缺失：${t2}`);
  const ex = readFileSync(join(ROOT, 'coach/explain.js'), 'utf8');
  assert(/case 'deadQuasiLoose'/.test(ex) && /case 'quasiLater'/.test(ex), 'explain 缺 case');
  assert(/为什么不先走最小的散单\$\{rn\(la\.rank\)\}/.test(ex), 'explain 缺 looseAsk 渲染');
  const br = readFileSync(join(ROOT, 'coach/brain.js'), 'utf8');
  assert(/smallerLoose >= 2/.test(br), 'brain 缺 +72 的「≥2 张更小真散张」门控');
  assert(/looseAsk: \(\(\) => \{/.test(br), 'brain 缺 looseAsk 数据');
});

/* ── Z5 forecast after 态：刚打出去的牌算已出——7 张 K 打一对 K 后，对 Q 是对的封顶控制 ── */
check('ITEM-Z5 forecast after 态把打出的牌计入已出：ctrlAfter=2、gapAfter=0（旧版 1/1）', () => {
  const LV2 = 6;   // 打6，K 不是级牌
  const H = [mk(13, 0), mk(13, 1), mk(13, 2), mk(13, 3), mk(13, 0, 1), mk(13, 1, 1), mk(13, 2, 1),
    mk(12, 0), mk(12, 1), mk(3, 0)];
  const seen = new Array(196).fill(0);
  for (const rr of [14, 15, 6]) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
    const c = mk(rr, s, d);
    if (!H.includes(c)) seen[c] = 1;
  }
  for (const j of [mk(15, 4), mk(15, 4, 1), mk(15, 5), mk(15, 5, 1)]) seen[j] = 1;
  const st = raceState(H, LV2, { seen, oppMin: 10 });
  const f = forecastPlay(H, { t: 'pair', cards: [mk(13, 0), mk(13, 1)] }, LV2, { seen, oppMin: 10, before: st });
  assert.equal(f.ctrlAfter, 2, `ctrlAfter=${f.ctrlAfter}（旧版把打出去的 2 张 K 当还在外面，只算 1）`);
  assert.equal(f.gapAfter, 0, `gapAfter=${f.gapAfter}（旧版 1）`);
});

/* ── Z6 去掉 8♠ 后：单9 的 deadQuasiLoose 账本仍在（只是不给 +72），文案可直接解释 ── */
check('ITEM-Z6 去掉 8♠：单9 仍带 deadQuasiLoose 事实且无 +72，对3 仍是首选', () => {
  const H = HAND.filter(c => !(rankOf(c) === 8 && suitOf(c) === 0));
  const r = run(H);
  assert(r.combo && r.combo.t === 'pair' && rankOf(r.combo.cards[0]) === 3,
    `应仍选对3，实际 ${r.combo ? comboText(r.combo, LV) : 'PASS'}`);
  const sc = __dbg.last.scored || [];
  const s9 = sc.find(x => x.p.t === 'single' && rankOf(x.p.cards[0]) === 9);
  assert(s9 && (s9.facts || []).some(f => f.k === 'deadQuasiLoose'), '单9 应带 deadQuasiLoose');
  assert(!(s9.parts || []).some(p => p.k === 'misc' && p.d === 72), '单9 不应有 +72');
});

console.log(`probe-v142 结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
