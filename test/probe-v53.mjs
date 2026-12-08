/* fix53 探针（2026-11-29，用户截图"不理解这里不出小王"）
 * 场景：打2（级牌=2）。外局：8 张级牌全出完、2 大王+1 小王已出、2 张 A 已出
 * （1 张是左手AI 刚领的）。我 20 张：6A 炸 + 连对8-10 + 777带33 + 单3/单5 + 小王
 * （全场最后一张王）。
 * S1 跟单 A：小王是唯一非炸压牌且无人能反压（大王已尽）→ 必须推小王，不许劝"不要"。
 *    （bug 根因：totalBigger 单张分支给小王候选 +4（含小王自己），nb 虚高 2 → bigRisky 误触发）
 * S2 回归：大王还没出完时（外面 2 张大王能反压）→ bigRisky 照常劝"不要"。
 * S3 回归：大王候选（r=18）不受影响（fix52-C 场景）。
 */
import { mkCard, comboText } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';

let pass = 0, fail = 0;
const assert = (cond, msg) => {
  if (cond) { pass++; console.log('  ✅', msg); }
  else { fail++; console.log('  ❌', msg); }
};

const mk = (r, s, d = 0) => mkCard(r, s, d);
const LV = 15;   // 打 2 → 级牌 rank 15

const HAND = [
  mk(14, 2), mk(14, 1), mk(14, 1, 1), mk(14, 2, 1), mk(14, 3), mk(14, 0),  // A×6 炸
  mk(8, 1), mk(8, 0),            // 对8
  mk(9, 1), mk(9, 2),            // 对9
  mk(10, 1), mk(10, 2),          // 对10
  mk(7, 2), mk(7, 1), mk(7, 3),  // 777
  mk(3, 1), mk(3, 2), mk(3, 3),  // 333（对3 奉献 + 单3）
  mk(5, 1),                      // 单5
  mk(15, 4),                     // 小王（全场最后一张王）
];
assert(HAND.length === 20, `手牌 20 张（实际 ${HAND.length}）`);

/* seen：级牌×8、大王×2、小王×1、A×2（1 张=左手刚领的 ♠A 第二副）、K×3 */
function makeSeen({ bigJokersPlayed = true } = {}) {
  const seen = new Array(196).fill(0);
  for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) seen[mk(15, s, d)]++;   // 8 张级牌(2)全出完
  if (bigJokersPlayed) { seen[mk(15, 5)]++; seen[mk(15, 5, 1)]++; seen[mk(15, 4, 1)]++; }
  seen[mk(14, 0, 1)]++;   // 左手AI 刚领的 ♠A
  seen[mk(14, 3, 1)]++;   // 更早出过的一张 A
  seen[mk(13, 0)]++; seen[mk(13, 1)]++; seen[mk(13, 2)]++;                        // K×3
  return seen;
}

const LEAD = { t: 'single', rank: 14, cards: [mk(14, 0, 1)] };

const dump = (r, label) => {
  console.log(`  [${label}] 建议: ${r.combo ? comboText(r.combo, LV) : '不要'} | ${r.headline || ''} | ${r.text || ''}`);
  for (const l of (r.story || []).slice(0, 6)) console.log('      ·', l);
};

/* ── S1：截图复刻——小王是全场唯一能压的牌，无人能反压 → 必须推小王 ── */
console.log('S1 截图复刻：小王压单A（大王已尽，无人能反压）');
{
  const seen = makeSeen({});
  const r = advise({ myHand: HAND, mySeat: 0, last: LEAD, lastPlayer: 3, partnerSeat: 2,
    counts: [20, 19, 21, 15], totalLeft: 75, log: { partnerPlays: () => [] },
    mem: { countOf: (x) => [20, 19, 21, 15][x] ?? 0, level: LV }, seen, level: LV, endgame: null, passes: [] });
  dump(r, 'S1');
  const c = r.combo;
  assert(c && c.t === 'single' && c.cards.length === 1 && c.cards[0] === mk(15, 4),
    `应推荐小王压单A（实际：${c ? comboText(c, LV) : '不要'}）`);
  assert(!(r.text || '').includes('先不要'), '不得劝"先不要"');
}

/* ── S2：回归——大王没出完时 bigRisky 照常 ── */
console.log('S2 回归：大王 2 张在外面，小王上去会被压 → 照常劝不要');
{
  const seen = makeSeen({ bigJokersPlayed: false });
  const r = advise({ myHand: HAND, mySeat: 0, last: LEAD, lastPlayer: 3, partnerSeat: 2,
    counts: [20, 19, 21, 15], totalLeft: 75, log: { partnerPlays: () => [] },
    mem: { countOf: (x) => [20, 19, 21, 15][x] ?? 0, level: LV }, seen, level: LV, endgame: null, passes: [] });
  dump(r, 'S2');
  assert(!r.combo && (r.text || '').includes('大牌没露面'),
    `大王在外时应劝"不要"（实际：${r.combo ? comboText(r.combo, LV) : '不要'} | ${r.text || ''}）`);
}

/* ── S3：回归——大王候选不受影响（fix52-C：大王 nb 必为 0） ── */
console.log('S3 回归：大王候选 nb=0');
{
  import('../coach/brain.js').then(({ unseenBeaterCount }) => {
    const seen = makeSeen({});
    const nb = unseenBeaterCount({ t: 'single', rank: 18, cards: [mk(15, 5, 1)] },
      HAND.filter(c => c !== mk(15, 5, 1)), seen, LV);
    assert(nb === 0, `大王单张 nb 应为 0（实际 ${nb}）`);
    const nbSmall = unseenBeaterCount({ t: 'single', rank: 17, cards: [mk(15, 4)] }, HAND, seen, LV);
    assert(nbSmall === 0, `小王单张（大王已尽）nb 应为 0（实际 ${nbSmall}）`);
    const seen2 = makeSeen({ bigJokersPlayed: false });
    const nbSmall2 = unseenBeaterCount({ t: 'single', rank: 17, cards: [mk(15, 4)] }, HAND, seen2, LV);
    assert(nbSmall2 === 2, `小王单张（大王 2 张在外）nb 应为 2（实际 ${nbSmall2}）`);
    console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
    process.exit(fail ? 1 : 0);
  });
}
