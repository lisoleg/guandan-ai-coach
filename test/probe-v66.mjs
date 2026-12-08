/* probe-v66.mjs — fix66 探针锁（2026-12-06，2 条截图反馈）
 * A: 跟牌时只有大炸压得过，但出完剩 ≥3 手全是小牌、对手都还深 → 不烧（img1）
 * B: 三带二带牌不拿 A/级牌大对凑数（img2"qqqjj 而不是 qqqaa，aa 留着万一要拆牌更大"）
 */
import { readFileSync } from 'node:fs';
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`✅ ${name}`); pass++; }
  catch (e) { console.log(`❌ ${name}\n   ${e.message}`); fail++; }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const C = await import('../guandan-core.js');
const B = await import('../coach/brain.js');
const { mkCard, comboText } = C;
const mk = (r, s, d = 0) => mkCard(r, s, d);
const ctx = (o) => ({ mySeat:0, partnerSeat:2, log:{partnerPlays:()=>[]},
  mem:{countOf:()=>3, level:o.level}, endgame:null, passes:[], ...o });

/* ── S1（img1）：打2，16 张，跟三条 A；同花顺是手上最大的一手，出完还剩 4 手
 * 全是小顺子+散单、对手 17/21 张 → 先不要，且要把"牌权只够走一手"讲出来 ── */
const LV1 = 15;
const H1 = [
  mk(9,0), mk(11,0), mk(12,0), mk(13,0),        // ♠9 J Q K
  mk(15,1), mk(15,2),                           // ♥2 逢人配 + ♦2
  mk(3,0), mk(3,1), mk(3,2), mk(3,3),           // 3333 炸
  mk(4,2), mk(5,3), mk(6,3), mk(7,3), mk(8,3),  // ♦4 ♣5♣6♣7♣8
  mk(15,5),                                     // 大王
];
{
  const r = B.advise(ctx({ myHand:H1, last:{t:'triple', rank:14, cards:[mk(14,0),mk(14,1),mk(14,2)]},
    lastPlayer:1, counts:[16,21,20,17], totalLeft:74, seen:[], level:LV1 }));
  check('S1 同花顺换一手牌权不值 → 不要', () => {
    if (!r.pass) throw new Error(`实际出 ${comboText(r.combo, LV1)}`);
    const s = (r.story || []).join(' ');
    if (!/只够走一手/.test(s)) throw new Error(`缺"牌权只够走一手"的账：${s.slice(0, 200)}`);
    /* fix71：炸弹预算口径放宽后，这一局可能走 keepBomb 分支（炸完还剩 4 手），
     * 只要仍然"不要"且把剩余手数讲清即可。 */
    if (!/顺子4-8|还剩 \d+ 手/.test(s)) throw new Error('没点出剩下的小顺子/剩余手数');
  });
  /* 同样局面，对手只剩 6 张 → 必须管，不能劝不要 */
  check('S1b 对手快走完时仍要压', () => {
    const r2 = B.advise(ctx({ myHand:H1, last:{t:'triple', rank:14, cards:[mk(14,0),mk(14,1),mk(14,2)]},
      lastPlayer:1, counts:[16,21,20,6], totalLeft:63, seen:[], level:LV1 }));
    if (r2.pass) throw new Error('对手 6 张还劝不要');
  });
  check('S1c 源码含 lastBombPower 否决', () => {
    if (!/lastBombPower/.test(src('../coach/brain.js'))) throw new Error('brain 缺 lastBombPower');
    if (!/lastBombPower/.test(src('../coach/explain.js'))) throw new Error('explain 缺 lastBombPower 文案');
  });
}

/* ── S2（img2）：打5，跟 444带对；QQQ 是最大三头，带牌不拿对 A 凑数 ── */
const LV2 = 5;
const H2 = [
  mk(12,0), mk(12,2), mk(12,3),                // QQQ
  mk(14,1), mk(14,2),                          // AA
  mk(11,1), mk(11,3),                          // JJ
  mk(10,1), mk(10,2),                          // 1010
  mk(13,1), mk(13,2),                          // KK
  mk(7,0), mk(7,2),
  mk(8,0), mk(8,2),
  mk(9,0), mk(9,2),
  mk(3,0),
];
{
  const r = B.advise(ctx({ myHand:H2, last:{t:'trio2', trio:4, pair:6,
    cards:[mk(4,0),mk(4,1),mk(4,2),mk(6,0),mk(6,1)]}, lastPlayer:1,
    counts:[18,21,20,18], totalLeft:77, seen:[], level:LV2 }));
  check('S2 三带二不拿对A凑数', () => {
    if (r.pass) throw new Error('不该劝不要');
    const pair = r.combo?.pair;
    if (pair == null) throw new Error(`出的不是三带二：${comboText(r.combo, LV2)}`);
    if (C.orderOfRank(pair, LV2) >= 14) throw new Error(`仍带大对：${comboText(r.combo, LV2)}`);
  });
  check('S2b 源码含 kickerKeepBig', () => {
    if (!/kickerKeepBig/.test(src('../coach/brain.js'))) throw new Error('brain 缺 kickerKeepBig');
    if (!/kickerKeepBig/.test(src('../coach/explain.js'))) throw new Error('explain 缺 kickerKeepBig 文案');
  });
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
