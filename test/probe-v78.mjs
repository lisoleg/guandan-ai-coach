/* probe-v78.mjs — fix78：三张连续截图（打5、♥5 逢人配）
 * 用户："就该出三个10带对9再用555kk收" / "就该出555kk最大的三带二啊，
 * 别家炸了再用同花顺收" / "就该走三带二啊然后就剩同花顺随时头游，
 * 拆三带二更不用考虑"
 * 共同根因：同花顺 / 级牌三带二是反制与收官资产，不该拿去当普通压制。
 */
import { mkCard, comboText } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const LV = 5;
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};
const advise1 = ({ hand, last = null, counts }) => advise({
  myHand: hand, mySeat: 0, last, lastPlayer: last ? 1 : null, partnerSeat: 2,
  counts, totalLeft: 108, log: createMatchLog(0, LV), mem: createMemory(LV, 0, hand),
  seen: [], level: LV, passes: [],
});
const story = (r) => (r.story || []).join(' ');
const facts = () => (__dbg.last?.scored || []).filter(x => x.keep)[0]?.facts || [];

/* 三张图的手牌（打5：级牌 5，♥5=逢人配；两副牌，重复牌用 deck 区分） */
const base10 = [
  mk(9, 0), mk(10, 0), mk(11, 0), mk(13, 0), mk(5, 1),
  mk(15, 3), mk(15, 3, 1), mk(15, 2), mk(6, 1), mk(6, 3),
];
const h15 = [...base10, mk(5, 3), mk(5, 2), mk(5, 2, 1), mk(13, 3), mk(13, 2)];
const h20 = [...h15, mk(10, 3), mk(10, 2), mk(9, 3), mk(9, 2)];
const last666 = { t: 'trio2', rank: 6, trio: 6, pair: 7, cards: [mk(6, 0), mk(6, 1), mk(6, 2), mk(7, 0), mk(7, 1)] };
const lastQQQ = { t: 'trio2', rank: 12, trio: 12, pair: 14, cards: [mk(12, 0), mk(12, 1), mk(12, 2), mk(14, 0), mk(14, 1)] };

const r1 = advise1({ hand: h20, last: last666, counts: { 0: 20, 1: 8, 2: 26, 3: 21 } });
const r2 = advise1({ hand: h15, last: lastQQQ, counts: { 0: 15, 1: 8, 2: 26, 3: 16 } });
const r3 = advise1({ hand: base10, counts: { 0: 10, 1: 8, 2: 26, 3: 16 } });

console.log('probe-v78');

/* ── 图1：跟 666 带 77，先走 10 三头三带二，555KK 留收 ── */
check('S1 图1 首选应是三个10带对9，不是三个级牌带对K', () => {
  const c = r1.combo;
  if (!c || c.t !== 'trio2' || c.trio !== 10 || c.pair !== 9) {
    throw new Error(`实际首选 ${c ? comboText(c, LV) : '不要'}`);
  }
});
check('S2 图1 要说清"三个级牌带对K留着收牌权"', () => {
  const s = story(r1);
  if (!/三个级牌带对K留着/.test(s) || !/收回来/.test(s)) throw new Error(`没讲回收账：${s.slice(-120)}`);
});

/* ── 图2：跟 QQQ 带 AA，用 555KK 压，同花顺留反制 ── */
check('S3 图2 首选应是三个级牌带对K，不是同花顺', () => {
  const c = r2.combo;
  if (!c || c.t !== 'trio2' || c.trio !== LV || c.pair !== 13) {
    throw new Error(`实际首选 ${c ? comboText(c, LV) : '不要'}`);
  }
});
check('S4 图2 同花顺留反制要说出来', () => {
  const s = story(r2);
  if (!/同花顺/.test(s) || !/抢牌权|炸回来/.test(s)) throw new Error('没讲"别家炸了用同花顺收"');
});

/* ── 图3：自由出牌，先走三带二，同花顺殿后锁头游 ── */
check('S5 图3 首选应是三带二，不是同花顺', () => {
  const c = r3.combo;
  if (!c || c.t !== 'trio2') throw new Error(`实际首选 ${c ? comboText(c, LV) : '不要'}`);
});
check('S6 图3 要说清"硬牌留最后"（同花顺殿后收官）', () => {
  const s = story(r3);
  if (!/硬牌留最后|压不住的硬牌/.test(s)) throw new Error(`没讲收官次序：${s.slice(0, 160)}`);
});

/* ── 幻账回归：癞子同花顺里锁住的 K/9 不算"拆三张" ── */
check('S7 带对K/对9 不再被误判为拆三张（pairFromTrio）', () => {
  if (facts().some(f => f.k === 'pairFromTrio')) throw new Error('pairFromTrio 幻账又回来了');
});

console.log(`结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
