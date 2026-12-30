/* probe-v133.mjs — fix133（2026-12-29/30 两条截图反馈 + 中途恢复）
 * ① 左手AI 把逢人配当单级牌打、明明可以组炸弹（图1：跟单A 用红桃2压，
 *    且被判"从同花顺里抽1张"）——实战 AI 与教练引擎同口径硬禁单出逢人配；
 * ② 对家明知道下家（左手AI）只剩一张，还打小单牌（图2：左手AI 单10 头游）
 *    ——领出非封顶单张硬封杀 + fix113 顺手跟小散单在危险下家时禁用；
 * ③ 对家剩 2 张送小对争取头游 + 切后台被杀后牌局中途恢复链路。
 *
 * 用法：node test/probe-v133.mjs
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as C from '../guandan-core.js';
import { createAI } from '../guandan-ai.js';
import * as B from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { GuandanGame } from '../guandan-game.js';
import { packGame } from '../guandan-archive.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const WILD = mk(15, 1);          // 打2：红桃2 = 逢人配
const LV = 15;                    // 级牌 rank（打2）
const isW = (c) => c === WILD;
const rep = (cs) => cs.map(c => {
  const r = ((c % 108) % 15) + 3, s = Math.floor((c % 108) / 15);
  return `${r === 15 && s === 1 ? '★' : ''}${r === 15 ? '2' : r}${['♠','♥','♦','♣'][s]}`;
}).join(' ');
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

const aiCtx = (hand, overrides = {}) => ({
  hand, last: null, lastPlayer: null, lastWon: null,
  nextSeat: 0, nextCount: 18,
  counts: [18, 17, 18, 20], totalLeft: 73,
  history: [], passes: [], tributeCount: 0, tributeToPartner: [],
  ...overrides,
});

console.log('probe-v133');

/* ── W1 图1 精确复现：跟单A 用逢人配当单级牌（修复前出 27=★2♥，文案正是
 *    "这手要从同花顺里抽 1 张出来用——同花顺拆开就再也组不回来"） ── */
const H_WILD_FOLLOW = [22,19,51,27,55,2,7,39,10,8,52,36,16,38,23,15,40,53,11,0];
check('ITEM-W1 跟单A：不再把逢人配(★2♥)当单级牌压出去', () => {
  assert.equal(H_WILD_FOLLOW.filter(c => isW(c)).length, 1, '用例必须含唯一逢人配');
  const ai = createAI(3, LV, 'hard');
  const last = { t: 'single', rank: 14, cards: [mk(14, 0)] };
  const p = ai.decide(aiCtx(H_WILD_FOLLOW, {
    last, lastPlayer: 0, nextSeat: 0, nextCount: 18,
    history: [{ seat: 0, cards: [mk(14, 0)], combo: last }],
  }));
  const isWildSingle = p && p.t === 'single' && p.cards.length === 1 && isW(p.cards[0]);
  assert(!isWildSingle, `仍把逢人配当单级牌打出：${p ? p.t + ' ' + rep(p.cards) : 'pass'}`);
});

/* ── W2 持有三张同点（可配炸）时，领出/跟牌都不单出逢人配 ── */
const H_WILD_BOMB = [
  mk(6,1),mk(6,2),mk(6,0),mk(6,3),   // 6 炸
  mk(8,0),mk(8,2),mk(8,3),
  mk(9,0),mk(9,1),mk(9,2),
  mk(10,0),mk(10,1),mk(10,3),
  WILD,
  mk(12,0),mk(12,1),mk(12,3),
  mk(5,0),mk(5,2),mk(5,1),
];
check('ITEM-W2 手里三张同点可配炸：领出与跟牌都不单出逢人配', () => {
  const ai = createAI(3, LV, 'hard');
  const p1 = ai.decide(aiCtx(H_WILD_BOMB));
  const bad1 = p1 && p1.t === 'single' && p1.cards.length === 1 && isW(p1.cards[0]);
  assert(!bad1, `领出仍单出逢人配：${p1 && rep(p1.cards)}`);
  const last = { t: 'single', rank: 14, cards: [mk(14, 0)] };
  const p2 = ai.decide(aiCtx(H_WILD_BOMB, {
    last, lastPlayer: 0, history: [{ seat: 0, cards: [mk(14, 0)], combo: last }],
  }));
  const bad2 = p2 && p2.t === 'single' && p2.cards.length === 1 && isW(p2.cards[0]);
  assert(!bad2, `跟牌仍单出逢人配：${p2 && rep(p2.cards)}`);
});

/* ── W3 教练引擎同口径：逢人配单张候选被硬禁，记 wildSingleWaste ── */
check('ITEM-W3 教练引擎：逢人配单出被 keep=false 并记 wildSingleWaste', () => {
  const hand = [
    mk(6,1),mk(6,2),mk(6,0),mk(6,3),
    mk(8,0),mk(8,2),mk(8,3),
    mk(9,0),mk(9,1),mk(9,2),
    mk(10,0),mk(10,1),mk(10,3),
    WILD,
    mk(12,0),mk(12,1),mk(12,3),
    mk(5,0),mk(5,2),mk(5,1),
  ];
  const mem = createMemory(LV, 0, hand);
  const pool = C.makeDeck().filter(id => !hand.includes(id));
  const seen = new Array(196).fill(0);
  let pi = 0;
  for (const s2 of [1, 2, 3]) {
    const cs = pool.slice(pi, pi += 7);
    mem.play({ seat: s2, cards: cs });
    for (const c of cs) seen[c]++;
  }
  const counts = [20, 20, 20, 20];
  const r = B.advise({ myHand: hand, mySeat: 0, last: null, lastPlayer: -1,
    partnerSeat: 2, counts, totalLeft: 80, log: noLog, mem, seen, level: LV, passes: [] });
  assert(r && !r.error, 'advise 返回异常');
  assert(C.legalPlays(hand, null, LV).some(p => p.t === 'single'
    && p.cards.length === 1 && isW(p.cards[0])), '合法牌型里没有逢人配单张候选');
  /* 命中规则后 -260 + keep=false 会让该候选掉出 top8 —— 首选自然不是它 */
  const chosen = r.choice?.play || r.play || r.top?.p;
  assert(!(chosen && chosen.t === 'single' && chosen.cards.length === 1 && isW(chosen.cards[0])),
    `教练仍推荐单出逢人配：${chosen && rep(chosen.cards)}`);
  const brain = src('../coach/brain.js');
  assert(/wildSingleWaste/.test(brain) && /isWildCard\(p\.cards\[0\], lv\)/.test(brain),
    '教练层缺逢人配单出硬禁规则');
});

/* ── W4 下家对手只剩 1 张：领非封顶单张硬封杀（blocked=true，不出小单） ── */
const H_NEXT_ONE = [
  mk(3,0),mk(4,2),mk(5,1),mk(6,3),mk(7,0),mk(9,2),
  mk(10,0),mk(10,1),mk(11,3),mk(12,2),
  mk(14,0),mk(15,2),WILD,
];
check('ITEM-W4 下家对手只剩 1 张：非封顶单张被硬封杀，领出非单牌', () => {
  const ai = createAI(2, LV, 'hard');
  const p = ai.decide(aiCtx(H_NEXT_ONE, {
    counts: [2, 4, 13, 1], totalLeft: 20, nextSeat: 3, nextCount: 1,
  }));
  assert(p, '领出返回 null');
  assert(p.t !== 'single' || C.orderOfRank(p.rank ?? ((p.cards[0] % 108) % 15) + 3, LV) >= 16,
    `下家只剩 1 张却领非封顶单张：${p.t} ${rep(p.cards)}`);
  const singleRows = (ai.__dbg.last?.scored || []).filter(x => x.p && x.p.t === 'single'
    && C.orderOfRank(x.p.rank ?? ((x.p.cards[0] % 108) % 15) + 3, LV) < 16);
  assert(singleRows.every(x => x.blocked), '前 10 名里的非封顶单张未标记 blocked');
});

/* ── W5 图2：对家跟"你"的小单时，下家左手AI 只剩 1 张 → 禁用 fix113 顺手跟小单 ── */
check('ITEM-W5 下家左手AI 只剩 1 张：对家不顺手跟小散单', () => {
  const hand = [mk(3,0),mk(4,2),mk(5,1),mk(6,3),mk(7,0),mk(9,2),
    mk(10,0),mk(10,1),mk(11,3),mk(12,2),mk(14,0),mk(15,2),WILD];
  const last = { t: 'single', rank: 9, cards: [mk(9, 0)] };
  const ai = createAI(2, LV, 'hard');
  const p = ai.decide(aiCtx(hand, {
    last, lastPlayer: 0, nextSeat: 3, nextCount: 1,
    counts: [7, 4, 13, 1], totalLeft: 25,
    history: [{ seat: 0, cards: [mk(9, 0)], combo: last }],
  }));
  const small = p && p.t === 'single' && p.cards.length === 1
    && C.orderOfRank(p.rank ?? ((p.cards[0] % 108) % 15) + 3, LV) <= 10;
  assert(!small, `下家只剩 1 张仍顺手跟小单：${p ? p.t + ' ' + rep(p.cards) : 'pass'}`);
});

/* ── W6 静态契约：两引擎同口径 + 中途恢复链路 ── */
check('ITEM-W6 静态契约：逢人配硬禁 / 下家硬封杀 / 恢复链路齐备', () => {
  const ai = src('../guandan-ai.js');
  const brain = src('../coach/brain.js');
  const html = src('../index.html');
  const game = src('../guandan-game.js');
  assert(/const loneWildSingle = play\.t === 'single'/.test(ai), 'AI 缺逢人配单张硬禁');
  assert(/dangerFollowSmall/.test(ai), 'AI 缺危险下家顺手跟牌守卫');
  assert(/下家只剩 1 张：领非封顶单张等于直接送他头游，禁出/.test(ai), 'AI 缺下家 1 张硬封杀');
  assert(/const wildSingleWaste|wildSingleWaste/.test(brain), '教练缺 wildSingleWaste');
  assert(/resumeLast\(\)/.test(html) && /resumeBox/.test(html), '开局面板缺继续上局');
  assert(/_resumeFromArchive\(rec\)/.test(game) && /this\._resuming/.test(game),
    '引擎缺存档复原重放守卫');
});

/* ── W7 牌局中途恢复：packGame → 复原后手牌/牌权/轮次/记牌底账全一致 ── */
check('ITEM-W7 中途恢复：存档复原与被杀前状态逐项一致，且能继续出牌', () => {
  const skills = { 1: 'hard', 2: 'hard', 3: 'hard' };
  let done = 0;
  for (let trial = 0; trial < 6 && done < 3; trial++) {
    const g = new GuandanGame({ levelIdx: trial % 3, skills, onEvent: () => {} });
    let myPlays = 0;
    for (let k = 0; k < 40; k++) {
      if (g.isOver()) break;
      if (g.phase === '进贡') {
        if (g.pendingReturn?.some(p => p.to === 0)) g.chooseReturn(g.returnOptions()[0]);
        else break;
        continue;
      }
      if (g.turn === 0) {
        const p = C.legalPlays(g.hands[0], g.last, g.level)[0];
        if (!p) g.passHuman(); else g.playHuman(p.cards);
        if (++myPlays >= 2) break;
      } else g.aiStep();
    }
    if (myPlays < 2 || g.isOver()) continue;
    const rec = packGame(g);
    const g2 = new GuandanGame({ levelIdx: g.levelIdx, skills: g.skills, resumeRec: rec, onEvent: () => {} });
    assert.deepEqual(g2.hands, g.hands, '复原后四家手牌不一致');
    assert.equal(g2.turn, g.turn, '复原后轮次座位不一致');
    assert.equal(g2.trickNo, g.trickNo, '复原后轮数不一致');
    assert.equal(g2.phase, g.phase, '复原后阶段不一致');
    assert.deepEqual(g2.last, g.last, '复原后桌面牌不一致');
    assert.equal(g2.history.length, g.history.length, '复原后历史步数不一致');
    assert.equal(g2.seen.reduce((a, b) => a + b, 0), g.seen.reduce((a, b) => a + b, 0), '复原后记牌底账不一致');
    assert.equal(g2.archiveId, rec.id, '复原后未续写同一条存档');
    assert.equal(g2._resuming, false, '复原后重放守卫未解除');
    if (g2.turn !== 0) assert(g2.aiStep() !== undefined, '复原后 AI 无法继续出牌');
    done++;
  }
  assert(done >= 3, `有效恢复样本不足：${done}`);
});

console.log(`\nprobe-v133 结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
