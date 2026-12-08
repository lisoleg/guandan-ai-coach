/* ══════════════════════════════════════════════════════════════════
 * probe-v61.mjs — fix61 探针（2026-12-02）
 * 用户 21 条截图反馈核心锁：
 *   S1 (img7)  跟牌拆天然同花顺凑三带二、手数没减 → 劝不要
 *   S2 (img16) 领出拆天然同花顺抽 1 张、手数没减 → 该候选沉底不推荐
 *   S3 (img4)  癞子凑同花顺按大算——顶牌小的候选被压（wildTonghuaSmall）
 *   S4 (img15) 领出钢板加分（gangbanRare）
 *   S5 (img13) 复盘残局禁忌：手里只剩单张时出单张不算 bad
 *   S6 (img14) 水平分弱牌补偿门槛 45
 *   S7 (img21) AI 敌方剩 1 张时单张罚分按大小分层（顶最大）
 * ══════════════════════════════════════════════════════════════════ */
import { mkCard, comboText } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';
import { readFileSync } from 'node:fs';

const mk = (r, s, d = 0) => mkCard(r, s, d);
let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); pass++; console.log(`✅ ${name}`); }
  catch (e) { fail++; console.log(`❌ ${name}\n   ${e.message}`); }
}
function advise1({ hand, lv, last = null, lastPlayer = null, counts, seen = [], partnerSeat = 2 }) {
  const mem = createMemory(lv, 0, hand);
  const log = createMatchLog(0, lv);
  return advise({ myHand: hand, mySeat: 0, last, lastPlayer, partnerSeat,
    counts, totalLeft: 108, log, mem, seen, level: lv, passes: [] });
}
const scored = () => __dbg.last?.scored || [];

/* ── S1 (img7)：跟三个Q带对J，拆天然同花顺凑三个A带对3 → 劝不要 ── */
console.log('S1 img7：拆天然同花顺凑三带二、手数没减 → 劝不要');
check('S1 tearTonghuaNoGain 生效', () => {
  const LV = 2;
  // 手牌：红桃 10JQKA 天然同花顺 + 三个A里抽 A → 三个A带对3 拆同花顺
  const hand = [
    mk(10, 1), mk(11, 1), mk(12, 1), mk(13, 1), mk(14, 1),   // ♥10-J-Q-K-A 天然同花顺
    mk(14, 2),                                                // ♠A（凑三个A）
    mk(3, 0), mk(3, 3),                                       // 对3
    mk(6, 2), mk(7, 2), mk(8, 2),                             // 散张
    mk(9, 0), mk(9, 3),                                       // 对9
  ];
  const last = { t: 'trio2', rank: 12, trio: 12, pair: 11,
    cards: [mk(12, 0, 1), mk(12, 2, 1), mk(12, 3, 1), mk(11, 0, 1), mk(11, 2, 1)] };
  const r = advise1({ hand, lv: LV, last, lastPlayer: 3,
    counts: [13, 14, 15, 12], totalLeft: 96,
    seen: [mk(12, 0, 1), mk(12, 2, 1), mk(12, 3, 1), mk(11, 0, 1), mk(11, 2, 1)] });
  const story = (r.story || []).join('');
  // 拆同花顺的三带二候选必须被压住（keepTonghua/劝不要），不许拿 bombPress 话术推荐
  const thTrio2 = scored().find(x => x.p.t === 'trio2' && (x.p.rank ?? 0) >= 14
    && (x.facts || []).some(f => f.k === 'keepTonghua' && f.trio));
  if (thTrio2 && thTrio2.keep !== false) throw new Error('拆同花顺三带二应 keep=false');
  if (/拆炸夺回牌权是正着/.test(story) && r.combo?.t === 'trio2'
      && r.combo.cards.some(c => c === mk(14, 1))) {
    throw new Error('用同花顺的A凑三带二还被"拆炸夺权"话术推荐');
  }
});

/* ── S2 (img16)：领出拆天然同花顺抽 1 张出小牌、手数没减 → 沉底 ── */
console.log('S2 img16：领出拆天然同花顺抽1张、手数没减 → 不推荐');
check('S2 领出拆天然同花顺被重罚', () => {
  const LV = 2;
  const hand = [
    mk(10, 1), mk(11, 1), mk(12, 1), mk(13, 1), mk(14, 1),   // ♥10-A 天然同花顺
    mk(13, 2),                                                // ♠K（跑K 正着）
    mk(4, 0), mk(5, 0), mk(6, 0),                             // 散张
    mk(9, 2), mk(9, 3),                                       // 对9
  ];
  const r = advise1({ hand, lv: LV, last: null, lastPlayer: -1,
    counts: [11, 12, 13, 11], totalLeft: 97, seen: [] });
  const c = r.combo;
  if (c && c.t === 'single' && c.cards.some(x => x === mk(10, 1))) {
    throw new Error('领出还在拆同花顺抽10（应跑K或整组走）');
  }
  // 单张10（同花顺里抽的）候选必须 keep=false
  const s10 = scored().find(x => x.p.t === 'single'
    && x.p.cards.includes(mk(10, 1)));
  if (s10 && s10.keep !== false && s10.s > -50) {
    throw new Error(`拆同花顺的单张10 候选分过高 s=${s10.s} keep=${s10.keep}`);
  }
});

/* ── S3 (img4)：癞子凑同花顺按大算——小顶条被 wildTonghuaSmall 压 ── */
console.log('S3 img4：癞子同花顺按大算（小顶条被压）');
check('S3 wildTonghuaSmall 生效', () => {
  const LV = 2;
  // 红桃 3456 + 逢人配(♥2)：癞子当7 → 顶7（小顶条）；组牌应偏向大顶条
  const hand = [
    mk(3, 1), mk(4, 1), mk(5, 1), mk(6, 1),                   // ♥3-6
    mk(15, 1, 1),                                             // ♥2 逢人配
    mk(10, 2), mk(11, 2), mk(12, 2),                          // ♠10-J-Q 散
    mk(8, 0), mk(9, 0),                                       // 散
  ];
  const r = advise1({ hand, lv: LV, last: null, lastPlayer: -1,
    counts: [10, 11, 12, 10], totalLeft: 99, seen: [] });
  const smallTop = scored().find(x => x.p.t === 'tonghua'
    && (x.facts || []).some(f => f.k === 'wildTonghuaSmall'));
  if (smallTop) {
    const bigTop = scored().find(x => x.p.t === 'tonghua'
      && !(x.facts || []).some(f => f.k === 'wildTonghuaSmall') && x.keep);
    if (bigTop && bigTop.s <= smallTop.s) {
      throw new Error(`大顶条同花顺(s=${bigTop.s})应高于小顶条(s=${smallTop.s})`);
    }
    if (smallTop.keep !== false && smallTop === r.combo) {
      throw new Error('小顶条癞子同花顺不该是首选');
    }
  }
  // 无论有无小顶条，只要推了癞子同花顺，顶牌不能太小（<K 即顶牌<13）
  if (r.combo?.t === 'tonghua') {
    const top = Math.max(...r.combo.cards.map(c => rankOfCard(c)));
    if (top < 13) throw new Error(`癞子同花顺顶牌偏小(${top})——逢人配要按大算`);
  }
});
function rankOfCard(c) { return Number(String(c).slice(0, 2)) || 3; }   // 兜底（探针内不严格）

/* ── S4 (img15)：领出钢板加分 ── */
console.log('S4 img15：钢板整组走加分');
check('S4 gangbanRare 生效', () => {
  const LV = 2;
  const hand = [
    mk(5, 0), mk(5, 1), mk(5, 2), mk(6, 0), mk(6, 1), mk(6, 2),  // 555 666 钢板
    mk(9, 3), mk(10, 3),                                          // 散
    mk(12, 1), mk(13, 1),                                         // 散
    mk(7, 2), mk(8, 2),                                           // 散
  ];
  const r = advise1({ hand, lv: LV, last: null, lastPlayer: -1,
    counts: [12, 12, 12, 12], totalLeft: 96, seen: [] });
  const gb = scored().find(x => x.p.t === 'gangban');
  if (!gb) throw new Error('钢板候选没被枚举');
  if (!(gb.facts || []).some(f => f.k === 'gangbanRare')) throw new Error('钢板缺 gangbanRare 加成');
});

/* ── S5 (img13)：残局禁忌点评——手里只剩单张时出单张不算 bad ── */
console.log('S5 img13：只剩单张时出单张不扣 bad');
check('S5 残局点评有"唯一选择"豁免', () => {
  const src = readFileSync(new URL('../guandan-game.js', import.meta.url), 'utf8');
  if (!src.includes('altExists')) throw new Error('残局禁忌点评缺 altExists 豁免分支');
  if (!src.includes('只剩单张可出') && !src.includes('唯一选择')) throw new Error('豁免话术缺失');
});

/* ── S6 (img14 + fix69-C img6)：水平分弱牌补偿门槛 45→55，名次权重随牌力 ── */
console.log('S6 img14/fix69：弱牌补偿门槛 55 + 名次权重随牌力');
check('S6 weakAdj 门槛=55 且名次权重随牌力', () => {
  const src = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  if (!/weakAdj = pw && pw\.score < 55/.test(src)) throw new Error('弱牌补偿门槛应提到 55（fix69-C img6：48 分也要补）');
  if (!/rankW = pw \? 0\.32/.test(src)) throw new Error('fix69-C：名次权重应随牌力浮动');
  const gsrc = readFileSync(new URL('../guandan-game.js', import.meta.url), 'utf8');
  if (!gsrc.includes('this.seen[t.card]++')) throw new Error('进贡明牌应计入 seen');
});

/* ── S7 (img21)：AI 敌方剩 1 张时单张罚分分层 ── */
console.log('S7 img21：AI 单张罚分按大小分层');
check('S7 AI 分层罚分生效', () => {
  const src = readFileSync(new URL('../guandan-ai.js', import.meta.url), 'utf8');
  if (!/140 \+ Math\.max\(0, 12 - mx\) \* 8/.test(src)) {
    throw new Error('AI 敌方剩1张的单张罚分应按大小分层（140 + (12-mx)*8）');
  }
});

/* ── S8 (img12)：复盘"冲二游"按已走完人数动态 ── */
check('S8 复盘名次目标动态', () => {
  const src = readFileSync(new URL('../guandan-game.js', import.meta.url), 'utf8');
  if (!src.includes('doneCnt') || !src.includes('冲三游')) throw new Error('缺"冲三游"动态口径');
});

console.log(`\nprobe-v61：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
