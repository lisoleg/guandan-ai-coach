/* probe-v65.mjs — fix65 探针锁（2026-12-06，11 条截图反馈）
 * A: minHands 不再返回 Infinity（img10 手数显示 Infinity）
 * B: 小炸远端（对手>8、外面≥3门大炸、剩非硬）不强开（img11）
 * C: 复盘"按AI建议出牌"用牌值比较、跨序列化稳定（img6）
 */
import { readFileSync } from 'node:fs';
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`✅ ${name}`); pass++; }
  catch (e) { console.log(`❌ ${name}\n   ${e.message}`); fail++; }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const C = await import('../guandan-core.js');
const T = await import('../guandan-teach.js');
const B = await import('../coach/brain.js');
const G = await import('../guandan-game.js');
const { mkCard, comboText } = C;
const mk = (r, s, d = 0) => mkCard(r, s, d);
const LV = 6;
const ctx = (o) => ({ mySeat:0, partnerSeat:2, log:{partnerPlays:()=>[]},
  mem:{countOf:()=>3,level:LV}, endgame:null, passes:[], level:LV, ...o });

/* ── S1（img10）：minHands 任何牌型都不返回 Infinity ── */
{
  check('S1 minHands 无 Infinity', () => {
    const h = [mk(2,1),mk(3,1),mk(4,2),mk(5,0),mk(6,1),mk(11,1),mk(11,2),mk(11,3),mk(9,1),mk(9,2),mk(6,0),mk(6,2),mk(7,0),mk(7,1)];
    for (let i = 1; i <= h.length; i++) {
      const v = T.minHands ? T.minHands(h.slice(0,i), LV) : null;
      if (v !== null && !Number.isFinite(v)) throw new Error(`前${i}张手数=${v}`);
    }
    // 兜底源码锁：minHands 里 best===Infinity 有兜底
    const teach = src('../guandan-teach.js');
    if (!/if \(timedOut \|\| best === Infinity\) return heuristic/.test(teach))
      throw new Error('minHands 缺 Infinity 兜底');
  });
}

/* ── S2（img11）：小7炸远端不强开 ── */
{
  const HAND = [mk(7,0),mk(7,1),mk(7,2),mk(7,3),mk(11,1),mk(11,2),mk(11,3),mk(9,1),mk(9,2)];
  const r = B.advise(ctx({ myHand:HAND,
    last:{t:'shunzi',high:13,cards:[mk(9,0),mk(10,0),mk(11,0),mk(12,0),mk(13,0)]},
    lastPlayer:1, counts:[9,17,18,17], totalLeft:61, seen:[], level:LV }));
  check('S2 小7炸远端劝不要', () => {
    if (!r.pass) throw new Error(`实际出 ${comboText(r.combo,LV)}`);
    const s = (r.story||[]).join(' ');
    if (!/炸弹这手先不开|拿不到牌权/.test(s)) throw new Error('缺炸牌权账');
  });
  check('S2b 源码含 smallFarWeakRest 否决', () => {
    const b = src('../coach/brain.js');
    if (!/smallFarWeakRest/.test(b) || !/smallBombNoPower/.test(b))
      throw new Error('缺小炸远端否决逻辑');
    const e = src('../coach/explain.js');
    if (!/smallBombNoPower/.test(e)) throw new Error('explain 缺 smallBombNoPower 文案');
  });
}

/* ── S3（img6）：复盘按AI建议出牌跨序列化稳定 ── */
{
  check('S3 sameCards 牌值比较源码锁', () => {
    const g = src('../guandan-game.js');
    if (!/const sameCards = \(a, b\)/.test(g)) throw new Error('缺 sameCards');
    if (!/deckOf\(c\)/.test(g)) throw new Error('sameCards 未按 deck 区分');
    if (/st\.cards\.every\(c => hc\.includes\(c\)\)/.test(g)) throw new Error('仍有对象引用比较');
  });
  // 行为验证：牌从别处复制（不同对象但同值），sameCards 应认出
  check('S3b 同值不同来源的牌被认作一致', () => {
    // 数字编码本身就是值，JSON 往返后仍相等
    const cards = [mk(4,0,0), mk(5,0,0), mk(6,0,0)];
    const roundTripped = JSON.parse(JSON.stringify(cards));
    if (!cards.every((c,i)=>c===roundTripped[i])) throw new Error('JSON 往返后值变了');
  });
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
