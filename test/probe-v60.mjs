/* ══════════════════════════════════════════════════════════════════
 * probe-v60.mjs — fix60 探针（2026-12-02）
 * 用户 7 条截图反馈：逢人配的各种组合 / 拆同花顺配小炸弹 /
 * 对手剩5张出顺子交给对家 / 不出对Q的解释 / 逢人配别当单张 /
 * 对6可出对7 / 逢人配出999争牌权
 * ══════════════════════════════════════════════════════════════════ */
import { mkCard, comboText, rankOf, suitOf } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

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
const factsOf = (x) => x.facts || [];
const has = (x, k) => factsOf(x).some(f => f.k === k);

/* ── S1（img1）：逢人配凑三带二（99+逢人配带对3）不再被 wildSave 一刀切罚死 ── */
{
  /* fix76（2026-12-09）：本场景有两处历史错，S1/S1b 因此长期假失败
   * （fix70/fix75 基线同样 2 项）：
   *   ① 桌上放的是"三10带对8"，而 99+逢人配 顶到 999 也压不过三10，候选
   *      从来就不合法 → 改成"三8带对6"；
   *   ② 旧手牌 6 张梅花成串（6 7 8 10 J Q K A），999 一抽就拆同花顺，被
   *      资产账否决——那是另一条红线，不是本条要守的"逢人配能否凑三带二"。
   *      换成没有同花顺的 14 张，让 999带33 成为普通整组跟牌。
   * 手牌里的 mk(15,1) 是【红桃2】= 逢人配（SUIT.HEART = 1）。 */
  const hand = [mk(9,0),mk(9,2),mk(15,1),mk(3,1),mk(3,0),mk(12,3),mk(12,0),
    mk(13,3),mk(14,0),mk(10,3),mk(11,3),mk(5,0),mk(7,3),mk(5,2)];
  const last = { t:'trio2', rank:8, trio:8, pair:6, cards:[mk(8,0),mk(8,1),mk(8,2),mk(6,0),mk(6,1)] };
  const r = advise1({ hand, lv:15, last, lastPlayer:3, counts:[14,16,17,14], seen:[mk(8,0),mk(8,1),mk(8,2)] });
  check('S1 含逢人配的三带二分数不再被 -500 罚死（> -200）', () => {
    const x = scored().find(x => x.p.t === 'trio2' && has(x, 'wildSave') && factsOf(x).some(f=>f.k==='wildSave'&&f.combo));
    if (!x) throw new Error('没找到含逢人配的整组三带二候选');
    if (x.s <= -200) throw new Error(`含逢人配三带二才 ${Math.round(x.s)} 分，仍被罚死`);
  });
  check('S1b 该候选理由承认"正当组牌"（不再说"当普通牌打掉"）', () => {
    const x = scored().find(x => x.p.t === 'trio2' && factsOf(x).some(f=>f.k==='wildSave'&&f.combo));
    if (!x) throw new Error('无候选');
    if (!x.why.some(w => /整组|正当组牌|并成一手/.test(w))) throw new Error(`理由未承认组牌：${x.why.join(' ')}`);
  });
}

/* ── S2（img5）：逢人配当单张/对子仍被重罚（保住"别当单张打掉"） ── */
{
  const hand = [mk(15,1),mk(14,0),mk(14,1),mk(13,0),mk(13,1),mk(15,4),
    mk(9,1),mk(10,1),mk(11,1),mk(12,1),mk(5,2),mk(6,2),mk(7,2),mk(8,2),
    mk(4,0),mk(5,0),mk(6,0),mk(9,0),mk(10,0),mk(11,0),mk(12,0)];
  const last = { t:'single', rank:3, cards:[mk(3,2)] };
  const r = advise1({ hand, lv:15, last, lastPlayer:3, counts:[21,15,15,16], seen:[mk(3,2)] });
  check('S2 逢人配当单张/对子候选仍被 keep=false', () => {
    const wildSingle = scored().find(x => x.p.t === 'single' && has(x,'wildSave') && x.p.cards.some(c=>rankOf(c)===15));
    // 级牌单张刚够压桌面大牌(duty)时例外；桌面单3 时不应推级牌单张
    if (wildSingle && wildSingle.keep && !factsOf(wildSingle).some(f=>f.duty))
      throw new Error('逢人配单张未被罚，回归 img5');
  });
}

/* ── S3（img7）：逢人配凑三张/顺子整组被认可 ── */
{
  const hand = [mk(9,1),mk(9,0),mk(15,1),mk(8,1),mk(8,0),mk(10,1),mk(11,1),mk(12,1),
    mk(13,0),mk(14,2),mk(5,2),mk(6,2),mk(7,2),mk(4,2),mk(15,4)];
  const r = advise1({ hand, lv:15, counts:[15,13,15,15] });
  check('S3 含逢人配的整组候选分数 > -200（不再罚死）', () => {
    const x = scored().find(x => factsOf(x).some(f=>f.k==='wildSave'&&f.combo));
    if (!x) throw new Error('无含逢人配整组候选');
    if (x.s <= -200) throw new Error(`才 ${Math.round(x.s)} 分`);
  });
  check('S3b 三条9整组不再因"当普通牌打掉"被 keep=false', () => {
    const x = scored().find(x => x.p.t === 'triple' && has(x,'wildSave'));
    /* fix76（2026-12-09）：本条守的是"逢人配凑三张整组 = 正当组牌"，
     * 不是"任何三张都不许否决"。这一手里三条9要抽同花顺的一张、手数还要
     * 7→12（handsBlowup/keepTonghua 走的是资产账），那种否决与 wildSave
     * 无关，不算回归。 */
    const assetVeto = x && factsOf(x).some(f => ['handsBlowup', 'keepTonghua'].includes(f.k));
    if (x && !x.keep && !assetVeto && !factsOf(x).some(f=>f.combo) && x.s < -400)
      throw new Error('含逢人配的三张仍被罚死');
  });
}

/* ── S4（img4）：跟对子 pass 时解释"能压的对子为什么没出" ── */
{
  const hand = [mk(12,0),mk(12,1),mk(4,0),mk(4,1),mk(5,0),mk(5,1),mk(6,0),mk(6,1),
    mk(7,0),mk(7,1),mk(8,0),mk(8,1),mk(10,0),mk(10,1),mk(11,0),mk(11,1),
    mk(13,0),mk(14,0),mk(3,0),mk(3,1),mk(15,0),mk(15,1),mk(9,0),mk(9,1),mk(15,4)];
  const last = { t:'pair', rank:9, cards:[mk(9,2),mk(9,3)] };
  const r = advise1({ hand, lv:15, last, lastPlayer:3, counts:[25,26,25,23], seen:[mk(9,2),mk(9,3)] });
  check('S4 pass 时讲出"能压的对子为什么没出"', () => {
    if (r.combo) return;  // 若场景改推牌，跳过
    const txt = (r.story||[]).join('');
    if (!/能压/.test(txt) || !/留着|抢牌权|不值/.test(txt))
      throw new Error(`没解释对子为何不出：${txt.slice(-160)}`);
  });
}

/* ── S5（img6）：对7（♠7♦7）不拆红桃长串，候选存在且不被"拆同花顺"误杀 ── */
{
  const hand = [mk(15,1),mk(8,1),mk(9,1),mk(10,1),mk(11,1),mk(12,1),mk(3,1),mk(4,1),mk(5,1),mk(6,1),mk(7,1),
    mk(9,0),mk(9,2),mk(7,0),mk(7,2),mk(14,0),mk(10,0)];
  const last = { t:'pair', rank:6, cards:[mk(6,2),mk(6,3)] };
  const r = advise1({ hand, lv:15, last, lastPlayer:3, counts:[17,15,15,13], seen:[mk(6,2),mk(6,3)] });
  check('S5 对7候选用的是散对♠7♦7（不碰红桃同花顺）', () => {
    const x = scored().find(x => x.p.t === 'pair' && rankOf(x.p.cards[0])===7);
    if (!x) throw new Error('没有对7候选');
    if (x.p.cards.some(c => suitOf(c)===1)) throw new Error('对7拿了红桃，拆了同花顺');
  });
}

/* ── S6（img2/img3）：整组顺子候选存在（保住整走路线，不被连对抢光） ── */
{
  const hand = [mk(3,2),mk(4,0),mk(5,2),mk(6,1),mk(7,0),mk(12,1),mk(10,1),mk(6,2),mk(4,3),mk(15,1)];
  const r = advise1({ hand, lv:15, counts:[10,5,7,9] });
  check('S6 34567 顺子整组候选在打分池里且为正分', () => {
    const x = scored().find(x => x.p.t === 'shunzi' && x.p.high === 7);
    if (!x) throw new Error('没有34567顺子候选');
    if (x.s <= 0) throw new Error(`34567 顺子被压到 ${Math.round(x.s)} 分`);
  });
}

console.log(`\nprobe-v60：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
