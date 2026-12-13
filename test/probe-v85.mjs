/* probe-v85.mjs — fix85：comboRankValue 对顺牌误用 orderOfRank，级牌下放口径分裂
 *
 * 官方规则（QQ第9篇·顺牌比较）：级牌在顺子/同花顺/连对/钢板中只能按原始牌点
 *   使用（下放）——打8时 45678(high=8) 仍小于 910JQK(high=13)，A 与 2 相连时 A 当 1。
 * canBeat 对四类顺牌用裸 `a.high > b.high`（正确）；但 comboRankValue 走 orderOfRank，
 *   当 high===level 时把牌力提到 16 档，与 canBeat 结论相反。污染两处：
 *   ① guandan-partner.js 记搭档"出过的最大一手" → 一手小顺子虚高成级牌大牌；
 *   ② brain 刚够压罚分（fix83）二次 orderOfRank → 顺子跟牌罚分反向。
 * 修：comboRankValue 对四类顺牌返回裸 high（与 canBeat 单一口径），brain 罚分
 *   直接用 comboRankValue，不再二次 orderOfRank。
 */
import { readFileSync } from 'node:fs';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};

console.log('probe-v85');

/* ── S1：四类顺牌 high===level 不再虚高到 16 ── */
check('S1 四类顺牌 high=级牌时牌力=裸high（打8的45678仍=8）', () => {
  const types = ['shunzi','liandui','gangban','tonghua'];
  for (const lv of C.LEVEL_SEQ) {
    if (lv < 5 || lv > 14) continue;   // high 取值域 5..14
    for (const t of types) {
      const c = t === 'liandui' ? { t, high:lv, len:3 }
              : t === 'gangban' ? { t, high:lv, len:2 }
              : t === 'tonghua' ? { t, high:lv, suit:0 }
              : { t, high:lv };
      const v = C.comboRankValue(c, lv);
      if (v !== lv) throw new Error(`打${lv} ${t} high=${lv} 牌力=${v}，应=${lv}`);
    }
  }
});

/* ── S2：单调性——canBeat 与 comboRankValue 在顺牌上完全同向 ── */
check('S2 单调性：全级全牌型 canBeat 与 comboRankValue 结论一致', () => {
  const types = ['shunzi','liandui','gangban','tonghua'];
  let total = 0, bad = 0, sample = '';
  for (const lv of C.LEVEL_SEQ) {
    for (const t of types) {
      for (let a = 5; a <= 14; a++) for (let b = 5; b <= 14; b++) {
        if (a === b) continue;
        total++;
        const A = { t, high:a }, B = { t, high:b };
        const cb = C.canBeat(A, B, lv);
        const cv = C.comboRankValue(A, lv) > C.comboRankValue(B, lv);
        if (cb !== cv) { bad++; if (!sample) sample = `打${lv} ${t} ${a}>${b}: canBeat=${cb} crv=${cv}`; }
      }
    }
  }
  if (bad) throw new Error(`${bad}/${total} 组口径相反，例：${sample}`);
});

/* ── S3：fix83 罚分不再反向——打8顺子45678跟A2345只罚6分不是30分 ── */
check('S3 刚够压罚分：顺子high=级牌不再二次提档', () => {
  const pOrd = C.comboRankValue({ t:'shunzi', high:8 }, 8);
  const lOrd = C.comboRankValue({ t:'shunzi', high:5, lowAce:true }, 8);
  const penalty = Math.max(0, pOrd - lOrd - 1) * 3;
  if (pOrd !== 8 || lOrd !== 5 || penalty !== 6)
    throw new Error(`罚分算子 pOrd=${pOrd} lOrd=${lOrd} penalty=${penalty}，应 8/5/6`);
  const src = readFileSync(new URL('../coach/brain.js', import.meta.url), 'utf8');
  if (/orderOfRank\(comboRankValue/.test(src))
    throw new Error('brain 仍对 comboRankValue 二次 orderOfRank');
});

/* ── S4：真实 advise 场景——打8顺子(45678, high=8)跟A2345，罚分应为-6不是-30 ── */
check('S4 实战：打8顺子跟牌刚够压罚分落在裸high口径', () => {
  const H = [
    mk(3,0),mk(4,1),mk(5,0),mk(6,2),mk(7,0),   // 34567/45678 顺子骨架（混色避免升级同花顺）
    mk(8,3),mk(9,0),mk(10,1),mk(11,0),mk(12,2),mk(13,0),mk(14,1),
  ];
  const last = { t:'shunzi', high:5, lowAce:true, cards:[mk(14,1),mk(15,1),mk(3,2),mk(4,1),mk(5,1)] };
  const L = 8;
  B.advise({
    myHand:H, mySeat:0, last, lastPlayer:1, partnerSeat:2, level:L,
    counts:[12,10,10,12], totalLeft:44, log:createMatchLog(0,L),
    mem:createMemory(L,0,H), seen:[], passes:[], endgame:null,
  });
  const s = B.__dbg.last.scored.find(x => x.p.t === 'shunzi' && x.p.high === 8);
  if (!s) throw new Error('45678 顺子候选缺失');
  // parts 是 [{k,d},...] 数组；fix85 后刚够压罚分应为 -6（裸8-裸5-1=2 → -2*3）
  const parts = s.parts || [];
  const hasOldPenalty = parts.some(x => x.k === 'misc' && x.d === -30);
  const hasNewPenalty = parts.some(x => x.k === 'misc' && x.d === -6);
  if (hasOldPenalty) throw new Error('仍残留 -30 的二次提档罚分');
  if (!hasNewPenalty) throw new Error(`未见 -6 罚分项：${JSON.stringify(parts)}`);
});

/* ── S5：partner 记忆——打8搭档出45678不再被记成级牌大牌(16) ── */
check('S5 搭档记忆：顺子级牌下放，biggestValue 不虚高', () => {
  const mem = createMemory(8, 0, []);
  const combo = { t:'shunzi', high:8, cards:[mk(4,0),mk(5,0),mk(6,0),mk(7,0),mk(8,0)] };
  const v = C.comboRankValue(combo, mem.level);
  if (v !== 8) throw new Error(`搭档45678牌力=${v}，下放后应=8（旧版虚高16）`);
});

/* ── S6：源码锁——core 顺牌分支返回裸 high ── */
check('S6 源码锁：comboRankValue 顺牌分支返回裸high', () => {
  const src = readFileSync(new URL('../guandan-core.js', import.meta.url), 'utf8');
  if (!/c\.t === 'shunzi' \|\| c\.t === 'liandui' \|\| c\.t === 'gangban' \|\| c\.t === 'tonghua'/.test(src))
    throw new Error('core 顺牌下放分支缺失');
  if (!/\n\s*return c\.high;/.test(src))
    throw new Error('顺牌未返回裸 high');
});

console.log(`结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
