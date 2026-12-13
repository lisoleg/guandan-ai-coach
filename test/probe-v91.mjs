/* probe-v91（2026-12-13，fix91：用户六张截图）
 *
 *  B1 炸弹账本口径（图1「没有3个炸弹，只有一个同花顺」/ 图2「这里有两个炸弹啊」）
 *     ——同一手牌在牌力、定位、提示三处必须报同一个数，且必须点名"是哪几门"，
 *       玩家才能核对。天然 / 配补 / 准炸 分开写，配只有一张不许重复计。
 *  B2 三连对/钢板占住的牌不算"三张+配"坯子（图3「单牌7凑准炸概率很低，
 *     对7在三连对里」）。
 *  B3 三连对领出：罕见型优先于"不小的单张"（图4「应该考虑出556677」）。
 *  B4 级牌三张 + 配 是一手炸：不许拿它去凑三带二（图5「2是级牌而且损失一个炸弹」）。
 *  B5 拆 K/A 对出单、手数不赚 → 剪枝（图6「拆双K没必要，手数没减」）。
 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import * as T from '../coach/tactics.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const ctx = (o) => {
  const cnt = o.counts || [27, 27, 27, 27];
  return { mySeat: 0, partnerSeat: 2, seen: [], passes: [],
    log: { partnerPlays: () => [], partnerPassed: () => false }, endgame: null,
    mem: { countOf: (s) => (s === undefined ? cnt[2] : (cnt[s] ?? 0)), level: o.level },
    counts: cnt, totalLeft: cnt[1] + cnt[2] + cnt[3], ...o };
};

/* ── B1 账本：天然 / 配补 / 准炸 分账，并且点名 ── */
check('B1-a 一手 4 张 Q + ♠5-8 + 红桃配（打2）→ 2 个炸弹，配补那条要标出来', () => {
  const H = [mk(12, 1), mk(12, 1, 1), mk(12, 0), mk(12, 0, 1),
    mk(5, 0), mk(6, 0), mk(7, 0), mk(8, 0), mk(15, 1), mk(3, 2), mk(4, 3), mk(9, 1)];
  const led = T.bombLedger(H, 15);
  if (led.playable !== 2) throw new Error(`playable=${led.playable}`);
  if (led.natural !== 1 || led.wildBuilt !== 1) throw new Error(`分解 ${led.natural}/${led.wildBuilt}`);
  if (!/4张Q/.test(led.text) || !/同花顺\(配\)/.test(led.text)) throw new Error(`没点名：${led.text}`);
});
check('B1-b 三条天然同花顺 → 3 个炸弹，且三条都要列出来', () => {
  const H = [mk(3, 0), mk(4, 0), mk(5, 0), mk(6, 0), mk(7, 0),
    mk(8, 1), mk(9, 1), mk(10, 1), mk(11, 1), mk(12, 1),
    mk(9, 2), mk(10, 2), mk(11, 2), mk(12, 2), mk(13, 2)];
  const led = T.bombLedger(H, 6);
  if (led.playable !== 3) throw new Error(`playable=${led.playable}（${led.text}）`);
  if (!/♠3-7同花顺/.test(led.text) || !/♥8-Q同花顺/.test(led.text) || !/♦9-K同花顺/.test(led.text))
    throw new Error(`没逐条点名：${led.text}`);
});
check('B1-c 天然部分与 countBombs 同数（两套实现不许打架）', () => {
  for (const lv of [3, 7, 12, 15]) {
    const H = [mk(12, 1), mk(12, 1, 1), mk(12, 0), mk(12, 0, 1),
      mk(10, 0), mk(11, 0), mk(12, 2), mk(13, 0), mk(14, 0), mk(15, 1), mk(4, 2)];
    const led = T.bombLedger(H, lv);
    if (led.natural !== T.countBombs(H, lv)) throw new Error(`打${lv} natural=${led.natural} vs countBombs=${T.countBombs(H, lv)}`);
    if (led.playable !== led.natural + led.wildBuilt + led.quasi) throw new Error(`打${lv} playable 分解不平`);
  }
});
check('B1-d 牌力/定位/提示三处报的炸弹数一致（各处都取账本）', () => {
  const H = [mk(12, 1), mk(12, 1, 1), mk(12, 0), mk(12, 0, 1), mk(5, 0), mk(6, 0), mk(7, 0),
    mk(8, 0), mk(15, 1), mk(3, 2), mk(4, 3), mk(9, 1), mk(10, 2), mk(11, 3)];
  const p = T.handPower(H, 15);
  const led = T.bombLedger(H, 15);
  if (p.playableBombs !== led.playable) throw new Error(`handPower ${p.playableBombs} vs 账本 ${led.playable}`);
  if (!p.text.includes(`${led.playable} 个炸弹`)) throw new Error(`牌力文案没报账本数：${p.text}`);
  const roles = T.decideRoles({ myPower: p, myLeft: H.length, partnerLeft: 20 });
  if (roles.mine === 'lead' && !roles.text.includes(`${led.playable} 个炸弹`))
    throw new Error(`定位文案没报账本数：${roles.text}`);
  const r = B.advise(ctx({ myHand: H, level: 15, counts: [14, 20, 21, 20] }));
  const line = (r.story || []).find(l => /你手上还有 .*炸弹/.test(l)) || '';
  if (!line.includes(`${led.playable} 个炸弹`)) throw new Error(`提示没报账本数：${line}`);
  if (led.items.length < 2) throw new Error('账本条目数不对');
  if (!led.items.some(it => /4张Q/.test(it.label))) throw new Error('账本没列出 4张Q');
});

/* ── B2 三连对/钢板占住的牌不算坯子 ── */
check('B2-a 556677 里的 7 不算"三张+配"坯子（对7在三连对里）', () => {
  const H = [mk(5, 1), mk(5, 2), mk(6, 1), mk(6, 2), mk(7, 1), mk(7, 2), mk(7, 0),
    mk(3, 1), mk(4, 0), mk(10, 0)];
  const led = T.bombLedger(H, 3);      // 打3：红桃3 是配，但手里没有
  if (led.quasi + led.draft !== 0) throw new Error(`7 被当成坯子：quasi=${led.quasi} draft=${led.draft}`);
});
check('B2-b 对照：三个 9 且不在任何连对/钢板里 → 配够就是准炸', () => {
  const H = [mk(5, 1), mk(5, 2), mk(6, 1), mk(6, 2), mk(9, 1), mk(9, 2), mk(9, 0),
    mk(3, 0), mk(4, 0), mk(10, 0)];          // ♠3，不是打3 的配（♥3）
  const led = T.bombLedger(H, 3);
  if (led.quasi !== 0) throw new Error(`手里没配却算成准炸：${led.quasi}`);
  const H2 = [...H.slice(0, 9), mk(3, 1)];   // 加一张红桃3（打3 的配）
  const led2 = T.bombLedger(H2, 3);
  if (led2.quasi !== 1 || !/三张9\+配/.test(led2.text)) throw new Error(`准炸没点名：${led2.text}`);
});

/* ── B3 三连对领出优先 ── */
check('B3 领出：556677 三连对优先于单J（三连对是罕见型，J 留着跟牌走）', () => {
  const H = [mk(5, 1), mk(5, 2), mk(6, 1), mk(6, 2), mk(7, 1), mk(7, 2),
    mk(11, 0), mk(11, 1), mk(3, 1), mk(4, 0), mk(9, 0), mk(10, 0)];
  const r = B.advise(ctx({ myHand: H, level: 3, counts: [12, 17, 22, 21] }));
  if (r.pass || !r.combo) throw new Error('劝了不要');
  if (r.combo.t !== 'liandui') throw new Error(`首选 ${C.comboText(r.combo, 3)}（应是三连对）`);
  const sc = B.__dbg.last.scored || [];
  const ld = sc.find(x => x.p === r.combo);
  if (!ld || !(ld.facts || []).some(f => f.k === 'lianduiRare'))
    throw new Error('三连对候选缺 lianduiRare 事实');
});

/* ── B4 级牌三张 + 配 不许拆去凑三带二 ── */
check('B4 打2：三个 2 + 红桃2 配，三带二用三个 2 当三头被剪掉（配+三张是一门炸）', () => {
  const H = [mk(15, 0), mk(15, 2), mk(15, 3), mk(15, 1), mk(11, 1), mk(11, 2),
    mk(3, 1), mk(5, 0), mk(6, 2), mk(8, 1), mk(9, 3)];
  const led = T.bombLedger(H, 15);
  if (led.playable !== 1) throw new Error(`账本应是 1 个炸弹（三张2+配），实际 ${led.playable}`);
  B.advise(ctx({ myHand: H, level: 15, counts: [11, 17, 21, 19] }));
  const sc = B.__dbg.last.scored || [];
  const nat3 = sc.filter(x => x.p.t === 'trio2' && x.p.trio === 15
    && !x.p.cards.some(c => C.isWildCard(c, 15)));
  if (!nat3.length) throw new Error('没产出"三个自然级牌"的三带二候选');
  if (nat3.some(x => x.keep)) throw new Error(`仍有候选保留：${nat3.filter(x => x.keep).map(x => C.comboText(x.p, 15)).join('、')}`);
  if (!nat3.some(x => (x.facts || []).some(f => f.k === 'levelTrio2Waste'))) throw new Error('缺 levelTrio2Waste 事实');
});

/* ── B5 拆 K/A 对出单、手数不赚 → 剪枝 ── */
check('B5 打3：KK 被拆出单（外面还有更大单张、手数不赚）→ 该候选剪掉', () => {
  const H = [mk(13, 1), mk(13, 2), mk(14, 1), mk(14, 2), mk(9, 1), mk(9, 2),
    mk(15, 0), mk(15, 1), mk(15, 2), mk(15, 3), mk(11, 1), mk(11, 2)];
  const last = { t: 'single', rank: 9, cards: [mk(9, 0, 5)] };
  B.advise(ctx({ myHand: H, level: 3, last, lastPlayer: 1, counts: [12, 17, 21, 19] }));
  const sc = B.__dbg.last.scored || [];
  const k = sc.filter(x => x.p.t === 'single' && C.rankOf(x.p.cards[0]) === 13);
  if (!k.length) throw new Error('没产出单K候选');
  if (k.some(x => x.keep)) throw new Error('单K 仍保留');
  if (!k.some(x => (x.facts || []).some(f => f.k === 'keepBigPair' || f.k === 'pairBreakRisky')))
    throw new Error('缺"留大对"事实');
});

console.log(`\nprobe-v91：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
