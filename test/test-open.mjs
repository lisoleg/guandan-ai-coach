/**
 * test/test-open.mjs —— v0.14「开牌行为 + 牌力 + 硬牌保护」验收
 * ============================================================================
 * 对应三条用户反馈：
 *   ① 开局不建议出小单张，有点怪；
 *   ② 小单张很多的时候还认为牌力高，奇怪；
 *   ③ 为了减少手数会去拆同花顺和炸弹，奇怪。
 * 这里不靠感觉，全部用固定种子统计 + 构造用例断言。
 * 用法：node test/test-open.mjs
 */
import { makeDeck, mkCard, rankOf, isJoker, isWildCard, comboText, legalPlays, estimateHands } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { createAI } from '../guandan-ai.js';
import { handPower, decideRoles } from '../coach/tactics.js';
import { analyzeGuard, splitHard } from '../coach/protect.js';
import { groupIsLegal } from '../coach/arrange.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { const r = fn(); if (r) console.log('✅', name, '→', r); else console.log('✅', name); pass++; }
  catch (e) { console.log('❌', name, '→', e.message); fail++; }
};
const assert = (c, m) => { if (!c) throw new Error(m || 'assert'); };

const LV = 5;
const RANK = (r) => ({ 3:'3',4:'4',5:'5',6:'6',7:'7',8:'8',9:'9',10:'10',11:'J',12:'Q',13:'K',14:'A',15:'2' }[r] ?? r);

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t2 = Math.imul(a ^ a >>> 15, 1 | a);
    t2 = t2 + Math.imul(t2 ^ t2 >>> 7, 61 | t2) ^ t2;
    return ((t2 ^ t2 >>> 14) >>> 0) / 4294967296;
  };
}
function dealHand(seed) {
  const rnd = mulberry32(seed);
  const d = makeDeck();
  for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
  return d.slice(0, 27);
}
const handOf = (spec) => spec.map(([r, s, d]) => mkCard(r, s, d ?? 0));

function adviseOpening(hand) {
  const mem = createMemory(LV, 0, hand);
  const log = createMatchLog(0, LV);
  return advise({
    myHand: hand, mySeat: 0, last: null, lastPlayer: null, partnerSeat: 2,
    counts: [27, 27, 27, 27], totalLeft: 108, log, mem, seen: [], level: LV, passes: [],
  });
}
const aiOpening = (hand) => createAI(1, LV, 'master')
  .decide({ hand, last: null, lastPlayer: null, counts: [27, 27, 27, 27], totalLeft: 108, history: [], passes: [] });

/* ── ① 开局领出：小单张必须进得来 ───────────────────────────────── */
t('开局领出：统计分布里"单张/对子"占主流，不再一边倒三带二', () => {
  const N = 80;
  const cnt = {};
  let smallSingle = 0;
  for (let k = 0; k < N; k++) {
    const h = dealHand(31000 + k);
    const r = adviseOpening(h);
    const tp = r.combo ? r.combo.t : 'pass';
    cnt[tp] = (cnt[tp] || 0) + 1;
    if (tp === 'single' && rankOf(r.combo.cards[0]) <= 10) smallSingle++;
  }
  const small = (cnt.single || 0) + (cnt.pair || 0);
  assert(!cnt.pass, '自由出牌不可能建议不出');
  assert((cnt.trio2 || 0) <= N * 0.25, `三带二占比过高：${cnt.trio2}/${N} ${JSON.stringify(cnt)}`);
  assert(small >= N * 0.3, `单张+对子占比过低：${small}/${N} ${JSON.stringify(cnt)}`);
  assert(smallSingle >= N * 0.1, `小单张（≤10）太少：${smallSingle}/${N}`);
  return `${JSON.stringify(cnt)} 小单 ${smallSingle}/${N}`;
});

t('开局领出：手上最小的是 3，就不该先甩王/炸弹/同花顺', () => {
  let bad = 0;
  const samples = [];
  for (let k = 0; k < 80; k++) {
    const h = dealHand(41000 + k);
    const r = adviseOpening(h);
    const g = analyzeGuard(h, LV);
    const c = r.combo;
    if (!c) continue;
    const boom = ['bomb', 'tonghua', 'saturn'].includes(c.t);
    // 注意：自然 2 在掼蛋里是最小的牌，领 2 等于领最小的单张，不算"甩大牌"
    const bigSingle = c.t === 'single' && (isJoker(c.cards[0]) || rankOf(c.cards[0]) === LV);
    if (boom || bigSingle) { bad++; samples.push(`${comboText(c, LV)}｜${r.text.slice(0, 40)}`); }
  }
  assert(bad <= 6, `开局就甩硬牌/大牌单张 ${bad}/80 次，例：${samples.slice(0, 3).join(' / ')}`);
  return `硬牌/大单领出 ${bad}/80`;
});

t('开局领出：有孤张小牌时，出的"单张/对子"必须是小牌（大结构不限）', () => {
  const ord = (c) => isJoker(c) ? 18 : rankOf(c) === LV ? 16 : rankOf(c) === 15 ? 2 : rankOf(c);
  let bad = 0, sample = '', checked = 0;
  for (let k = 0; k < 80; k++) {
    const h = dealHand(45000 + k);
    const g = analyzeGuard(h, LV);
    const lone = [...g.loose].filter(c => !isJoker(c) && !isWildCard(c, LV) && ord(c) <= 9);
    if (!lone.length) continue;
    const r = adviseOpening(h);
    if (!r.combo || r.combo.cards.length > 2) continue;   // 5~6 张的整组结构不算"甩大牌"
    checked++;
    if (Math.max(...r.combo.cards.map(ord)) > 10) {
      bad++; sample = `${comboText(r.combo, LV)}（手上有 ${lone.map(c => RANK(rankOf(c))).join('、')}）`;
    }
  }
  assert(checked > 20, `有效样本太少：${checked}`);
  assert(bad === 0, `有孤张小牌却甩大单张/大对子 ${bad} 次，例：${sample}`);
  return `${checked} 次单张/对子领出，全 ≤10`;
});

/* ── ② 牌力：散张多不能算强牌 ─────────────────────────────────── */
t('牌力：散张 ≥8 张的手一律不判主攻；散张 ≥7 的平均分低于中位线', () => {
  let leadScattered = 0, n8 = 0;
  const many = [];
  for (let k = 0; k < 600; k++) {
    const h = dealHand(51000 + k);
    const q = handPower(h, LV);
    if (q.singles >= 8) { n8++; if (q.role === 'lead') leadScattered++; }
    if (q.singles >= 7) many.push(q.score);
  }
  assert(n8 >= 10, `样本里散张≥8 的太少（${n8}），断言没意义`);
  assert(leadScattered === 0, `散张≥8 却被判主攻：${leadScattered}/${n8}`);
  const avg = many.reduce((a, b) => a + b, 0) / many.length;
  assert(avg < 45, `散张≥7 的平均分 ${avg.toFixed(1)}，还是偏高（中位线约 46）`);
  return `散张≥8 ${n8} 手全部非主攻；散张≥7 平均 ${avg.toFixed(1)} 分`;
});

t('牌力：与手数、散张负相关（旧版与散张是正相关）', () => {
  const rows = [];
  for (let k = 0; k < 300; k++) {
    const h = dealHand(61000 + k);
    const p = handPower(h, LV);
    rows.push({ s: p.score, h: p.hands, sg: p.singles });
  }
  const corr = (f, g) => {
    const mf = rows.reduce((a, r) => a + f(r), 0) / rows.length;
    const mg = rows.reduce((a, r) => a + g(r), 0) / rows.length;
    let a = 0, b = 0, c = 0;
    for (const r of rows) { const x = f(r) - mf, y = g(r) - mg; a += x * y; b += x * x; c += y * y; }
    return a / Math.sqrt(b * c);
  };
  const ch = corr(r => r.s, r => r.h);
  const cs = corr(r => r.s, r => r.sg);
  assert(ch < -0.35, `与手数相关性太弱：${ch.toFixed(2)}`);
  assert(cs < -0.25, `与散张相关性不对：${cs.toFixed(2)}`);
  return `corr(手数)=${ch.toFixed(2)} corr(散张)=${cs.toFixed(2)}`;
});

t('牌力：强牌仍判主攻、弱牌仍判助攻（旧用例不能破）', () => {
  const strong = handOf([[5,0],[5,1],[5,2],[5,3],[10,0],[10,1],[10,2],[10,3],[15,4],[15,5],
    [14,0],[14,1],[14,2],[14,3],[12,0],[12,1],[7,0],[7,1],[4,0],[4,1],[6,0],[6,1],
    [8,0],[9,0],[3,0],[3,1],[13,0]]);
  /* fix57-N（2026-12-01）：旧"弱牌"用例含 3 张级牌（打 5 时=癞子），fix55-E/fix56
   * 按用户反馈把癞子/同花顺计入牌力后，这手能排出同花顺+双连对、65 分判 lead
   * 是新口径下的正确结果——用例换成真·零资产弱手：无级牌/王/炸/封顶、
   * 点数集无 5 连窗（排不出顺子和同花顺），只有三张小牌和对子。 */
  const weak = handOf([[3,0],[3,1],[3,2],[4,0],[4,1],[4,2],[6,0],[6,1],[6,2],[8,0],[8,1],[8,2],
    [9,0],[9,1],[9,2],[10,0],[10,1],[10,2],[11,0],[11,1],[11,2],[13,0],[13,1],
    [15,0],[15,1],[15,2],[14,0]]);
  const ps = handPower(strong, LV), pw = handPower(weak, LV);
  assert(ps.role === 'lead', `强牌 ${ps.score} 分判成 ${ps.role}`);
  assert(pw.role === 'support', `弱牌 ${pw.score} 分判成 ${pw.role}`);
  const r1 = decideRoles({ myPower: ps, myLeft: 27, partnerLeft: 27 });
  const r2 = decideRoles({ myPower: pw, myLeft: 27, partnerLeft: 27 });
  assert(r1.mine === 'lead' && r2.mine === 'support', `角色映射错：${r1.mine}/${r2.mine}`);
  return `强 ${ps.score} 分 / 弱 ${pw.score} 分`;
});

/* ── ③ 硬牌：炸弹/同花顺/天王不许为省手数拆开 ─────────────────── */
t('splitHard：抽 3 张 K 出三带二 = 拆炸弹', () => {
  const h = handOf([[13,0],[13,1],[13,2],[13,3],[9,0],[9,1],[6,0],[7,0],[8,0]]);
  const g = analyzeGuard(h, LV);
  const s = splitHard(g, [mkCard(13, 0, 0), mkCard(13, 1, 0), mkCard(13, 2, 0), mkCard(9, 0, 0), mkCard(9, 1, 0)]);
  assert(s && s.kind === 'bomb' && s.soft === false, '应判定拆炸弹');
  assert(!splitHard(g, [mkCard(13, 0, 0), mkCard(13, 1, 0), mkCard(13, 2, 0), mkCard(13, 3, 0)]), '整组拿走不算拆');
  return s.text;
});

t('splitHard：同花顺只抽 1 张算"可惜"、抽 2 张以上算拆', () => {
  const h = handOf([[3,0],[4,0],[5,0],[6,0],[7,0],[9,0],[9,1],[11,0],[12,0]]);
  const g = analyzeGuard(h, LV);
  assert(g.hard.some(x => x.kind === 'tonghua'), '应认出同花顺');
  const one = splitHard(g, [mkCard(3, 0, 0)]);
  const two = splitHard(g, [mkCard(3, 0, 0), mkCard(4, 0, 0)]);
  assert(one && one.soft === true, `抽 1 张应为 soft：${JSON.stringify(one)}`);
  assert(two && two.soft === false, `抽 2 张应禁止：${JSON.stringify(two)}`);
  return '1 张 soft / 2 张 hard';
});

t('提示：有炸弹在手，领出不会给出"三个K带对9"（拆炸弹换手数）', () => {
  const h = handOf([[13,0],[13,1],[13,2],[13,3],[9,0],[9,1],[6,0],[6,1],[7,0],[7,1],
    [8,0],[11,0],[12,0],[14,0],[4,0],[4,1],[3,0],[5,0],[10,0],[10,1]]);
  const r = adviseOpening(h);
  assert(r.combo, '应有建议');
  const g = analyzeGuard(h, LV);
  const s = splitHard(g, r.combo.cards);
  assert(!s || s.soft, `建议把炸弹拆了：${comboText(r.combo, LV)}`);
  return comboText(r.combo, LV);
});

t('AI 引擎：领出与跟牌都不拆炸弹（200 手随机抽查）', () => {
  let bad = 0, sample = '';
  for (let k = 0; k < 200; k++) {
    const h = dealHand(71000 + k);
    const g = analyzeGuard(h, LV);
    if (!g.hard.some(x => x.kind === 'bomb' || x.kind === 'saturn')) continue;
    const p = aiOpening(h);
    if (!p) continue;
    const s = splitHard(g, p.cards);
    if (s && !s.soft && p.cards.length !== h.length) { bad++; sample = comboText(p, LV); }
  }
  assert(bad === 0, `AI 拆炸弹 ${bad} 次，例：${sample}`);
  return '0 次';
});

t('跟牌：对手出一对 9，我手里 9999 —— 不能用两个 9 压（那是拆炸弹）', () => {
  const h = handOf([[9,0],[9,1],[9,2],[9,3],[3,0],[4,0],[6,0],[7,0],[8,0],[11,0],[12,0],[13,0],[14,0]]);
  const mem = createMemory(LV, 0, h);
  const log = createMatchLog(0, LV);
  const last = { t: 'pair', rank: 9, cards: [mkCard(9, 0, 0), mkCard(9, 1, 0)] };
  const r = advise({
    myHand: h, mySeat: 0, last, lastPlayer: 3, partnerSeat: 2,
    counts: [13, 5, 13, 13], totalLeft: 44, log, mem, seen: [], level: LV, passes: [],
  });
  if (!r.combo) return '选择过牌（不拆炸弹换牌权）';
  const s = splitHard(analyzeGuard(h, LV), r.combo.cards);
  assert(!s || s.soft, `建议拆炸弹：${comboText(r.combo, LV)}`);
  return comboText(r.combo, LV);
});

t('残局：手上 4 张炸 + 一对 9 → 先走对9（可能被压的先走），炸弹收官不拆不散', () => {
  // 2026-11-15 v0.21 原则（用户实例：7 张=同花顺+对A，旧版先出同花顺被对级牌卡壳）：
  // 剩两手且一手是硬牌时，先走"可能被压的那手"，硬牌留收官——对手压了对9，
  // 9999 炸弹立刻抢回牌权走完；反过来先炸，对9 万一被对级牌压住就少一层保险。
  const h = handOf([[13,0],[13,1],[13,2],[13,3],[9,0],[9,1]]);
  const r = adviseOpening(h);
  assert(r.combo && r.combo.t === 'pair' && r.combo.cards.length === 2,
    `应先出对9：${r.combo ? comboText(r.combo, LV) : 'pass'}`);
  return comboText(r.combo, LV);
});

t('残局：最后一手正好是关键牌型（3 张 + 一对），直接走完', () => {
  const h = handOf([[13,0],[13,1],[13,2],[9,0],[9,1]]);
  const r = adviseOpening(h);
  assert(r.combo && r.combo.cards.length === 5, `应五张全出：${r.combo ? comboText(r.combo, LV) : 'pass'}`);
  return comboText(r.combo, LV);
});

/* ── ④ 不回归：合法性与速度 ─────────────────────────────────── */
t('建议永远合法：80 手开局，每手都能被规则引擎复算出来', () => {
  for (let k = 0; k < 80; k++) {
    const h = dealHand(81000 + k);
    const r = adviseOpening(h);
    if (!r.combo) continue;
    // 牌可能被"换成同点数的另一张实体牌"，所以按牌型复算，不按牌 id 对表
    assert(groupIsLegal(r.combo.cards, r.combo.t, LV),
      `非法建议：${comboText(r.combo, LV)}（${r.combo.cards.length} 张）`);
    assert(r.combo.cards.every(c => h.includes(c)), `建议用了不在手上的牌：${comboText(r.combo, LV)}`);
    assert(new Set(r.combo.cards).size === r.combo.cards.length, `建议里有重复的牌：${comboText(r.combo, LV)}`);
  }
  return '全部合法';
});

t('速度：单次开局决策 < 120ms', () => {
  const h = dealHand(91000);
  const t0 = Date.now();
  for (let i = 0; i < 5; i++) adviseOpening(h);
  const ms = (Date.now() - t0) / 5;
  assert(ms < 120, `太慢：${ms.toFixed(0)}ms`);
  return `${ms.toFixed(0)}ms/次`;
});

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
