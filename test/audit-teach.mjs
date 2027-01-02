/** audit-teach.mjs —— 教学一致性审计：AI 实际打法 vs 口诀（教练方向）
 * 思路：把案例库里的硬口诀做成可机检判据，跑 N 局自对弈，逐手判定
 * 「该口诀适用时 AI 有没有照做」，输出逐条遵守率——不一致的要么改打法、要么改文案。
 * 判据（全部从回放快照独立复算，不读 AI 内部状态）：
 *   R1 喂头游领单：对家剩 1~2 张、我自由领出 → 应领单张
 *   R2 六必治：对手（报牌 ≤6 张）领的牌我能压 → 必须管
 *   R3 让牌：对家（剩 >2 张）领的牌我能压 → 应让（过）
 *   R4 不抢快走完：对家剩 ≤2 张领的牌我能压 → 必须让
 *   R5 情况不明对子先行：首轮自由领出且手牌 ≥22 张 → 统计领对率（信息项）
 * 用法：node test/audit-teach.mjs [局数=300]
 */
import { GuandanGame } from '../guandan-game.js';
import { legalPlays, rankOf } from '../guandan-core.js';
import { createAI } from '../guandan-ai.js';

const N = Number(process.argv[2]) || 300;
const wait = (ms) => new Promise(r => setTimeout(r, ms));

function audit(tl) {
  // 每家判据计数：{occasions, ok}
  const R = {
    R1: { occasions: 0, ok: 0 }, R2: { occasions: 0, ok: 0 },
    R3: { occasions: 0, ok: 0 }, R4: { occasions: 0, ok: 0 },
    R5: { occasions: 0, ok: 0 },
  };
  let lastPlay = null;        // 桌上最近出牌步（含快照）
  let passed = new Set();
  let firstLeadOfRound = true;    // renew/开局后的第一手自由领出
  const close = () => { lastPlay = null; passed.clear(); firstLeadOfRound = false; };
  for (const s of tl) {
    if (s.kind === 'renew') { close(); firstLeadOfRound = true; continue; }
    if (s.kind === 'play') {
      const seat = s.seat, partner = (seat + 2) % 4;
      const free = !lastPlay;
      if (free) {
        // R1：对家剩 1~2 张自由领出 → 应领单（fix147：敌方任一家也剩 ≤2 时豁免——
        // 顶最大防对手冲游优先于喂牌，两教义冲突时按防敌优先；
        // 手上没有自然散单（任一 rank 恰剩 1 张）也豁免——没单张领不了单，口诀是教人的）
        const pRest = s.rest[partner];
        const enemyRests = [0, 1, 2, 3].filter(x => x % 2 !== seat % 2).map(x => s.rest[x]).filter(v => v > 0);
        const cnt147 = {};
        for (const c of s.hands[seat]) {
          const r = rankOf(c);
          cnt147[r] = (cnt147[r] || 0) + 1;
        }
        const hasLooseSingle = Object.entries(cnt147).some(([r, v]) => v === 1 && Number(r) <= 14);
        if (pRest > 0 && pRest <= 2 && s.hands[seat].length > s.cards.length
            && (!enemyRests.length || Math.min(...enemyRests) > 2) && hasLooseSingle) {
          R.R1.occasions++;
          if (s.combo.t === 'single') R.R1.ok++;
        }
        // R5：首轮自由领出手牌 ≥22（信息项：领对率）
        if (firstLeadOfRound && s.hands[seat].length >= 22) {
          R.R5.occasions++;
          if (s.combo.t === 'pair') R.R5.ok++;
        }
      } else {
        const leader = lastPlay.seat;
        const canBeat = legalPlays(s.hands[seat], lastPlay.combo, null).length > 0;
        if (canBeat) {
          if (leader % 2 === seat % 2) {
            // R3/R4：对家领牌我能压，出牌=违反（让牌口径），pass 步补遵守
            if (s.rest[leader] <= 2) R.R4.occasions++;
            else R.R3.occasions++;
          } else if (s.rest[leader] <= 6) {
            R.R2.occasions++;                     // 六必治：出牌=管=遵守
            R.R2.ok++;
          }
        }
      }
      lastPlay = s; passed.clear();
    } else if (s.kind === 'pass') {
      if (lastPlay) {
        const seat = s.seat, leader = lastPlay.seat;
        const canBeat = legalPlays(s.hands[seat], lastPlay.combo, null).length > 0;
        if (canBeat) {
          if (leader % 2 === seat % 2) {
            if (s.rest[leader] <= 2) { R.R4.occasions++; R.R4.ok++; }
            else { R.R3.occasions++; R.R3.ok++; }
          } else if (s.rest[leader] <= 6) {
            R.R2.occasions++;                     // 六必治：pass 即违反
          }
        }
        passed.add(seat);
      }
    } else continue;
    if (lastPlay) {
      const alive = [0, 1, 2, 3].filter(x => s.rest[x] > 0);
      const others = alive.filter(x => x !== lastPlay.seat);
      if (others.length === 0 || others.every(x => passed.has(x))) close();
    }
  }
  return R;
}

const agg = {};
for (const k of Object.keys({ R1: 1, R2: 1, R3: 1, R4: 1, R5: 1 })) agg[k] = { occasions: 0, ok: 0 };
let games = 0, stuck = 0;
const t0 = Date.now();
for (let n = 0; n < N; n++) {
  const g = new GuandanGame({
    levelIdx: n % 4, auto: true, autoMs: 0, aiSeat0: true, skill: 'master',
    aiFactory: (seat, lv, sk) => createAI(seat, lv, sk),
    seed: 900000 + n,
  });
  let i = 0;
  for (; i < 3000 && g.phase !== '本局结束'; i++) await wait(2);
  if (g.phase !== '本局结束') { stuck++; continue; }
  games++;
  const R = audit(g.replay);
  for (const k of Object.keys(agg)) { agg[k].occasions += R[k].occasions; agg[k].ok += R[k].ok; }
  if (n % 40 === 39) console.log(`  ...${n + 1} 局，${((Date.now() - t0) / 1000).toFixed(0)}s`);
}
const pct = (a, b) => b ? (a / b * 100).toFixed(1) + '%' : '样本不足';
console.log(`\n══ 教学一致性审计（${games} 局，卡死 ${stuck}）══`);
console.log(`R1 喂头游领单（对家剩1~2领出应领单）  ：适用 ${agg.R1.occasions} 次，遵守 ${pct(agg.R1.ok, agg.R1.occasions)}`);
console.log(`R2 六必治（对手≤6张领牌我能压必管）  ：适用 ${agg.R2.occasions} 次，遵守 ${pct(agg.R2.ok, agg.R2.occasions)}`);
console.log(`R3 让牌（对家>2张领牌我能压应让）    ：适用 ${agg.R3.occasions} 次，遵守 ${pct(agg.R3.ok, agg.R3.occasions)}`);
console.log(`R4 不抢快走完（对家≤2张领牌必须让）  ：适用 ${agg.R4.occasions} 次，遵守 ${pct(agg.R4.ok, agg.R4.occasions)}`);
console.log(`R5 对子先行（首轮自由领出领对率·信息）：样本 ${agg.R5.occasions} 次，领对 ${pct(agg.R5.ok, agg.R5.occasions)}`);
console.log('\n口径说明：R2/R3/R4/R5 为「适用即判」，违反=能压却做出相反动作；喂牌/让牌冲突场景（如我也快走完）未豁免，遵守率天然有下限。');
console.log('R1 已豁免：敌方任一家也剩≤2（防敌优先）/ 手上无自然散单（领不了单）——fix147。');
console.log('R2 归因（fix147）：≤5 已禁过、便宜跟牌（零拆结构+非火力）pass 重罚 -30；剩余违反集中在贵跟（拆结构/烧大牌，fix104 实证强跟掉强度）与手握炸弹不许过之外的贵跟场景——属战略保留，85% 目标应按「廉价场景必治」理解。');
