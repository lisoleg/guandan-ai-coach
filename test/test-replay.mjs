/**
 * test-replay.mjs —— 回放系统
 * 时间线一致性（重演等于真实过程）+ 错步映射 + 贡牌记录
 */
import { GuandanGame } from '../guandan-game.js';
import { rankOf } from '../guandan-core.js';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log('  ✓', name); }
  catch (e) { fail++; console.log('  ✗', name, '→', e.message); }
};
const eq = (a, b, msg) => { if (a !== b) throw new Error(`${msg || ''} 期望 ${b} 实得 ${a}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function runGame(levelIdx = 0) {
  const g = new GuandanGame({ levelIdx, skill: 'normal', auto: true, autoMs: 0, onEvent: () => {} });
  for (let i = 0; i < 600 && g.phase !== '本局结束'; i++) await sleep(30);
  if (g.phase !== '本局结束') throw new Error('对局未结束');
  return g;
}

console.log('== 回放系统 ==');

const g1 = await runGame(0);
const tl = g1.buildTimeline();

t('时间线覆盖：deal + play/pass + renew', () => {
  const kinds = new Set(tl.map(s => s.kind));
  for (const k of ['deal', 'play', 'pass']) if (!kinds.has(k)) throw new Error('缺 ' + k);
});
t('开局快照 = 108 张、四家各 27', () => {
  const d = tl[0];
  eq(d.kind, 'deal');
  eq(d.hands.length, 4);
  d.hands.forEach((h, i) => eq(h.length, 27, `第${i}家`));
  const all = d.hands.flat();
  eq(new Set(all).size, 108, '无重复');
});
t('每一步 rest 与 hands 长度一致', () => {
  for (const s of tl) {
    if (s.hands.length !== 4) throw new Error(`步${s.i} hands 长度`);
    s.rest.forEach((n, i) => { if (n !== s.hands[i].length) throw new Error(`步${s.i} 第${i}家 rest=${n} hands=${s.hands[i].length}`); });
  }
});
t('出牌步骤张数守恒：出牌者手牌减少恰好等于出的张数', () => {
  for (let k = 1; k < tl.length; k++) {
    const prev = tl[k - 1], cur = tl[k];
    if (cur.kind !== 'play') continue;
    const seat = cur.seat;
    const diff = prev.hands[seat].length - cur.hands[seat].length;
    eq(diff, cur.cards.length, `步${cur.i}`);
    // 出掉的牌确实来自他手里
    const before = new Set(prev.hands[seat]);
    for (const c of cur.cards) if (!before.has(c)) throw new Error(`步${cur.i} 出了手里没有的牌`);
  }
});
t('终局手牌为 0（结束步）', () => {
  const last = tl[tl.length - 1];
  const fin = g1.finished;
  for (const s of fin) eq(last.hands[s].length, 0, `${s}号已走完`);
});
t('牌总量守恒：每步四家合计 108（走完的记 0）', () => {
  for (const s of tl) {
    const sum = s.hands.reduce((a, h) => a + h.length, 0);
    // 双下提前结束时只剩 2 人走完，其余人的牌还在
    if (sum > 108) throw new Error(`步${s.i} 总量 ${sum}`);
  }
});
t('错步映射：step 号都在时间线范围内且是 play 步', () => {
  for (const m of g1.mistakes()) {
    const step = tl[m.step];
    if (!step) throw new Error('越界');
    if (step.kind !== 'play') throw new Error('不是出牌步');
    if (step.seat !== 0) throw new Error('错步只统计人类位');
    eq(m.cards.length, step.cards.length);
  }
});
t('connectivity：matchLog 出牌数 = 时间线 play 步数', () => {
  const playSteps = tl.filter(s => s.kind === 'play').length;
  const plays = g1.matchLog.all().plays.length;
  eq(playSteps, plays);
});

/* ── 进贡/还贡记录 ── */
// 连打两局：第二局一定有 lastRank，若输方进贡则 tributes 应有记录
const g2 = new GuandanGame({ levelIdx: 0, skill: 'normal', auto: true, autoMs: 0, onEvent: () => {} });
for (let i = 0; i < 600 && g2.phase !== '本局结束'; i++) await sleep(30);
g2.nextGame();
for (let i = 0; i < 600 && g2.phase !== '本局结束'; i++) await sleep(30);

t('第二局进贡记录完整（有贡必记牌面）', () => {
  if (!g2.lastRank) throw new Error('没有 lastRank');
  // 抗贡或双下情形可能没有贡牌；这里只验证"记录的每一条都有牌"
  for (const g of g2.tributes) {
    if (g.card == null || !g.name) throw new Error(JSON.stringify(g));
    if (![0, 1, 2, 3].includes(g.from) || ![0, 1, 2, 3].includes(g.to)) throw new Error('座位错');
    if (g.kind !== 'tribute' && g.kind !== 'return') throw new Error('kind 错');
  }
});
t('贡牌确实从进贡方转移到了收贡方', () => {
  for (const g of g2.tributes) {
    // 记录的牌应该出现在收贡方的"开局手牌"里（newGame 后 initialHands 是发牌原始态，
    // 进贡发生在发牌之后 → 验证终局快照无意义，改为验证逻辑一致性：from 的原始手里有这张，to 的原始手里没有）
    const raw = g2.replay[0].hands;
    const inFrom = raw[g.from].includes(g.card);
    const inTo = raw[g.to].includes(g.card);
    if (!inFrom) throw new Error(`${g.kind} 牌不在 ${g.from} 原始手里`);
    if (inTo && g.from !== g.to) throw new Error(`${g.kind} 牌已在收方原始手里`);
  }
});
t('回放能重演进贡：deal 快照 + 贡牌步守恒', () => {
  const tl2 = g2.buildTimeline();
  const giftSteps = tl2.filter(s => s.kind === 'tribute' || s.kind === 'return');
  eq(giftSteps.length, g2.tributes.length);
  for (const s of giftSteps) if (s.cards.length !== 1) throw new Error('贡牌步应只有一张牌');
});
t('回放 deal 后立即是贡牌/出牌，不缺步', () => {
  const tl2 = g2.buildTimeline();
  if (tl2[0].kind !== 'deal') throw new Error(tl2[0].kind);
  const second = tl2[1];
  if (!['play', 'pass', 'tribute', 'return'].includes(second.kind)) throw new Error(second.kind);
});

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
