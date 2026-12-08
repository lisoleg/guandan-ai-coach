/**
 * test-tips-audit.mjs —— 技巧页"掼蛋技巧大全"逐条落地审计（fix39）
 * ============================================================================
 * 用户要求：确保技巧页里的技巧都真的实现了，重点——
 *   · 炸弹/同花顺的使用时机（何时该用；左右 AI 剩牌不多时该管就管）
 *   · 有打有收：自己的牌权优先出自己能收的；对家的牌权让对家收
 *
 * 做法：每条技巧要么给一个"行为断言"（构造局面跑 teach()，看推荐是否符合），
 *      要么给一个"实现锚点"（代码里必须有对应分支）。断言失败就是真缺口。
 */
import { GuandanGame, PHASE } from '../guandan-game.js';
import { mkCard, comboText } from '../guandan-core.js';
import { __dbg } from '../coach/brain.js';
import { TIPS } from '../coach/tips.js';
import { readFileSync } from 'node:fs';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const SJ = (d = 0) => [72, 180][d];
const BJ = (d = 0) => [87, 195][d];

let pass = 0, fail = 0;
const T = (name, fn) => {
  try { const note = fn(); pass++; console.log('  ✓', name, note ? `— ${note}` : ''); }
  catch (e) { fail++; console.log('  ✗', name, '→', e.message); }
};

function game(hands, turn = 0) {
  const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });  // 打2
  g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
  g.phase = PHASE.PLAY;
  g.hands = hands;
  g.turn = turn; g.lastPlayer = -1; g.passCount = 0;
  return g;
}
function pool(used) {
  const out = [];
  for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) {
    const c = mkCard(r, s, d);
    if (!used.includes(c) && !out.includes(c)) out.push(c);
  }
  return out;
}
/** 让 1 号位领出，2/3 过牌，回到我（0） */
function leadBy(g, cards, combo) {
  g._apply(1, { ...combo, cards });
  g._pass(2); g._pass(3);
}
const top = () => __dbg.last.scored[0];

console.log('== A. 炸弹/同花顺使用时机 ==');

T('A1 小炸及时用：对手剩 5 张（一手能走完），只有炸能压 → 该开炸', () => {
  /* fix56（2026-11-30）：旧构造 3456 各点恰好四花色，与 7 组成 4 条天然
   * 同花顺——7777 全嵌在顺里，开炸=拆 4 条顺，劝"不要"反而是对的账。
   * 改为 3456 各三张（333 444 555 666 钢板对）、7777 独立成炸。 */
  const mine = [mk(7, 0), mk(7, 1), mk(7, 2), mk(7, 3),
    mk(3, 0), mk(3, 1), mk(3, 2), mk(4, 0), mk(4, 1), mk(4, 2),
    mk(5, 0), mk(5, 1), mk(5, 2), mk(6, 0), mk(6, 1), mk(6, 2), mk(15, 0)];
  const lead = [mk(8, 1), mk(9, 0), mk(10, 0), mk(11, 0), mk(12, 1)];   // 顺子 8-J
  const used = [...mine, ...lead];
  const p = pool(used);
  const g = game([mine, p.splice(0, 5), p.splice(0, 27), p.splice(0, 27)]);  // 左手只剩 5 张
  leadBy(g, lead, { t: 'shunzi', high: 11 });
  const r = g.teach();
  if (!r.combo) throw new Error('建议不要——对手 5 张一手能走完，必须管');
  if (!['bomb', 'tonghua', 'saturn'].includes(r.combo.t)) throw new Error(`推了 ${comboText(r.combo, 2)}，该用炸/同花顺管住`);
  return comboText(r.combo, 2);
});

T('A2 大炸留收官：对手都还有 20+ 张，桌面普通顺子 → 不该开炸', () => {
  const mine = [mk(7, 0), mk(7, 1), mk(7, 2), mk(7, 3),
    mk(3, 0), mk(3, 1), mk(3, 2), mk(4, 0), mk(4, 1), mk(4, 2),
    mk(5, 0), mk(5, 1), mk(5, 2), mk(6, 0), mk(6, 1), mk(6, 2), mk(15, 0)];
  const lead = [mk(8, 1), mk(9, 0), mk(10, 0), mk(11, 0), mk(12, 1)];   // 顺子 8-J
  const used = [...mine, ...lead];
  const p = pool(used);
  const g = game([mine, p.splice(0, 23), p.splice(0, 23), p.splice(0, 23)]);
  leadBy(g, lead, { t: 'shunzi', high: 11 });
  const r = g.teach();
  if (r.combo && r.combo.t === 'bomb') throw new Error('推了开炸——对手牌还多，炸弹该留着');
  return r.combo ? comboText(r.combo, 2) : '不要（正确）';
});

T('A3 同花顺不拆：跟钢板不得推拆双同花顺的钢板（用户 fix39 截图）', () => {
  const mine = [mk(6, 2), mk(7, 2), mk(8, 2), mk(9, 2), mk(10, 2),
    mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0), mk(14, 0),
    mk(10, 3), mk(11, 1), mk(11, 3), mk(12, 3), mk(15, 3), mk(15, 0), mk(13, 2),
    mk(14, 3), mk(4, 3), mk(3, 3), mk(8, 1), mk(6, 1), mk(6, 3), SJ(0), BJ(0), mk(9, 1)];
  const lead = [mk(7, 0), mk(7, 1), mk(7, 3), mk(8, 0), mk(8, 3), mk(8, 2)];
  const used = [...mine, ...lead];
  const p = pool(used);
  const g = game([mine, p.splice(0, 19), p.splice(0, 26), p.splice(0, 26)]);
  leadBy(g, lead, { t: 'gangban', high: 8, len: 2 });
  const r = g.teach();
  const s = r.combo ? __dbg.last.scored.find(x => x.p === r.combo) : null;
  if (s && s.split) throw new Error(`推了拆结构：${comboText(r.combo, 2)}`);
  return r.combo ? comboText(r.combo, 2) : '不要（正确）';
});

T('A4 炸弹只花在三个地方：残局炸完就收官 → 开炸（winNext）', () => {
  const mine = [mk(9, 0), mk(9, 1), mk(9, 2), mk(9, 3), mk(3, 0)];
  const lead = [mk(8, 1), mk(9, 3), mk(10, 0), mk(11, 0), mk(12, 1)];  // 顺子（我手里有9，构造用别花色）
  const lead2 = [mk(8, 0), mk(8, 1), mk(8, 2), mk(8, 3), mk(10, 0)];
  const pick = mine.filter(c => !lead2.includes(c));
  const p = pool([...mine, ...lead2]);
  const g = game([mine, p.splice(0, 20), p.splice(0, 20), p.splice(0, 20)]);
  leadBy(g, lead2, { t: 'bomb', len: 4, rank: 8 });   // 桌面是炸，只能炸回去
  const r = g.teach();
  if (!r.combo || r.combo.t !== 'bomb') throw new Error(`没炸回去：${r.combo ? comboText(r.combo, 2) : '不要'}`);
  return comboText(r.combo, 2);
});

console.log('== B. 有打有收 ==');

T('B1 自己的牌权：领散小单（有王能收回），不推拆结构', () => {
  const mine = [mk(3, 0), mk(4, 1), mk(5, 2), mk(6, 0), mk(7, 1), mk(8, 2),
    mk(11, 0), mk(11, 1), mk(11, 2), mk(12, 0), mk(12, 1), mk(12, 2),
    mk(13, 0), mk(13, 1), mk(10, 0), mk(10, 1), SJ(0), BJ(0), mk(9, 0), mk(9, 1),
    mk(14, 0), mk(14, 1), mk(4, 3), mk(5, 3), mk(6, 3), mk(7, 3), mk(3, 3)];
  const p = pool(mine);
  const g = game([mine, p.splice(0, 27), p.splice(0, 27), p.splice(0, 26)]);
  const r = g.teach();
  const s = r.combo ? __dbg.last.scored.find(x => x.p === r.combo) : null;
  if (!r.combo) throw new Error('领出不能过');
  if (s && s.split) throw new Error(`推了拆硬结构：${comboText(r.combo, 2)}`);
  const facts = (s?.facts || []).map(f => f.k);
  if (!(r.combo.t === 'single' && (facts.includes('recapture') || facts.includes('leadSmallest')))) {
    throw new Error(`推了 ${comboText(r.combo, 2)}，期望领小单探路（有王可收）`);
  }
  return comboText(r.combo, 2);
});

T('B2 对家的牌权：对家领他的硬牌（三个J）→ 不压', () => {
  const mine = [mk(3, 0), mk(4, 1), mk(5, 2), mk(6, 0), mk(7, 1), mk(8, 2), mk(9, 0), mk(10, 0),
    mk(14, 0), mk(14, 1), mk(14, 2), mk(15, 0), SJ(0), BJ(0), mk(3, 3), mk(4, 3),
    mk(5, 3), mk(6, 3), mk(7, 3), mk(8, 3), mk(9, 3), mk(10, 3), mk(11, 3), mk(12, 3), mk(13, 3)];
  const lead = [mk(11, 0), mk(11, 1), mk(11, 2)];          // 对家领三个J（我手有三个A能压）
  const p = pool([...mine, ...lead]);
  const g = game([mine, p.splice(0, 26), [mk(11, 0), mk(11, 1), mk(11, 2), ...p.splice(0, 22)], p.splice(0, 26)]);
  g._apply(2, { t: 'triple', rank: 11, cards: lead });
  g._pass(3);
  const r = g.teach();
  if (r.combo && r.combo.t === 'triple' && r.combo.rank === 14) throw new Error('用三个A压了对家——该让');
  return r.combo ? comboText(r.combo, 2) : '不要（正确）';
});

T('B3 对家快走完（剩 2 张领单）→ 让位不要', () => {
  const mine = [mk(3, 0), mk(4, 1), mk(5, 2), mk(6, 0), mk(7, 1), mk(8, 2), mk(9, 0), mk(10, 0),
    mk(11, 0), mk(12, 0), mk(13, 0), mk(14, 0), mk(15, 0), SJ(0), BJ(0), mk(3, 3), mk(4, 3),
    mk(5, 3), mk(6, 3), mk(7, 3), mk(8, 3), mk(9, 3), mk(10, 3), mk(11, 3), mk(12, 3), mk(13, 3)];
  const lead = [mk(5, 1)];
  const p = pool([...mine, ...lead]);
  const g = game([mine, p.splice(0, 26), [mk(5, 1), mk(3, 2)], p.splice(0, 26)]);   // 对家 2 张，出一留一
  g.mem.countOf = (s2) => (s2 === 2 ? 1 : (s2 === 0 ? mine.length : 26));           // 注入真实剩牌数
  g._apply(2, { t: 'single', rank: 5, cards: lead });
  g._pass(3);
  const r = g.teach();
  if (r.combo) throw new Error(`推了 ${comboText(r.combo, 2)}——对家剩 1 张该让`);
  return '不要（正确）';
});

console.log('== C. 残局口诀（领出方）==');

T('C1 逢五出双：对手剩 5 张，领出推对子不推单张', () => {
  const mine = [mk(3, 0), mk(3, 1), mk(4, 0), mk(5, 0), mk(6, 0), mk(7, 0), mk(8, 0), mk(9, 0),
    mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0), mk(14, 0), mk(15, 0), SJ(0), BJ(0), mk(4, 1),
    mk(5, 1), mk(6, 1), mk(7, 1), mk(8, 1), mk(9, 1)];
  const p = pool(mine);
  const g = game([mine, p.splice(0, 5), p.splice(0, 20), p.splice(0, 20)]);  // 左手剩 5
  const r = g.teach();
  if (r.combo && r.combo.t === 'single') throw new Error(`推了单${r.combo.rank}——逢五出双`);
  return r.combo ? comboText(r.combo, 2) : '不要';
});

T('C2 对手剩 1 张：领出绝不推单张', () => {
  const mine = [mk(3, 0), mk(3, 1), mk(4, 0), mk(4, 1), mk(5, 0), mk(6, 0), mk(7, 0), mk(8, 0),
    mk(9, 0), mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0), mk(14, 0), mk(15, 0), SJ(0), BJ(0),
    mk(5, 1), mk(6, 1), mk(7, 1), mk(8, 1)];
  const p = pool(mine);
  const g = game([mine, p.splice(0, 1), p.splice(0, 20), p.splice(0, 20)]);
  const r = g.teach();
  if (r.combo && r.combo.t === 'single') throw new Error(`推了单张${r.combo.rank}——对手剩1张，送他走`);
  return r.combo ? comboText(r.combo, 2) : '不要';
});

console.log('== D. 实现锚点（技巧必须有对应分支）==');
const src = {
  brain: readFileSync(new URL('../coach/brain.js', import.meta.url), 'utf8'),
  ai: readFileSync(new URL('../guandan-ai.js', import.meta.url), 'utf8'),
  tactics: readFileSync(new URL('../coach/tactics.js', import.meta.url), 'utf8'),
  tips: readFileSync(new URL('../coach/tips.js', import.meta.url), 'utf8'),
};
const ANCHOR = [
  ['先清累赘/再走整牌/大牌收官', 'brain', ['clearLoose', 'hardLeadEarly']],
  ['情况不明对子先行', 'brain', ['leadSmallest']],
  ['有鬼打一张，无鬼打一夯', 'brain', ['recapture']],
  ['枪打第一顺', 'ai', ['firstShun']],
  ['能收回来再出牌', 'brain', ['recapture', 'protectedByHand']],
  ['永远别拆同花顺/大炸', 'brain', ['keepTonghua', 'keepBomb']],
  ['小炸及时用，大炸留收官', 'ai', ['len <= 4', '260']],
  ['炸弹只花在三个地方', 'brain', ['bombNow', 'winNext', 'bombStopBig']],
  ['红配做大炸（逢人配）', 'brain', ['wildSave']],
  ['四不炸五要管六必治', 'tactics', ['OPP_TABLE']],
  ['逢五出双，逢六出三', 'tactics', ['逢五出双', '逢六出三']],
  ['对手剩 1/2/3 张死规矩', 'tactics', ['avoid']],
  ['九张出一，十张出双', 'tactics', ['九张出一']],
  ['队友剩牌的送牌表', 'tactics', ['PARTNER_TABLE']],
  ['牌强主打/牌弱助攻', 'tactics', ['decideRoles']],
  ['谁打谁收，有打必有收', 'brain', ['recapture', 'protectedByHand']],
  ['顶上家，卡下家', 'brain', ['leadSmallRisk', 'yieldPartner']],
  ['慎接对家牌', 'brain', ['yieldPartner', 'isPartnerHardPlay']],
  ['首攻单张探路（双贡弱势局同理）', 'brain', ['probe', 'leadSmallest']],
  ['强牌弱打，弱牌强打', 'brain', ['handPower', 'roles']],
  ['不要牌推断', 'ai', ['不要过这一型']],
  ['手数思维', 'brain', ['minHands']],
  ['卡下家比压上家值钱', 'brain', ['leadSmallRisk']],
];
for (const [name, file, keys] of ANCHOR) {
  T(`D ${name}`, () => {
    const body = src[file];
    const miss = keys.filter(k => !body.includes(k));
    if (miss.length === keys.length) throw new Error(`${file} 找不到任何锚点（${keys.join('/')}）`);
    return miss.length ? `部分（缺 ${miss.join('/')}）` : '已实现';
  });
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败（技巧库 ${TIPS.length} 条）`);
process.exit(fail ? 1 : 0);
