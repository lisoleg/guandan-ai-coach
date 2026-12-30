/* audit-behavior-v90.mjs —— 行为级硬约束审计（独立于打分表）
 *
 * 前 89 轮审计的都是"某个函数算得对不对"；这一关中所有断言都是**玩家能直接
 * 看到的硬约束**，与打分权重无关，所以它能长期挡住"改打分改出非法/送死建议"：
 *   ① 建议的牌必须是合法出法（领出要在枚举里、跟牌要压得住桌面）
 *   ② 不许用炸/同花顺/天王去压对家的炸；也不许用它们压对家的普通牌（除非出完即赢）
 *   ③ 对手剩 1 张时不许领单张（手里有别的型可选）
 *   ④ 对手剩 2 张时不许领对子类（对子/连对/钢板）
 *   ⑤ 不许抛异常
 *
 * 随机源固定（mulberry32），同一 seed 在任何机器上跑出同一批牌局——
 * 否则它会像 fix87 的"手动全绿、gate 变红"那样变成偶发假失败。
 *
 * 用法：node test/audit-behavior-v90.mjs [局数] [seed]
 *     局数默认 60（闸门用），CI 想加严就传 400。
 */
import {
  makeDeck, enumerateCombos, legalPlays, comboText,
} from '../guandan-core.js';
import { advise } from '../coach/brain.js';

const N = Number(process.argv[2] || 60);
const SEED = Number(process.argv[3] || 9001);

/* 与 brain.js 同口径的牌型层级（这里只是判定"是不是炸"，不参与打分） */
const tierOf = (c) => c.t === 'saturn' ? 5
  : c.t === 'bomb' ? (c.len >= 6 ? 4 : c.len === 5 ? 2 : 1)
    : c.t === 'tonghua' ? 3 : 0;

/* 牌型语义签名：enumerateCombos 对同 rank 的等价牌位只留一个代表，
 * 按牌 id 比对会把"另一张同点数的牌"误判成非法（本轮踩过）。 */
const sig = (c) => [c.t, c.rank ?? '', c.high ?? '', c.len ?? '', c.trio ?? '',
  c.pair ?? '', c.lowAce ? 1 : 0].join('|');

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rnd = mulberry32(SEED);
const shuffle = (arr) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

const bad = {
  illegal: [], partnerBomb: [], partnerBombSoft: [], opp1Single: [], opp2Pair: [], error: [],
};
const LEVELS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const CNT_POOL = [0, 1, 2, 5, 9, 14, 20];

for (let it = 0; it < N; it++) {
  const lv = LEVELS[it % LEVELS.length];
  const deck = shuffle(makeDeck());
  const myHand = deck.slice(0, 8 + Math.floor(rnd() * 12));      // 8~19 张
  const oppHand = deck.slice(20, 20 + 6 + Math.floor(rnd() * 10)); // 6~15 张
  const leading = rnd() < 0.4;

  let last = null; let lastPlayer = null;
  if (!leading) {
    const cs = enumerateCombos(oppHand, null, lv);
    if (cs.length) {
      const norm = cs.filter((c) => tierOf(c) === 0);
      const pool = norm.length ? norm : cs;
      last = pick(pool);
      lastPlayer = rnd() < 0.35 ? 2 : (rnd() < 0.5 ? 1 : 3);
    }
  }
  const counts = [0, 0, 0, 0];
  for (const s of [1, 2, 3]) counts[s] = pick(CNT_POOL);

  const ctx = {
    mySeat: 0, partnerSeat: 2, seen: [], passes: [],
    log: { partnerPlays: () => [], partnerPassed: () => false },
    endgame: null,
    mem: { countOf: (s) => (s === undefined ? 6 : counts[s]), level: lv, seen: [] },
    counts, totalLeft: counts[1] + counts[2] + counts[3],
    myHand, level: lv,
    ...(last ? { last, lastPlayer, lastSeat: lastPlayer } : {}),
  };

  let r;
  try { r = advise(ctx); } catch (e) { bad.error.push(`lv${lv}: ${e.message}`); continue; }
  if (r.pass || !r.combo) continue;

  const where = `lv${lv} 桌=${last ? comboText(last, lv) : '领出'} 建议=${comboText(r.combo, lv)} 手=${myHand.length}张`;
  if (!legalPlays(myHand, last, lv).some((c) => sig(c) === sig(r.combo))) bad.illegal.push(where);

  if (last && lastPlayer === 2 && tierOf(last) > 0) {
    bad.partnerBomb.push(`lv${lv} 对家=${comboText(last, lv)} 建议=${comboText(r.combo, lv)}`);
  }
  /* fix101：对家出普通牌时不许用炸弹/同花顺/天王压他——唯一例外是自己出完这手就走完 */
  if (last && lastPlayer === 2 && tierOf(last) === 0 && tierOf(r.combo) > 0
      && r.combo.cards.length < myHand.length) {
    bad.partnerBombSoft.push(`lv${lv} 对家=${comboText(last, lv)} 建议=${comboText(r.combo, lv)}`);
  }
  if (!last) {
    const opps = [1, 3].map((s) => counts[s]).filter((x) => x > 0);
    const oppMin = opps.length ? Math.min(...opps) : 99;
    const leads = enumerateCombos(myHand, null, lv);
    if (oppMin === 1 && r.combo.t === 'single' && leads.some((c) => c.t !== 'single')) {
      bad.opp1Single.push(where);
    }
    /* fix133：对家也剩 2 张想走时，领对子送他头游是正着（PARTNER_TABLE 优先
     * 于 OPP_TABLE）——豁免 ④；对家不是 2 张时维持旧约束。 */
    if (oppMin === 2 && ['pair', 'liandui', 'gangban'].includes(r.combo.t)
        && counts[2] !== 2
        && leads.some((c) => !['pair', 'liandui', 'gangban'].includes(c.t))) {
      bad.opp2Pair.push(where);
    }
  }
}

const rows = [
  ['① 建议非法出法', bad.illegal],
  ['② 压对家炸弹', bad.partnerBomb],
  ['②b 炸/同花顺压对家普通牌（except 出完即赢）', bad.partnerBombSoft],
  ['③ 对手1张仍领单张', bad.opp1Single],
  ['④ 对手2张仍领对子类', bad.opp2Pair],
  ['⑤ 抛出异常', bad.error],
];
console.log(`行为审计：${N} 局 / seed ${SEED} / 13 个级牌档`);
let total = 0;
for (const [name, list] of rows) {
  total += list.length;
  console.log(`  ${list.length ? '❌' : '✅'} ${name}: ${list.length}`);
  list.slice(0, 4).forEach((x) => console.log(`      ${x}`));
}
if (total) {
  console.log(`\n行为审计：${total} 处违反`);
  process.exit(1);
}
console.log('\n行为审计：0 违反');
