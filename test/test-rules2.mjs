/**
 * test-rules2.mjs —— v0.5 回归：首出规则 / 升级与打A / 双下即时结束 / 还贡限制 / 一键理牌 / 逢人配建议
 */
import { GuandanGame } from '../guandan-game.js';
import { mkCard, levelRank, levelIndexOf, isWildCard, rankOf } from '../guandan-core.js';
import { arrangeHand, wildSuggestions, groupIsLegal } from '../coach/arrange.js';

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, e.message); } };
const eq = (a, b, msg) => { if (a !== b) throw new Error(`${msg || ''} got=${a} want=${b}`); };

const newG = (opts = {}) => new GuandanGame({ level: 2, skill: 'normal', auto: false, autoMs: 0, onEvent: () => {}, ...opts });

/* ── 1. 首出规则 ── */
console.log('首出规则');
t('首局：先出者随机（0..3），且不总是人类位', () => {
  const seats = new Set();
  for (let i = 0; i < 40; i++) seats.add(newG().turn);
  for (const s of seats) if (![0, 1, 2, 3].includes(s)) throw new Error('非法座位 ' + s);
  if (seats.size < 2) throw new Error('先出者恒定：' + [...seats].join(','));   // 抽签不生效
});
t('非首局未进贡：由上局头游先出', () => {
  const g = newG();
  g.lastRank = [2, 0, 1, 3];
  g.rules.tribute = false;
  eq(g._firstTurn(), 2, '头游应领先出');
});
t('进贡后：贡牌者先出（规则）', () => {
  const g = newG();
  g.lastRank = [0, 2, 1, 3];      // 我方双下（0、2 同队），对方 1、3 进贡
  g.rules.tribute = true;
  // 固定手牌（2026-11-12）：真随机牌里 AI 恰好抓到两张大王会触发抗贡，测试就随机翻车
  const mk = (r, s) => s * 15 + (r - 3);
  g.hands = [[mk(3,0)], [mk(4,0), mk(5,0)], [mk(3,1)], [mk(4,2), mk(5,2)]];
  g._tribute();
  if (g.turn !== 1 && g.turn !== 3) throw new Error('应先由进贡的一方先出，实际 ' + g.turn);
});

/* ── 2. 双下即时结束 ── */
console.log('双下即时结束');
t('头游+二游同队 → 立即结束（不用等第三家）', () => {
  const g = newG();
  g.finished = [0, 2];
  eq(g.isOver(), true);
});
t('头游+二游不同队 → 继续打完', () => {
  const g = newG();
  g.finished = [0, 1];
  eq(g.isOver(), false);
});
t('三家出完 → 结束', () => {
  const g = newG();
  g.finished = [0, 1, 3];
  eq(g.isOver(), true);
});

/* ── 3. 升级 ── */
console.log('升级');
const settleWith = (g, finished) => {
  g.finished = finished;
  g._settle();
  return g;
};
t('双下升 3 级', () => {
  const g = settleWith(newG(), [0, 2]);
  eq(g._nextLevelIdx, Math.min(12, levelIndexOf(2) + 3), '双下应升3级');
});
t('头游+三游升 2 级', () => {
  const g = settleWith(newG(), [0, 1, 2]);   // 0 头游、2 三游（同队）
  eq(g._nextLevelIdx, Math.min(12, levelIndexOf(2) + 2));
});
t('头游+末游升 1 级', () => {
  const g = settleWith(newG(), [0, 1, 3]);   // 0 头游、2 末游
  eq(g._nextLevelIdx, Math.min(12, levelIndexOf(2) + 1));
});
t('对手双下时对方升 3 级（级牌照样推进）', () => {
  const g = settleWith(newG(), [1, 3]);
  eq(g._nextLevelIdx, Math.min(12, levelIndexOf(2) + 3));
  eq(g['rankProgress'][1] === 3 || g['rankProgress'][1] > 0, true);
});
t('打 A 双上 → 过 A，整场结束', () => {
  const g = newG({ levelIdx: 12 });
  g.finished = [0, 2];
  g._settle();
  eq(g._matchOver, true);
});
t('打 A 头游+三游（升2）→ 也过 A（江苏省规则2023：另一人不是末游即过）', () => {
  const g = newG({ levelIdx: 12 });
  settleWith(g, [0, 1, 2]);              // 0 头游、2 三游（同队）
  eq(g._matchOver, true, '头游+三游应过 A');
});
t('打 A 头游+末游（升1）→ 不过 A，留在 A（官方无"三局退2"，需 rules.aFallback 才启用）', () => {
  const g = newG({ levelIdx: 12 });
  settleWith(g, [0, 1, 3]);              // 我方头游+末游 → 只升1级
  eq(g._matchOver, false, '头游+末游不能过 A');
  eq(g._nextLevelIdx, 12, '留在 A 再打');
  g.finished = [0, 1, 3]; g._settle();
  g.finished = [0, 1, 3]; g._settle();
  eq(g._nextLevelIdx, 12, '官方规则不退级，一直打 A');
});
t('民间变体：rules.aFallback 打开时，连 3 局没过 A 退回打 2', () => {
  const g = newG({ levelIdx: 12, rules: { aFallback: true } });
  settleWith(g, [0, 1, 3]);
  eq(g._nextLevelIdx, 12, '没过 A 留在 A');
  g.finished = [0, 1, 3]; g._settle();
  g.finished = [0, 1, 3]; g._settle();
  eq(g._nextLevelIdx, 0, '连续三局未过应退回打 2');
});
t('打 A 双上后再开一局 → 回到打 2', () => {
  const g = newG({ levelIdx: 12 });
  g.finished = [0, 2]; g._settle();
  g.nextGame();
  eq(g.levelIdx, 0);
  eq(g.roundNo, 2);
  if (g.lastRank) throw new Error('整场结束后不应再进贡');
});

/* ── 4. 还贡：级牌不能还 ── */
console.log('还贡限制');
t('还贡选项里没有级牌（含逢人配）', () => {
  const g = newG();                        // 打 2 → 级牌 rank=15
  const lv = g.level;
  g.hands[0] = [mkCard(5, 0, 0), mkCard(6, 0, 0), mkCard(9, 1, 0), mkCard(lv, 1, 0), mkCard(lv, 3, 0), mkCard(13, 0, 0)];
  g.phase = '进贡';
  g.pendingReturn = [{ from: 1, to: 0, card: mkCard(14, 0, 0) }];
  const opts = g.returnOptions();
  if (opts.some(c => rankOf(c) === lv)) throw new Error('还贡选项里出现了级牌');
  if (opts.some(c => isWildCard(c, g.level))) throw new Error('还贡选项里出现了逢人配');
  if (opts.some(c => rankOf(c) > 10)) throw new Error('还贡选项超过 10');
});
t('硬要还级牌 → 被拒绝', () => {
  const g = newG();
  const lv = g.level;
  g.hands[0] = [mkCard(5, 0, 0), mkCard(lv, 1, 0), mkCard(lv, 3, 0)];
  g.phase = '进贡';
  g.pendingReturn = [{ from: 1, to: 0, card: mkCard(14, 0, 0) }];
  const r = g.chooseReturn(mkCard(lv, 1, 0));
  eq(r.ok, false);
  if (!/级牌/.test(r.reason)) throw new Error('提示文案应说明级牌不能还：' + r.reason);
});
t('AI 还贡也不会还级牌', () => {
  const g = newG();
  const lv = g.level;
  g.hands[0] = [mkCard(4, 0, 0), mkCard(lv, 1, 0)];
  const c = g._aiReturn({ to: 0 });
  if (rankOf(c) === lv) throw new Error('AI 还了级牌');
});

/* ── 5. 一键理牌 ── */
console.log('一键理牌（结构分组）');
t('随机 27 张 × 300 次：不丢牌、不重牌、每组都合法', () => {
  for (let k = 0; k < 300; k++) {
    const g = newG();
    const hand = g.hands[0];
    const r = arrangeHand(hand, g.level);
    const used = r.groups.flatMap(x => x.cards);
    if (used.length !== hand.length) throw new Error(`张数不符 ${used.length} != ${hand.length}`);
    if (new Set(used).size !== used.length) throw new Error('有重复用牌');
    for (const c of hand) if (!used.includes(c)) throw new Error('有牌没被分到');
    for (const grp of r.groups) {
      if (['single', 'joker', 'wild'].includes(grp.kind)) continue;
      if (!groupIsLegal(grp.cards, grp.kind, g.level)) {
        throw new Error(`非法分组 ${grp.kind}: ${grp.cards.join(',')}`);
      }
    }
  }
});
t('同花顺会被理出来', () => {
  const g = newG();
  const h = [mkCard(3, 0, 0), mkCard(4, 0, 0), mkCard(5, 0, 0), mkCard(6, 0, 0), mkCard(7, 0, 0),
    mkCard(9, 1, 0), mkCard(11, 3, 0), mkCard(13, 2, 0)];
  const r = arrangeHand(h, g.level);
  const th = r.groups.find(x => x.kind === 'tonghua');
  if (!th) throw new Error('没理出同花顺：' + r.groups.map(x => x.kind).join(','));
  eq(th.cards.length, 5);
  if (!r.tips.some(x => x.includes('同花顺'))) throw new Error('建议里没提同花顺');
});
t('连对 / 钢板 / 顺子都会给建议', () => {
  const g = newG();
  // 334455（连对）+ 888999（钢板）+ 10JQKA（顺子），且刻意打散花色避免同花顺抢先生成
  const h = [mkCard(3, 0, 0), mkCard(3, 1, 0), mkCard(4, 0, 0), mkCard(4, 1, 0), mkCard(5, 0, 0), mkCard(5, 1, 0),
    mkCard(8, 0, 0), mkCard(8, 1, 0), mkCard(8, 2, 0), mkCard(9, 0, 0), mkCard(9, 1, 0), mkCard(9, 2, 0),
    mkCard(10, 3, 0), mkCard(11, 0, 0), mkCard(12, 3, 0), mkCard(13, 2, 0), mkCard(14, 1, 0)];
  const r = arrangeHand(h, g.level);
  const kinds = r.groups.map(x => x.kind);
  for (const k of ['liandui', 'gangban', 'shunzi']) if (!kinds.includes(k)) throw new Error(`没理出 ${k}：${kinds.join(',')}`);
  const tips = r.tips.join('｜');
  for (const w of ['连对', '钢板', '顺子']) if (!tips.includes(w)) throw new Error(`建议里没提 ${w}：${tips}`);
});
t('理牌仍把炸弹当一手，不拆', () => {
  const g = newG();
  const h = [mkCard(10, 0, 0), mkCard(10, 1, 0), mkCard(10, 2, 0), mkCard(10, 3, 0), mkCard(3, 0, 0), mkCard(5, 1, 0)];
  const r = arrangeHand(h, g.level);
  const b = r.groups.find(x => x.kind === 'bomb');
  if (!b) throw new Error('炸弹没被单独理出');
  eq(b.cards.length, 4);
});

/* ── 6. 逢人配建议 ── */
console.log('逢人配（红桃级牌）建议');
t('3 张同点 + 逢人配 → 建议补成炸弹', () => {
  const g = newG();                     // 打 2 → 红桃 2 是逢人配
  const wild = mkCard(g.level, 1, 0);
  const h = [mkCard(11, 0, 0), mkCard(11, 1, 0), mkCard(11, 2, 0), wild, mkCard(5, 0, 0)];
  const s = wildSuggestions(h, g.level);
  if (!s.some(x => x.kind === 'bomb')) throw new Error('没给补炸建议：' + JSON.stringify(s));
});
t('4 张同花缺 1 → 建议补同花顺', () => {
  const g = newG();
  const wild = mkCard(g.level, 1, 0);
  const h = [mkCard(3, 0, 0), mkCard(4, 0, 0), mkCard(5, 0, 0), mkCard(6, 0, 0), wild];
  const s = wildSuggestions(h, g.level);
  if (!s.some(x => x.kind === 'tonghua')) throw new Error('没给补同花顺建议：' + JSON.stringify(s));
});
t('没有好配法时给"先留着"的保守建议', () => {
  const g = newG();
  const wild = mkCard(g.level, 1, 0);
  const h = [wild, mkCard(3, 2, 0), mkCard(6, 0, 0), mkCard(9, 3, 0), mkCard(13, 0, 0), mkCard(14, 0, 0)];
  const s = wildSuggestions(h, g.level);
  if (!s.length) throw new Error('应至少有一条建议');
  if (!s.some(x => x.kind === 'hold' || x.kind === 'shunzi')) throw new Error('建议不合理：' + JSON.stringify(s));
});

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
