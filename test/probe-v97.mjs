/* probe-v97（2026-12-14，"继续修复bug和提升AI能力" · 八图反馈第1条 A 层）
 *
 * A 层：用户图1——手上"♦A♦2♦3♦4♦5 同花顺 + 5个Q"应是 2 个炸弹，
 *   解释却只报"1 个炸弹（天然1）：5张Q"。根因：fix85 把"顺牌级牌下放/
 *   裸 high"只做进了 enumerateCombos.runCombos（A2345、23456 两段），
 *   炸弹账本 tonghuaAssets 仍用裸 rank 数值排序：A(14)、2(15) 与 3/4/5
 *   断开成 [3,4,5]+[14,15]，认不出 A2345 / 23456 同花顺。
 *   枚举器认、账本不认 ⇒ 候选标签有"同花顺-5"、解释却少报炸弹。
 *
 * 本探针先证伪（撤掉修复即红）：账本必须认 A2345 与 23456 两类同花顺，
 *   且与枚举器 enumerateCombos('tonghua') 口径一致。
 */
import * as C from '../guandan-core.js';
import * as T from '../coach/tactics.js';
import { readFileSync } from 'node:fs';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};

/* 图1手牌（级牌=2/rank15）：♦A ♦2 ♦3 ♦4 ♦5 同花顺 + 5个Q + 杂牌 */
const IMG1 = [
  mk(14, 2), mk(15, 2), mk(3, 2), mk(4, 2), mk(5, 2),       // ♦A2345 同花顺
  mk(12, 0), mk(12, 1), mk(12, 2), mk(12, 3), mk(12, 0, 1), // 5 个 Q
];
const LV = 15;

check('S1 A2345 同花顺进账本：图1 应报 2 个炸弹（同花顺 + 5张Q）', () => {
  const led = T.bombLedger(IMG1, LV);
  const th = led.items.filter(it => it.kind === 'tonghua');
  if (!th.length) throw new Error('账本完全没认出 ♦A2345 同花顺');
  if (led.playable < 2) throw new Error(`playable=${led.playable}，应 ≥2（同花顺+5个Q）`);
  if (!led.items.some(it => it.kind === 'bomb' && it.rank === 12))
    throw new Error('5个Q 炸弹没进账本');
});

check('S2 账本同花顺条数 = 枚举器 enumerateCombos(tonghua) 条数', () => {
  for (const lv of [15, 3, 8]) {
    for (const hand of [IMG1,
      [mk(15, 2), mk(3, 2), mk(4, 2), mk(5, 2), mk(6, 2)],           // 23456
      [mk(14, 2), mk(15, 2), mk(3, 2), mk(4, 2), mk(5, 2)],           // A2345
      [mk(3, 2), mk(4, 2), mk(5, 2), mk(6, 2), mk(7, 2)],             // 34567 普通
    ]) {
      const en = C.enumerateCombos(hand, 'tonghua', lv).length;
      const led = T.bombLedger(hand, lv);
      const ac = led.items.filter(it => it.kind === 'tonghua').length;
      if (en !== ac) throw new Error(`打${lv} 枚举器=${en} 账本=${ac}，牌=${hand.map(c=>C.rankOf(c)).join(',')}`);
    }
  }
});

check('S3 天然部分与 countBombs 同数（两套实现不许打架）', () => {
  for (const hand of [IMG1,
    [mk(15, 2), mk(3, 2), mk(4, 2), mk(5, 2), mk(6, 2)],
    [mk(14, 2), mk(15, 2), mk(3, 2), mk(4, 2), mk(5, 2)],
  ]) {
    const led = T.bombLedger(hand, LV);
    if (led.natural !== T.countBombs(hand, LV))
      throw new Error(`natural=${led.natural} vs countBombs=${T.countBombs(hand, LV)}`);
  }
});

check('S4 23456 同花顺（2 当最小）也进账本', () => {
  const hand = [mk(15, 2), mk(3, 2), mk(4, 2), mk(5, 2), mk(6, 2), mk(12, 0), mk(12, 1), mk(12, 2), mk(12, 3)];
  const led = T.bombLedger(hand, LV);
  const th = led.items.filter(it => it.kind === 'tonghua');
  if (!th.length) throw new Error('账本没认出 ♦23456 同花顺');
  if (led.playable < 2) throw new Error(`playable=${led.playable}，应 ≥2`);
});

check('S5 经典 34567 同花顺不回归（普通段照认）', () => {
  const hand = [mk(3, 2), mk(4, 2), mk(5, 2), mk(6, 2), mk(7, 2)];
  const th = T.tonghuaAssets(hand, LV, { naturalOnly: true });
  if (th.count !== 1) throw new Error(`34567 天然同花顺 count=${th.count}，应=1`);
});

check('S6 修复落在 tonghuaAssets 源码（防旁路伪绿）', () => {
  const src = readFileSync(new URL('../coach/tactics.js', import.meta.url), 'utf8');
  if (!/A2345/.test(src) || !/23456/.test(src))
    throw new Error('tactics.js 看不到 A2345/23456 同花顺修复');
});

check('S7 A2345 占住的牌仍计入 usedCnt（同花顺牌不能当准炸坯子）', () => {
  /* ♠A♠2♠3♠4♠5 同花顺把 rank 3 占一张；另有 ♦3×3 + 红桃2配 ——
   * 旧 fix45-B2 口径：同花顺占的 3 不得再凑"三张3+配"准炸。 */
  const hand = [mk(14, 0), mk(15, 0), mk(3, 0), mk(4, 0), mk(5, 0),
    mk(3, 2), mk(3, 3), mk(3, 2, 1), mk(15, 1)];  // 末张 ♥2 = 级牌配
  const th = T.tonghuaAssets(hand, 15);
  const used3 = th.usedCnt.get(3) || 0;
  if (used3 < 1) throw new Error(`同花顺的 ♠3 没记入 usedCnt（rank3 used=${used3}）`);
  /* 账本里 rank3 只剩 3 张（♦3×3），配被级牌占（红桃2 本身是配，wildsAll=1，
   * thAll.wildsUsed=0 天然顺不耗配）→ 三张♦3+配 是准炸，账本应认 1 门准炸。
   * 这里只锁硬约束：usedCnt 记账正确 + 不崩，具体准炸数交给 audit-ledger。 */
  const led = T.bombLedger(hand, 15);
  if (!Number.isFinite(led.playable)) throw new Error('账本数值异常');
});

console.log(`\nprobe-v97: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
