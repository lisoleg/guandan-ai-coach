/* probe-v64.mjs — fix64 探针锁（2026-12-05 两条截图反馈）
 * img1：对家出大王、pass 时不铺"同花顺没动"账——核心归因是不该抢对家牌权
 * img2：三张同点里有一张锁在同花顺/顺子里，"准炸弹/三张坯子"是幻账——
 *       出对7（现成对子）不被罚，AI 要推荐对7
 */
import { readFileSync } from 'node:fs';
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`✅ ${name}`); pass++; }
  catch (e) { console.log(`❌ ${name}\n   ${e.message}`); fail++; }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const B = await import('../coach/brain.js');
const C = await import('../guandan-core.js');
const { mkCard, comboText } = C;
const mk = (r, s, d = 0) => mkCard(r, s, d);
const ctx = (o) => ({ mySeat: 0, partnerSeat: 2, log: { partnerPlays: () => [] },
  mem: { countOf: () => 3, level: o.level }, endgame: null, passes: [], ...o });
const dbgScored = () => (B.__dbg && B.__dbg.last && B.__dbg.last.scored) || [];

/* ── S1（img1）：对家出大王 pass 不铺同花顺账 ── */
{
  const HAND = [
    mk(10,0),mk(11,0),mk(12,0),mk(13,0),mk(15,1),
    mk(11,1),mk(11,2),mk(11,3),
    mk(5,0),mk(6,1),mk(7,0),mk(8,1),mk(9,0),
    mk(10,2),mk(10,1),mk(10,0),mk(13,1),mk(13,3),
    mk(7,1),mk(7,2),mk(15,0),mk(12,2),mk(4,1),mk(17,5)
  ];
  const r = B.advise(ctx({ myHand: HAND, last: { t:'single', rank:17, cards:[mk(17,5,1)] },
    lastPlayer:2, counts:[26,26,26,26], totalLeft:104, seen:[], level:15 }));
  check('S1 对家出大王 pass 不铺同花顺账', () => {
    if (!r.pass) throw new Error(`实际出 ${comboText(r.combo,15)}`);
    const s = (r.story || []).join(' ');
    if (/同花顺.*我没有动/.test(s)) throw new Error('story 仍铺同花顺账');
    if (!/对家|不该压|牌权/.test(s + r.text)) throw new Error('缺不该压对家的归因');
  });
}

/* ── S2（img2）：对4 跟牌推荐对7，不算拆准炸 ── */
{
  const HAND = [
    mk(10,0),mk(11,0),mk(12,0),mk(13,0),mk(15,1),
    mk(11,1),mk(11,2),mk(11,3),
    mk(5,0),mk(6,1),mk(7,0),mk(8,1),mk(9,0),
    mk(10,2),mk(10,1),mk(10,0),mk(13,1),mk(13,3),
    mk(7,1),mk(7,2),mk(15,0),mk(12,2),mk(4,1),mk(17,5)
  ];
  const r = B.advise(ctx({ myHand: HAND, last: { t:'pair', rank:4, cards:[mk(4,0,1),mk(4,2,1)] },
    lastPlayer:3, counts:[26,26,24,26], totalLeft:102, seen:[], level:15 }));
  check('S2 跟对4 推荐对7（现成对子不罚）', () => {
    if (!r.combo || r.combo.t !== 'pair' || r.combo.rank !== 7)
      throw new Error(`实际出 ${r.combo ? comboText(r.combo,15) : '不要'}`);
  });
  check('S2b 对7候选无 bombFakeSplit/pairFromTrioFollow 幻账', () => {
    const c7 = dbgScored().find(x => x.p.t === 'pair' && x.p.rank === 7
      && x.p.cards.length === 2 && x.s > 0);
    if (!c7) throw new Error('找不到正分的对7候选');
    const ks = (c7.facts || []).map(f => f.k);
    if (ks.includes('bombFakeSplit') || ks.includes('pairFromTrioFollow'))
      throw new Error(`仍带幻账 fact: ${ks.join(',')}`);
  });
  check('S2c 解释不提"拆准炸弹7"', () => {
    const s = (r.story || []).join(' ') + r.text;
    if (/拆.{0,4}准炸弹7|准炸弹7拆/.test(s)) throw new Error(`仍提拆准炸7: ${s}`);
  });
}

/* ── S3 源码锁：两处幻账判据都在 ── */
{
  const b = src('../coach/brain.js');
  check('S3a bombRiskOf 有 lockedElsewhere 幻账排除', () => {
    if (!b.includes('lockedElsewhere')) throw new Error('缺 lockedElsewhere 判定');
    if (!/\['tonghua', 'saturn', 'bomb'\]\.includes\(g\.kind\)/.test(b))
      throw new Error('幻账排除缺同花顺/天王/炸弹硬组');
  });
  check('S3b pairFromTrioFollow 有零拆损排除（fix128：noNewOrphans 替代 trioLocked）', () => {
    if (!b.includes('noNewOrphans')) throw new Error('缺 noNewOrphans 零拆损判据');
    if (!/cnt0 >= 3 && !noNewOrphans\(p\)/.test(b)) throw new Error('幻账排除未接上罚分');
  });
  check('S3c altKeepTonghua 对家领牌 pass 不生成', () => {
    if (!/lastPlayer === partnerSeat && !o\.combo/.test(b))
      throw new Error('缺对家领牌 pass 排除');
  });
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
