/* probe-v117（2026-12-26，fix117 · 用户三图反馈「一定不能出三张啊，出钢板不就好了」
 *   + 「为什么不出J，左手ai当时出的7，是为了确保拿到牌权吗」+ 代码深审）
 *
 * 图1/图2：打2（lv=15），17 张 = 999 + 10♣10♠10♥（钢板 9-10）+ A♣ 2♣ 3♠ 4♦ 5♣
 *   K♥K♠ Q♣Q♠ J♣ 6♥；两家已走完、对手剩 3 张 → alive=2 && total=20，触发残局回调。
 *   旧 endgameAdvice 的 sc 只看"这手/剩牌能不能被对手压"，不看手数与最佳组牌，
 *   把现成钢板 9-10 拆成三个9；samples=20 完全确定性却写"100% 的抽样里这是首选/
 *   模拟了很多遍"，文案不实。修复：>8 张不进两手残局贪心，退回教练全量打分
 *   （G1–G9 + 手数/最佳组牌）；文案去掉假抽样百分比。
 * 图3：跟左手AI单7，对家只剩 3 张、王已出完。旧 lvTopSingle 无条件 +50，
 *   拿全场最大单牌（级牌2）把下家对手与对家一并顶死，与同屏"第一优先级是把牌权
 *   喂给他"自相矛盾。左手出 7 是甩小牌/给对家递窗口，不是抢牌权。
 *   修复：partnerWindowBlock 硬否决顶级单，出最小够压的普通单（J）留级牌收牌权。
 * 深审：guandan-archive.recomputeAdvice 在 free 时把 snap.last（我自己的上一手）
 *   传进残局穷举与脑引擎，与实时 teach() 的 free ? null : last 口径不符。
 *
 * 用法：node test/probe-v117.mjs
 */
import { readFileSync } from 'node:fs';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import * as T from '../guandan-teach.js';
import { arrangeHand } from '../coach/arrange.js';
import { createMemory } from '../guandan-partner.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const LV = 15;
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
const build = (hand, counts, last = null, lastPlayer = -1, seen = null) => ({
  myHand: hand, mySeat: 0, partnerSeat: 2, last, lastPlayer,
  counts, totalLeft: counts.reduce((a, b) => a + b, 0),
  log: noLog, mem: createMemory(LV, 0, hand),
  seen: seen || new Array(196).fill(0), level: LV, passes: [],
});
const kingsOut = () => {
  const s = new Array(196).fill(0);
  for (const su of [4, 5]) for (let d = 0; d < 2; d++) s[mk(17, su, d)] = 1;
  return s;
};
const item = (fn) => (B.__dbg.last?.scored || []).find(fn);

/* ── 图1/图2：17 张，钢板 9-10 不许拆成三个9 ── */
const handA = [
  mk(9,0), mk(9,2), mk(9,3), mk(10,3), mk(10,0), mk(10,1),
  mk(14,3), mk(15,3), mk(3,0), mk(4,2), mk(5,3),
  mk(13,1), mk(13,0), mk(12,3), mk(12,0), mk(11,3), mk(6,1),
];
const opp3 = [mk(15,1), mk(15,2), mk(15,0)];   // 对手 3 张含级牌2（可压三个9）

check('ITEM-L1 17 张不进两手残局贪心（endgameAdvice >8 张返回 null）', () => {
  const adv = T.endgameAdvice({ me: 0, hands: [handA, opp3, [], []], turn: 0, last: null }, LV, 12);
  if (adv !== null) throw new Error(`17 张仍被残局贪心接管：${C.comboText(adv.combo, LV)}`);
});

check('ITEM-L8 大牌残局回调容忍 endgameAdvice 返回 null（不抛异常）', () => {
  const hook = T.makeEndgameHook({ hand: handA, hands: [handA, opp3, [], []],
    seen: new Array(196).fill(0), counts: [17, 3, 0, 0], last: null, level: LV });
  const r = hook();
  if (r && r.combo && r.combo.t === 'triple' && r.combo.rank === 9) {
    throw new Error('残局回调仍把钢板拆成三个9');
  }
});

check('ITEM-L2 图1/图2 首选整组（6→5）且钢板 9-10 不拆成三个9', () => {
  const r = B.advise(build(handA, [17, 3, 0, 0]));
  if (!r.combo || r.combo.t === 'triple' || r.combo.t === 'trio2') {
    throw new Error(`把钢板拆成了 ${r.combo ? C.comboText(r.combo, LV) : 'PASS'}`);
  }
  const pick = item(x => x.p === r.combo);
  if (!pick || !pick.facts.some(f => f.k === 'whole') || pick.after !== 5) {
    throw new Error(`首选不是 6→5 的现成整组：${C.comboText(r.combo, LV)}`);
  }
  const gangban = [mk(9,0), mk(9,2), mk(9,3), mk(10,3), mk(10,0), mk(10,1)];
  const rest = handA.filter(c => !r.combo.cards.includes(c));
  if (!r.combo.cards.every(c => gangban.includes(c))) {
    const gs = arrangeHand(rest, LV).groups;
    if (!gs.some(g => g.kind === 'gangban' && g.cards.length === 6
        && g.cards.every(c => gangban.includes(c)))) {
      throw new Error(`出完 ${C.comboText(r.combo, LV)} 后钢板 9-10 已散架`);
    }
  }
  const trio9 = item(x => x.p.t === 'triple' && x.p.rank === 9);
  if (trio9 && trio9.s >= pick.s) throw new Error('三个9 分数不亚于首选整组');
  if (r.text.includes('100% 的抽样') || r.text.includes('模拟了很多遍')) {
    throw new Error('仍出现假抽样文案');
  }
});

check('ITEM-L3 真残局（≤8 张）仍正常搜索，文案诚实无假抽样', () => {
  const H = [mk(14,0), mk(14,1), mk(13,0), mk(13,1)];
  const O1 = [mk(8,0), mk(8,1), mk(8,2), mk(8,3)];
  const a1 = T.endgameAdvice({ me: 0, hands: [H, O1, [], []], turn: 0, last: null }, LV, 12);
  if (!a1?.combo) throw new Error('真残局未给推荐');
  if (a1.text.includes('接不住')) throw new Error('对手握炸弹仍误报接不住');
  if (!a1.text.includes('可能压得住')) throw new Error('未如实提示可能压得住');
  if (/100% 的抽样|模拟了很多遍/.test(a1.text)) throw new Error('真残局文案仍有假抽样');
  const O2 = [mk(4,0), mk(4,1), mk(5,0), mk(5,1)];
  const a2 = T.endgameAdvice({ me: 0, hands: [H, O2, [], []], turn: 0, last: null }, LV, 12);
  if (!a2?.text.includes('接不住')) throw new Error('对手确实压不住却没说接不住');
});

/* ── 图3：跟左手AI单7，对家剩3张，出 J 而非级牌2 ── */
const handC = [mk(11,3), mk(15,3),
  mk(4,0), mk(4,1), mk(4,2), mk(4,3), mk(6,0), mk(6,1), mk(6,2), mk(6,3)];
const last7 = { t: 'single', rank: 7, cards: [mk(7, 0)] };
const seenKings = kingsOut();

check('ITEM-L4 对家剩3张、跟单7：出 J 最小够压，级牌2 带 partnerWindowBlock', () => {
  const r = B.advise(build(handC, [10, 6, 3, 5], last7, 3, seenKings));
  if (!r.combo || r.combo.t !== 'single' || C.rankOf(r.combo.cards[0]) !== 11) {
    throw new Error(`出了 ${r.combo ? C.comboText(r.combo, LV) : 'PASS'}`);
  }
  const lv = item(x => (x.facts || []).some(f => f.k === 'partnerWindowBlock'));
  if (!lv || lv.keep !== false) throw new Error('顶级单未被 partnerWindowBlock 剪枝');
  const j = item(x => (x.facts || []).some(f => f.k === 'partnerWindowKeep'));
  if (!j || j.p !== r.combo) throw new Error('选中项未挂 partnerWindowKeep 账');
  if (!r.text.includes('对家只剩 3 张') || !r.text.includes('不挡对家')) {
    throw new Error('文案未交代不挡对家的理由');
  }
});

check('ITEM-L5 对家已走完时不误伤：级牌2 仍可拿牌权', () => {
  const r = B.advise(build(handC, [10, 6, 0, 5], last7, 3, seenKings));
  if (!r.combo || r.combo.t !== 'single' || C.rankOf(r.combo.cards[0]) !== LV) {
    throw new Error(`出了 ${r.combo ? C.comboText(r.combo, LV) : 'PASS'}`);
  }
  const lv = item(x => (x.facts || []).some(f => f.k === 'partnerWindowBlock'));
  if (lv) throw new Error('对家已走完仍误触发 partnerWindowBlock');
});

check('ITEM-L6 存档重算 free 口径与实时一致（snap.lastPlayer===0 时 last 置 null）', () => {
  const arc = readFileSync('guandan-archive.js', 'utf8');
  if (!arc.includes('const free0 = !snap.last || snap.lastPlayer === 0;')
      || !arc.includes('const last0 = free0 ? null : snap.last;')) {
    throw new Error('recomputeAdvice 未统一 free 口径');
  }
  if (!arc.includes('last: last0, lastPlayer: snap.lastPlayer')) {
    throw new Error('brainAdvise 仍传原始 snap.last');
  }
});

check('ITEM-L7 决策证书类目与源码 LF 换行', () => {
  const cert = readFileSync('test/test-certificate.mjs', 'utf8');
  if (!cert.includes("'partnerWindowBlock'")) throw new Error('证书 KNOWN 缺 partnerWindowBlock');
  for (const f of ['guandan-teach.js', 'guandan-archive.js', 'coach/brain.js', 'coach/explain.js']) {
    const cr = readFileSync(f, 'utf8').replace(/\n/g, '').split('').filter(c => c === '\r').length;
    if (cr) throw new Error(`${f} 含 ${cr} 个 CR`);
  }
});

console.log(`\nprobe-v117：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
