/**
 * coach/brain.js —— 教练大脑：把"规则建议"和"搭档打法"合成一条建议
 * ---------------------------------------------------------------
 * 步骤：
 * ⓪ 攻守定位：先算我自己的牌力，定"我是主攻还是助攻"——主攻时目标是自己走完，
 *    不能为了对家舒服而降速（这是本版最重要的修正）
 * ① 规则层给每个合法出牌打分（手数下降、牌权、炸弹纪律、别喂下家）
 * ② 搭档层找一个"喂牌窗口"：我出得起、搭档接得住、我不心疼（仅助攻/中牌时启用）
 * ③ 残局层：按"对手剩几张"套残局表（对手 1 张禁单、2 张禁对…）
 * ④ 合成：窗口不亏就优先窗口；否则跟规则层；压搭档必须过 shouldYield
 */
import { legalPlays, canBeat, comboText, comboRankValue, rankOf, suitOf, isJoker, isWildCard, estimateHands, orderOfRank, RANK_NAME } from '../guandan-core.js';
import { minHands, deadRanks, rn } from '../guandan-teach.js';
import { explainDecision, headlineOf, typeCn } from './explain.js';
import { tipTag } from './tips.js';   // fix42：手写 story 路径也要挂技巧页引用
import { readPartner, buildWindow, shouldYield, shapeCn } from '../guandan-partner.js';
import { brokeWhat, structuralHit } from './hand-view.js';
import { arrangeHand } from './arrange.js';
import { analyzeGuard, splitHard, looseUsed, clearLooseValue } from './protect.js';
import { handPower, decideRoles, endgameAdjust, endgameRule, isPartnerHardPlay, whyNotBeatPartner, natRunUsage, wildLockedByTonghua, tonghuaAssets, bombLedger, PARTNER_TABLE } from './tactics.js';
import { outsideCount } from './tracker.js';
import { lookahead } from './lookahead.js';
import { raceState, forecastPlay } from './forecast.js';
import { polishZeroCards, polishZeroIn } from './zero-text.js';

const TIER = (c) => c.t === 'saturn' ? 5 : c.t === 'bomb' ? (c.len >= 6 ? 4 : c.len === 5 ? 2 : 1) : c.t === 'tonghua' ? 3 : 0;
const isBoom = (c) => TIER(c) > 0;
const rankVal = (c, lv) => (c.t === 'bomb' || c.t === 'tonghua') ? (c.rank ?? c.high ?? 0) + 20 : (c.t === 'saturn' ? 999 : (c.rank ?? c.high ?? c.trio ?? 0));
const fmt = (c, lv) => c ? comboText(c, lv) : '不出';
/** 比较序：2 最小(2)、级牌 16、小王 17、大王 18 */
const ordOf = (c, lv) => isJoker(c) ? (suitOf(c) === 5 ? 18 : 17) : orderOfRank(rankOf(c), lv);

/** 诊断出口：最近一次决策的完整打分（只给 test/probe-*.mjs 用，业务代码不读） */
export const __dbg = { last: null, remainTopLabel: null };   // 诊断用（test/probe-*.mjs）

/** 我出完这手，手里还有没有能压回同级或更大的牌 */
function canGetBack(myHand, play, lv) {
  const rest = myHand.filter(x => !play.cards.includes(x));
  return legalPlays(rest, play, lv).some(p => TIER(p) === TIER(play) && canBeat(p, play, lv));
}

/** 2026-11-17（用户截图"该推荐级牌而不是小王"）：手里是否还握着能压住这手
 * 出牌的更大的牌——握着时，这张打出去就算被反压，下一手也能抢回来，
 * "外面还有几张能压"的风险就不再是白烧大牌。只对单张有意义（对子/三张会高估）。 */
function protectedByHand(rest, play, lv) {
  if (play.t !== 'single' || !play.cards.length) return false;
  const r = ordOf(play.cards[0], lv);
  return rest.some(c => ordOf(c, lv) > r);
}

/** 剩牌是否全是"硬牌"（炸弹/同花顺/天王、王/级牌的单张或对子、癞子）——
 *  全是硬牌 = 头游基本稳了，牌权可以拿来帮对家拿二游（2026-11-17 用户配合原则：
 *  "手上剩的都是炸弹/同花顺随时能赢时，帮对家压住左右手AI，双上比单冲头游更好"）。 */
function allHardRest(rest, lv) {
  if (!rest.length) return true;
  if (rest.length > 12) return false;
  try {
    const gs = arrangeHand(rest, lv).groups;
    return gs.every(g => ['tonghua', 'bomb', 'saturn', 'wild'].includes(g.kind)
      || ((g.kind === 'single' || g.kind === 'pair')
        && g.cards.every(c => isJoker(c) || rankOf(c) === lv)));
  } catch { return false; }
}

/* fix50-B（2026-11-27，用户"更稳是因为有打有收，单牌6没法收而三带二有三个K收"）：
 * 出完这手之后，手里还有什么能"收"（夺回牌权）的大资产——三张 K/级牌、
 * 大王、对级牌/对A。altLine 解释"为什么更稳"时要把它讲出来，不能只说更稳。 */
function recapAsset(rest, lv) {   // fix57-D：导出供探针验证（见文件尾 export）
  const hasBJ = rest.some(c => isJoker(c) && suitOf(c) === 5);
  const cnt = new Map();
  for (const c of rest) {
    if (isJoker(c) || isWildCard(c, lv)) continue;
    cnt.set(rankOf(c), (cnt.get(rankOf(c)) || 0) + 1);
  }
  let trioBig = null, bombBig = null;
  for (const [r, k] of cnt) {
    if (k >= 4 && (bombBig === null || orderOfRank(r, lv) > orderOfRank(bombBig, lv))) bombBig = r;
    if (k >= 3 && k < 4 && orderOfRank(r, lv) >= 13
      && (trioBig === null || orderOfRank(r, lv) > orderOfRank(trioBig, lv))) trioBig = r;
  }
  /* fix57-D（2026-12-01，用户截图"不是AAA收而是用炸弹收，A也有4个不是三个，
   * 这个bug复现过几次"）：同点 ≥4 张是整炸，altLine 的"手里还有什么能收"
   * 必须按炸弹报——把 4 张 A 说成"三个A能收"，玩家照着数发现少一张，
   * 整条推理链的可信度就塌了。 */
  if (bombBig !== null) return `炸弹${rn(bombBig, lv)}`;
  if (trioBig !== null) return `三个${rn(trioBig, lv)}`;
  if (hasBJ) return '大王';
  if ((cnt.get(lv) || 0) >= 2) return '对级牌';
  if ((cnt.get(14) || 0) >= 2) return '对A';
  return null;
}

/** 外面（不含我）还剩几张能压住 combo 的"同级更大"牌——只按已出的牌估，说"我看到的牌里" */
export function unseenBeaterCount(combo, myHand, seen, lv) {
  // seen: 按牌 id 索引的计数数组（guandan-game.this.seen）
  const t = combo.t;
  /* fix68（报告 §8.3）：fix67 实测过——只带 cards、漏了 rank 的手搓 combo
   * 会让 rankVal 回落成 0，orderOfRank(0) 算出 84 这种荒唐值，而且不报错。
   * 这里按牌面把 rank 补回来；业务调用一律传 legalPlays 的完整 combo，
   * 这条只兜底测试/诊断里手搓的对象，不再静默算错。 */
  const fixed = (t === 'single' || t === 'pair' || t === 'triple' || t === 'bomb')
    && !Number.isFinite(combo.rank)
    ? { ...combo, rank: rankOf(combo.cards.find(c => !isJoker(c)) ?? combo.cards[0]) }
    : combo;
  const seenCount = (pred) => seen.reduce((n, cnt, c) => n + (cnt && pred(c) ? 1 : 0), 0);
  // 比较序（2026-11-11 修正）：用 orderOfRank 统一口径——2 最小(2)、级牌 16、小王 17、大王 18。
  // 旧写法把 2(rankOf=15) 当成 15 级、比 A 还大，导致"外面还有大牌"计数虚高。
  const ordOf = (c) => isJoker(c) ? (suitOf(c) === 5 ? 18 : 17) : orderOfRank(rankOf(c), lv);
  /* fix51-F（2026-11-28，用户截图"自由出牌出单4：'4外面没有更大的同类能压它?'"）：
   * 单张能被任何更大的单张压——A/K/Q…2、王都行。旧口径只数级牌+王
   * （totalBigger=12 张封顶），单4 的候选完全不算普通大牌，nb 一旦归零
   * 就宣称"外面没有更大的同类"。单张改按"未见更大单张总数"精确计。 */
  const totalBigger = (r, isSingle) => {
    let n = 0;
    if (isSingle) {
      for (let rr = 3; rr <= 15; rr++) if (orderOfRank(rr, lv) > r) n += 8;
      /* fix52-C（2026-11-29，v49 回归）：双王 +4 只对"不是大王"的候选成立——
       * 大王自己是全场最大，没有任何单张能压它，旧写法给大王单张算出 nb=4，
       * 直接触发 bigRisky"白烧大牌"劝不要（跟单A 该推大王压的实例）。 */
      /* fix53（2026-11-29，用户截图"不理解这里不出小王"）：王要按位分档——
       * 小王候选（r=17）能压它的只有大王×2，旧写法一律 +4（大王2+小王2），
       * 小王自己被算成"能压小王的牌"：截图局里 2 张大王都已出完，nb 本该
       * 归零（小王上去稳拿牌权），却算出 nb=2 触发 bigRisky 劝"不要"。 */
      return n + (r < 17 ? 2 : 0)   // 小王（两副各 1 张）
           + (r < 18 ? 2 : 0);     // 大王
    }
    if (r < 16) n += 8;   // 级牌（两副 8 张）
    if (r < 17) n += 2;   // 小王
    if (r < 18) n += 2;   // 大王
    return n;
  };

  if (t === 'saturn') return 0;
  if (t === 'bomb' || t === 'tonghua') {
    // 保守：A/级牌/王只要还有没见的，就当"可能有人能压"
    const remain = (r) => {
      const mine = myHand.filter(c => !isJoker(c) && rankOf(c) === r).length;
      const out = seenCount(c => !isJoker(c) && rankOf(c) === r);
      return Math.max(0, 8 - mine - out);
    };
    const jkRemain = () => {
      const mine = myHand.filter(isJoker).length;
      const out = seenCount(isJoker);
      return Math.max(0, 4 - mine - out);
    };
    return (remain(14) + remain(lv) + jkRemain()) > 0 ? 1 : 0;
  }
  /* 2026-11-17 修（用户截图"外面还有 7 张能压"虚高）：r 必须换成比较序
   * （orderOfRank：级牌 16、小王 17、大王 18）——旧写法直接用 rankVal
   * （级牌 rank=15），totalBigger(15) 把 8 张级牌全算成"比级牌大"，
   * 单张级牌的 nb 从 4（只剩王能压）虚高到 8，直接驱动"拆2炸弹夺牌权"
   * 这类坏建议。王按 isJoker 单列（rankVal 给的是 4/5，不是 17/18）。 */
  const r = combo.cards.length === 1 && isJoker(combo.cards[0])
    ? (suitOf(combo.cards[0]) === 5 ? 18 : 17)
    : orderOfRank(rankVal(fixed, lv), lv);
  /* fix50-D（2026-11-27，用户截图"为什么对A可以稳住这一轮呢，级牌和大王
   * 外面还多着呢"）：对子的反压口径要按"对"算——能压对A 的只有更大的对子
   * （对K/对2/对级牌/对王）和炸弹；单张王、单张级牌压不了对子。旧写法把
   * 级牌+王 12 张全算成"能压"，对单张是对的，对对子完全失真。按"外面
   * 还可能组出几门更大的对子"数：某点数未见 ≥2 张即可能成对。 */
  if (t === 'pair') {
    let n = 0;
    for (let rr = 3; rr <= 15; rr++) {
      if (rr === lv) continue;   // fix138: 级牌由下方单独段计，避免 rr=lv 被循环和 if(r<16) 重复算一次
      if (orderOfRank(rr, lv) <= r) continue;
      const mine = myHand.filter(c => !isJoker(c) && rankOf(c) === rr).length;
      const out = seenCount(c => !isJoker(c) && rankOf(c) === rr);
      if (Math.max(0, 8 - mine - out) >= 2) n++;
    }
    if (r < 16) {
      const mineLv = myHand.filter(c => !isJoker(c) && rankOf(c) === lv).length;
      const outLv = seenCount(c => !isJoker(c) && rankOf(c) === lv);
      if (Math.max(0, 8 - mineLv - outLv) >= 2) n++;
    }
    if (r < 17 && Math.max(0, 2 - myHand.filter(c => isJoker(c) && suitOf(c) === 4).length
      - seenCount(c => isJoker(c) && suitOf(c) === 4)) >= 2) n++;
    if (r < 18 && Math.max(0, 2 - myHand.filter(c => isJoker(c) && suitOf(c) === 5).length
      - seenCount(c => isJoker(c) && suitOf(c) === 5)) >= 2) n++;
    return n;
  }
  /* fix71-F（2026-12-07，img2"这里出QQQ是不是更稳，能压QQQ的更少吧"）：三张/
   * 三带二旧口径走 totalBigger 的"单张"分支再减 mineBigger——我手上有一张 Q
   * 就被当成"外面少一门 QQQ"，算出 QQQ 被压 9 门、999 被压 1 门（完全反了）。
   * 三头能不能被压只看"外面还能组出几门更大的三张"，跟单张数无关。 */
  if (t === 'triple' || t === 'trio2') {
    const trioR = t === 'trio2' ? (combo.trio ?? 0) : (fixed.rank ?? 0);
    const rr0 = orderOfRank(trioR, lv);
    let n = 0;
    for (let rr = 3; rr <= 15; rr++) {
      if (orderOfRank(rr, lv) <= rr0) continue;
      const mine = myHand.filter(c => !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === rr).length;
      const out = seenCount(c => !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === rr);
      if (Math.max(0, 8 - mine - out) >= 3) n++;
    }
    return n;
  }
  const bigger = totalBigger(r, t === 'single');
  const mineBigger = myHand.filter(c => ordOf(c) > r).length;
  const seenBigger = seenCount(c => ordOf(c) > r);
  return Math.max(0, bigger - mineBigger - seenBigger);
}

/**
 * @param ctx { myHand, mySeat, last, lastPlayer, partnerSeat, counts, totalLeft, log, mem, seen, level, endgame }
 * @returns {{ combo:object|null, text:string, reasons:string[], window:object|null, yield:object|null, pass:boolean, altText:string }}
 */
export function advise(ctx) {
  const { myHand, mySeat, last, lastPlayer, partnerSeat, counts = [], totalLeft = 0, log, mem, seen = [], level: lv, passes = [], lastWon = null, tributeCount = 0, tributeToPartner = [] } = ctx;
  /* v100 图4（用户"出单10是因为还贡后知道对家有大王可以收，这个计算没给出"）：
   * 贡牌是规则强制明示的硬信息——对家收到的那张牌确定在他手里，记牌器只记
   * "已出牌"看不到。取其中比较序 ≥A 的（A/级牌/王），作为"对家有确定的大牌
   * 能收牌权"的依据；没有就不臆测。 */
  const partnerTributeBig = (Array.isArray(tributeToPartner) ? tributeToPartner : [])
    .map(c => (Number.isFinite(c) ? c : -1))
    .filter(c => c >= 0 && !isWildCard(c, lv) && orderOfRank(rankOf(c), lv) >= orderOfRank(14, lv))
    .map(c => RANK_NAME[rankOf(c)] ?? (isJoker(c) ? '王' : ''))
    .filter(Boolean);
  const isFree = !last || lastPlayer === mySeat;
  /* fix93（2026-12-14）：牌桌上"我是当前最大"时，调用方会把 last 置 null（领出），
   * 于是引擎看不到"我这轮是靠什么拿到的牌权"。技巧页《炸完不送小单——白炸》
   * 要的正是这一手：炸完领一张小单，等于把炸弹换来的牌权原样还回去。
   * 调用方额外传 lastWon=我拿到牌权的那手（不是炸弹就是普通牌），这里只认炸。 */
  const lastWonBomb = !!lastWon && (lastWon.t === 'bomb' || lastWon.t === 'tonghua' || lastWon.t === 'saturn');
  /* 下家是不是对家：炸完给对家递一张小单是正经配合（送他走牌），不是"白炸"。
   * 座位按活人轮转，不能写死 mySeat+1（有人走完就跳过）。 */
  const nextAliveSeat = [1, 2, 3].map(k => (mySeat + k) % 4).find(s => (counts[s] ?? 27) > 0);
  const feedNextPartner = nextAliveSeat === partnerSeat;
  /* fix94（2026-12-14，用户"把各种掼蛋技巧实现彻底到位"）：进贡状态与"首攻"。
   * 技巧页《双贡局首攻出单张》讲的是双贡局（两次进贡＝双方都是弱势方）首攻
   * 递单张给搭档；老引擎 ctx 里根本没有进贡字段，这条只能是"写着没做"。
   * 首攻判定：四家都还是 27 张（进贡只是换手、不改总数），说明一手都还没出。 */
  const doubleTribute = Number(tributeCount) >= 2;
  const firstLead = isFree && totalLeft >= 108;
  const plays = legalPlays(myHand, isFree ? null : last, lv);
  const coop = [];                    // 本手的"配合对家"细化动作（UI 原样展示）
  /* fix132（2026-12-29，用户「只剩0张这种说法不如说没有了」）：所有对用户
   * 可见的文案字段统一过一遍零张净化——任何模块拼出「只剩 0 张 / 还剩 0 张」
   * 都改说「没有了」，不改任何打分与行为。 */
  const pack = (o) => {
    const out = { coop: coop.map(polishZeroCards), ...o };
    for (const k of ['text', 'story', 'altText', 'headline'])
      if (typeof out[k] === 'string') out[k] = polishZeroCards(out[k]);    if (Array.isArray(out.reasons)) out.reasons = out.reasons.map(polishZeroCards);
    if (out.roles) out.roles = polishZeroIn(out.roles);
    if (out.yield) out.yield = polishZeroIn(out.yield);
    return out;
  };

  /* 读牌（2026-11-11 新增）：对手"不要过"的牌型= 他接不住的那一门。
   * 这是公开信息，不算读心；和 AI 引擎用的是同一套推断。 */
  const passRecs = new Map();
  for (const p of passes || []) {
    if (!p || !p.t) continue;
    if (!passRecs.has(p.seat)) passRecs.set(p.seat, []);
    passRecs.get(p.seat).push(p);
  }
  const oppSeats = [1, 3].filter(s => (counts[s] ?? 27) > 0);
  const cannotBeat = (seat, play) => {
    const recs = passRecs.get(seat);
    if (!recs || !recs.length) return false;
    if (['saturn', 'bomb', 'tonghua'].includes(play.t)) return false;
    const seq = ['shunzi', 'liandui', 'gangban'].includes(play.t);
    /* fix138（2027-01-01）：① 级牌比较走 orderOfRank（裸 rank 在打非2级牌时把级牌当小牌，
     * 对手不要过 A 会被误推成"我的级牌他也接不住"）；② 顺牌比较用 high（passLog fix109
     * 已记 high），旧版读 rank=null 恒 -1 → 只要同型同长就判"接不住"。 */
    const rankOfPlay = (x) => x.t === 'trio2' ? (x.trio ?? -1)
      : seq ? (x.high ?? -1) : (x.rank ?? -1);
    const myRank = rankOfPlay(play);
    const ord = (v) => seq ? v : orderOfRank(v, lv);
    /* fix138：顺子 combo 没有 len 字段（passLog 记 null、play 为 undefined），
     * 旧版 `r.len === play.len` 对顺子恒 false → 顺子"不要过"推断整段失效。 */
    return recs.some(r => r.t === play.t && (!seq || (r.len ?? null) === (play.len ?? null))
      && ord(rankOfPlay(r)) >= ord(myRank));
  };
  const seatCn = (s) => (s === 1 ? '右手AI' : s === 3 ? '左手AI' : s === 2 ? '对家' : '你');
  if (!plays.length) {
    // 没牌可出时也把"攻守定位"给出来——用户需要知道"这手过是对的，因为你这局是助攻"
    const p0 = handPower(myHand, lv);
    const near0 = [1, 3].map(s2 => ({ seat: s2, left: counts[s2] ?? 27 })).filter(o => o.left > 0).sort((a, b) => a.left - b.left)[0];
    const mate0 = counts[partnerSeat] ?? 27;
    const lines = [
      `我先把牌数一遍：你手上 ${myHand.length} 张；${[1, 3].map(s2 => `${{ 1: '右手AI', 3: '左手AI' }[s2]} ${(counts[s2] ?? 27) > 0 ? `${counts[s2] ?? 27} 张` : '没有了'}`).join('、')}${mate0 > 0 ? `，对家 ${mate0} 张` : '，对家已经走完'}。`,
      isFree ? '眼下没有能出的牌型，检查一下牌是不是理错了。' : (lastPlayer === partnerSeat
        ? /* fix57-K（2026-12-01，用户截图"这里不要关键还是因为不要去压对家的牌啊"）：
           * 对家领的牌就算压得过也先不压（慎接对家牌）；这一门还压不过时，
           * 理由要把两层都讲出来，不能只说"压不过"。 */
          `桌上是对家领的${last ? comboText(last, lv) : ''}——对家的牌本来就不该去压${last && TIER(last) > 0 ? '（何况是炸弹/硬牌）' : ''}——配合优先，王和炸留着拦对手，顺水推舟过一张正好。`
        : `桌上这手（${last ? comboText(last, lv) : ''}）你手上哪一种都压不过——这一门你现在是空的，过是对的。`),
      /* fix42：这条手写路径也挂技巧引用（空门过牌＝省着大牌别乱拆） */
      near0 && near0.left <= 3
        ? tipTag(`但${near0.seat === 1 ? '右手AI' : '左手AI'}只剩 ${near0.left} 张，下一轮他领出你要尽力顶住。`, 'endgame-123')
        : tipTag('省下的牌就是后面的本钱，别急着拆大牌。', 'break-never-three'),
    ];
    return pack({ combo: null, pass: true,
      /* fix58-B（2026-12-01，用户截图"对家的炸弹不是压不住的问题而是不该去压"）：
       * 对家领牌且一门压不过时，归因必须是"不该压对家"（配合），不能只说
       * "压不过"（听起来像想压但实力不够）。 */
      text: isFree ? '手上没有能出的牌。'
        : (lastPlayer === partnerSeat
          ? `对家的牌（${last ? comboText(last, lv) : ''}）本来就不该压${last && TIER(last) > 0 ? '——何况是炸弹/硬牌，更没有理由动' : ''}——顺水推舟过一张，王和炸留着拦对手。`
          : `压不过（${last ? comboText(last, lv) : '这手'}太大）——只能过，省下的牌就是后面的本钱。`),
      story: lines, reasons: [], window: null, yield: null, altText: '',
      myPower: p0, roles: { mine: p0.role === 'lead' ? 'lead' : p0.role === 'support' ? 'support' : 'both', text: p0.text } });
  }

  const partner = readPartner(mem, log, partnerSeat);
  /* fix38（2026-11-23，用户截图"跟单4推荐走A而不是散7…它出完你还要多花一手
   * （11 手 vs 9 手）——这怎么算的啊，我看都是从 11 手到 10 手"）：
   * 大手（>14 张）minHands 直接走 estimateHands 贪心粗排——贪心把散 7 排进
   * 顺子（6-7-8-9-10 用了它），抽走散 7 后顺子散架，账面"手数+1"（10→11）；
   * 而最佳组牌里散 7 本来就该直接出（顺子用另一张 7）。出散 A 又被贪心算成
   * -1，于是"出A gain=1"压过"出7"——最小够压原则被粗排噪声顶翻。
   * → 大手统一改用"理牌分解 + 残余精算"口径：before = 一键理牌组数；
   *   after(候选) = 抽走候选后，没被碰的组原样计数、被碰的组只对残余片段
   *   （≤9 张）做精算求和。散张直出必 -1（单调可信），结构内抽牌记真实
   *   重组代价；小手（≤14 张）仍走 minHands 精搜不变。 */
  const bigHand = myHand.length > 14;
  const leadGroups = bigHand ? (arrangeHand(myHand, lv).groups || []) : null;
  const before = bigHand ? leadGroups.length : minHands(myHand, lv, { budget: 20 });
  const myPower = handPower(myHand, lv);
  const guard = analyzeGuard(myHand, lv);        // 硬牌组(炸/同花顺/天王) + 散张，一次算清
  /* fix126：最佳组牌里真正按"三张/三带二的三头"成立的点数。
   * 三张同点（如 QQQ、AAA）里只要有一张被顺子/同花顺/连对/钢板拿走，剩下的
   * 只是对子，不是三头——"能和三个A凑三带二"这类账不能按自然张数硬算。 */
  const bestTrioRanks = new Set();
  for (const g of (guard.groups || [])) {
    if (g.kind !== 'triple' && g.kind !== 'trio2') continue;
    const cnt = new Map();
    for (const c of g.cards) {
      if (isJoker(c) || isWildCard(c, lv)) continue;
      const r = rankOf(c); cnt.set(r, (cnt.get(r) || 0) + 1);
    }
    let bestR = -1, bestN = 0, tie = false;
    for (const [r, n] of cnt) {
      if (n > bestN) { bestR = r; bestN = n; tie = false; }
      else if (n === bestN && n > 0) tie = true;
    }
    if (bestN >= 3 || (g.kind === 'triple' && bestN >= 2 && !tie)) bestTrioRanks.add(bestR);
  }

  /* fix128（2026-12-28，用户"要敢于拆牌，根据最佳组牌来拆，不仅仅是三张的情况"）：
   * 零拆损判据——出这手牌会不会把最佳组牌里的组拆出"新孤张"。
   * 候选碰到的组（被抽走成员的非散张组）的残余成员，若重排后各自仍有
   * 非散张归宿（或者候选整组出走 / 只碰散张 → 残余为空），就没有任何
   * 拆损——这一手敢于出，"拆对/拆三张/拆结构"类罚分全部豁免。
   * 与 fix126 的 trioLocked 相比：trioLocked 只查"剩余张在不在组里"，
   * 查不出"剩余张所在的组被候选抽走了同伴"（三个J出对J剩孤J 仍会误放行）；
   * 这里按"被碰组的残余成员"逐张验归属，正反两个方向都精确。 */
  const noNewOrphans = (cand) => {
    try {
      const damaged = (guard.groups || []).filter(g => g.kind !== 'single' && g.kind !== 'wild'
        && (g.cards || []).some(x => cand.cards.includes(x)));
      const orphans = [];
      for (const g of damaged) for (const x of (g.cards || [])) {
        if (!cand.cards.includes(x)) orphans.push(x);
      }
      if (!orphans.length) return true;
      const rg = arrangeHand(myHand.filter(c => !cand.cards.includes(c)), lv).groups || [];
      /* fix131（2026-12-29，用户"打J没必要啊，你自己也矛盾了，拆了钢板，
       * 让对家继续走单牌就好啊"）：fix128 只验"残余成员各自有归宿"，漏了一类
       * 真拆——从钢板/三连对这种 6 张一次走的整组资产里抽走 1 张，残余
       * JJQQQ 能重排成「对J + 三张Q」，每张都有非散张归宿，可整组已被降级
       * 成两手（1 手→2 手），正是玩家说的"拆了钢板"。整组资产必须整着保住：
       * 被碰的连对/钢板残余成员仍须落在同 kind 的整组里（或残余为空＝候选
       * 整组出走/只碰散张）才算零拆损，否则 keepLiandui −150 硬红线照常生效。 */
      const wholeKept = damaged.filter(g => g.kind === 'liandui' || g.kind === 'gangban')
        .every(g => {
          const rem = (g.cards || []).filter(x => !cand.cards.includes(x));
          return !rem.length || rg.some(g2 => g2.kind === g.kind
            && rem.every(x => (g2.cards || []).includes(x)));
        });
      return wholeKept && orphans.every(o => rg.some(g2 => g2.kind !== 'single' && g2.kind !== 'wild'
        && (g2.cards || []).includes(o)));
    } catch { return false; }
  };

  /* fix57-C（2026-12-01，用户截图"我就剩一张了而且大，还是先拿到头游好——
   * 配合对家是目的，但拿到头游更重要，我不要可能就拿不到头游了-对家也未必
   * 能拿到"）：手上只剩一张、而且是合法出牌时，打出去立刻走完＝当场头游。
   * 这是全场最大的收益，压谁的牌都不算抢节奏（对家也一样——你上游他接牌权
   * 是双上，赢更大）。让牌/喂牌/慎接对家牌的所有规则在这一手面前全部让位。 */
  if (myHand.length === 1 && plays.length) {
    const lastCard = plays[0];
    const near1 = [1, 3].map(s2 => ({ seat: s2, left: counts[s2] ?? 27 })).filter(o => o.left > 0).sort((a, b) => a.left - b.left)[0];
    const st1 = [
      `我先把牌数一遍：你手上就剩这 1 张，${near1 ? `${near1.seat === 1 ? '右手AI' : '左手AI'} 还剩 ${near1.left} 张` : '对手都已走完'}，对家 ${counts[partnerSeat] ?? 27} 张。`,
      tipTag('这张一出手你就走完、当场头游——配合对家是目的，但头游是赢的根基：你先上岸，对家接着争二游，双上最好。', 'order-recapture'),
      lastPlayer === partnerSeat
        ? '桌上是对家的牌也别客气——你出完就是头游，不是抢他的节奏：他拿到牌权接着走，正好双上。'
        : (near1 && near1.left <= 4
          ? `${near1.seat === 1 ? '右手AI' : '左手AI'} 只剩 ${near1.left} 张，更要抢先走完，慢一步头游就是他的。`
          : ''),
    ];
    return pack({ combo: lastCard, pass: false, window: null, yield: null,
      roles: { mine: 'lead', iShouldLead: true, text: '出完这手就是头游' }, myPower,
      text: `出${fmt(lastCard, lv)}——这张一出手你就走完、当场头游`,
      story: st1.filter(Boolean),
      reasons: ['手上只剩一张：出它立刻头游，压谁都不算抢节奏'],
      altText: '' });
  }

  /* fix58-A（2026-12-01，用户"头游优先——剩下的牌比桌面大，压了即头游，
   * 不要很可能就失去头游机会，这种情况不该建议'不要'"）：fix57-C 只救了
   * 剩一张的情形；推广到任意张数——只要有一手合法出牌能把我手上的牌
   * 一次全部带走，出完当场走完（我方头游/二游，对家已走完就是双上）。
   * 让牌/喂牌/慎接对家牌/清散张的所有规则在这一手面前全部让位。 */
  {
    const finisher = plays.find(p => p.cards.length === myHand.length);
    if (finisher) {
      const near1 = [1, 3].map(s2 => ({ seat: s2, left: counts[s2] ?? 27 })).filter(o => o.left > 0).sort((a, b) => a.left - b.left)[0];
      const alreadyLead = counts[partnerSeat] === 0;
      const st2 = [
        `我先把牌数一遍：你手上剩 ${myHand.length} 张——${comboText(finisher, lv)}一把就能全部带走${near1 && near1.left < 99 ? `，${near1.seat === 1 ? '右手AI' : '左手AI'} 还剩 ${near1.left} 张` : ''}。`,
        tipTag(alreadyLead
          ? '对家已经头游，这手出完你就是二游——直接双上拿下整局，任何让牌/省牌的理由都靠边站。'
          : '这手一出你就走完、当场头游——配合对家是目的，但头游是赢的根基，压谁都不算抢节奏。', 'order-recapture'),
        lastPlayer === partnerSeat
          ? '桌上是对家的牌也别客气——你出完就是头游/双上，不是抢他的节奏。'
          : (near1 && near1.left <= 4 ? `${near1.seat === 1 ? '右手AI' : '左手AI'} 只剩 ${near1.left} 张，更要抢先走完，慢一步头游就是他的。` : ''),
      ];
      return pack({ combo: finisher, pass: false, window: null, yield: null,
        roles: { mine: 'lead', iShouldLead: true, text: '出完这手就走完' }, myPower,
        text: `出${comboText(finisher, lv)}——出完这手你就走完${alreadyLead ? '（双上）' : '（头游）'}`,
        story: st2.filter(Boolean),
        reasons: ['有一手能一次走完全部剩牌：头游优先，必出'],
        altText: '' });
    }
  }

  /* fix41-B（2026-11-23，用户截图"提示出对7非常好，但应该解释是虽然拆了
   * 778899三对，但还有88899三带二的组合"）：拆了结构但有等价重组时，把
   * "剩下的还能组出什么"说出来——玩家要看到这笔账的两边才算得清。 */
  const remainTopLabel = (restCards) => {
    try {
      const pri = { saturn: 9, tonghua: 8, bomb: 7, gangban: 6, liandui: 5, trio2: 4, triple: 3, shunzi: 2, pair: 1 };
      const cnName = { saturn: '天王炸', tonghua: '同花顺', bomb: '炸弹', gangban: '钢板', liandui: '三连对', trio2: '三带二', triple: '三张', shunzi: '顺子', pair: '对子' };
      let best2 = null;
      for (const g2 of (arrangeHand(restCards, lv).groups || [])) {
        if (!g2?.kind || g2.kind === 'single' || g2.kind === 'wild') continue;
        if (!best2 || (pri[g2.kind] || 0) > (pri[best2.kind] || 0)) best2 = g2;
      }
      if (!best2) return '';
      const ranks = [...new Set(best2.cards.map(c => rankOf(c)))].sort((a, b) => a - b).map(r => rn(r, lv)).join('');
      return `${cnName[best2.kind] || best2.kind}（${ranks}）`;
    } catch { return ''; }
  };
  /* 活着的对手才参与"对手剩几张"的判断——0 张 = 已走完，不构成威胁也不该被分析
   * （2026-11-11 修复：有人走完后提示里还出现"对手只剩 0 张：必须顶住"） */
  const liveOppMin = () => {
    const v = [1, 3].map(s2 => counts[s2] ?? 27).filter(x => x > 0);
    return v.length ? Math.min(...v) : 99;
  };
  /** 离走完最近的那个对手（提示里要说出"是谁"，不能只说"对手"） */
  const liveOppNear = () => {
    let best = null;
    for (const s2 of [1, 3]) {
      const left = counts[s2] ?? 27;
      if (left <= 0) continue;
      if (!best || left < best.left) best = { seat: s2, left };
    }
    return best || { seat: null, left: 99 };
  };
  /* fix112（用户截图"出2级牌也可以把左右AI的王逼出来"）：级牌单张跟小单张，
   * 用最低成本逼对手亮出王是赚的交换——尤其手里还有炸/同花顺/王能抢回牌权。
   * 只豁免级牌，不豁免"拿王去跟小单"（那条仍是白烧）。 */
  const forceJokerWorth = (p) => {
    if (!p || p.t !== 'single' || p.cards.length !== 1 || isJoker(p.cards[0])
      || rankOf(p.cards[0]) !== lv) return false;
    if (!last || last.t !== 'single' || orderOfRank(last.rank ?? 0, lv) > 11) return false;
    if (liveOppMin() <= 4) return false;
    return myHand.some(isJoker) || bombLedger(myHand, lv).playable >= 1;
  };

  /* fix57-H（2026-12-01，用户截图"这是收尾阶段了，当然应该尽量出大牌拿牌权
   * ——出对J很危险，出45678再用10JQKA收或者出778899都更合适"）：early 不只
   * 看自己手牌，还要看对手深度——对手有人 ≤8 张时已是收官阶段，"开局小牌
   * 探路"那套（进度分封顶 24、成把组合 -18、领最小探路加分）全部不适用，
   * 此时该整组大走/大牌拿牌权。 */
  const early = myHand.length >= 16 && liveOppMin() > 8;

  /* ⓪ 攻守定位（本版核心修正）：
   *   以前是"对家想当主攻我就让"，导致我自己明明有一手能赢的好牌，还在给对家递牌。
   *   现在先按牌力对比定角色：我牌力强、手数少 → 我主攻；只有我确实弱、或对家快走完了才做助攻。 */
  const roles = (!partner || partner.finished)
    ? { mine: 'lead', iShouldLead: true,
        text: '对家已经走完，这局只剩你自己——能压就压，别再让牌给别人做嫁衣' }
    : decideRoles({
        myPower, myLeft: myHand.length,
        partnerLeft: partner.left, partnerRole: partner.role,
      });

  /* 候选去重：同型同点的不同花色通常等价，只留一个（曾导致开局面 17 秒假死）。
   * 但两副牌里同一个点数有 8 张实体牌，"等价"不等于"一样"——有的在炸弹/同花顺里，
   * 有的在外面散着。以前一律留第一个，于是"手里明明有张闲着的 6，却被按同花顺里
   * 那张 6 算作拆同花顺"，好牌被噪声挡住。现在同键候选保留"最不碰硬牌"的那份。 */
  const hardCards = new Set();
  for (const g of guard.hard) for (const c of g.cards) hardCards.add(c);
  /* v0.16：结构占用牌（顺子/连对/钢板/对子/三张里的实体牌）。
   * 同点数有 8 张实体牌，"散着的那张"和"结构里的那张"价值天差地别——
   * 候选枚举永远取第一张，可能取到结构里的那张，吃"拆结构"罚分。
   * freeVariant 现在按"占用面"换牌：能用散牌就不用结构里的牌。 */
  const busyCards = new Set();
  for (const g of guard.groups) {
    if (g.kind === 'single' || g.kind === 'wild') continue;
    for (const c of g.cards) busyCards.add(c);
  }
  /* 同点数有 8 张实体牌：如果这一手用的是结构里的那张，而手上还有一张
   * 同样点数、散在外面的，就换那张出去——牌型完全一样，代价差一大截。
   * enumerateCombos 只按点数取第一张，永远不会给出这种"换一张实体牌"的变体。 */
  const isWholeGroup = (p) => !!(guard.groups || []).some(g =>
    g.kind === p.t && g.cards.length === p.cards.length && g.cards.every(c => p.cards.includes(c)));
  const freeVariant = (p) => {
    if (p.t === 'tonghua' || p.t === 'saturn') return p;
    /* fix113（2026-12-24，用户图7"明明底下组牌是和红桃7，推荐的又给方块7，
     * 就按底下的组牌走就好了"）：候选本来就是一键理牌的整组时，不许再按
     * "散牌优先"把组里的实体牌换成同点数散牌——牌型点数没变，却把底部
     * 显示的顺子/对子拆了，用户看到的和推荐出的对不上实体牌。 */
    if (isWholeGroup(p)) return p;
    if (!p.cards.some(c => busyCards.has(c))) return p;
    const cards = p.cards.slice();
    let changed = false;
    for (let i = 0; i < cards.length; i++) {
      const c0 = cards[i];
      if (!busyCards.has(c0)) continue;
      /* 只换"普通点数牌"：癞子换掉会改变牌型语义（它可能正充当别的点数），
       * 大小王 rankOf 都是 15，互换后牌型名和实体牌对不上（会出非法建议）。 */
      if (isWildCard(c0, lv) || isJoker(c0)) continue;
      const alt = myHand.find(c => c !== c0 && !cards.includes(c) && !busyCards.has(c)
        && !isWildCard(c, lv) && !isJoker(c) && rankOf(c) === rankOf(c0));
      if (alt) { cards[i] = alt; changed = true; }
    }
    return changed ? { ...p, cards } : p;
  };
  /* v0.20（用户实例：跟对5，手里 J♥ 在红桃同花顺、J♠J♦ 成对，理牌里"对J"
   * 是现成的整组，枚举出的对J却抓了 J♥+J♠，被"拆同花顺"罚分挡掉）：
   * 候选先对齐一键理牌——理牌结果里若有"同型、同张数、同自然点数签名"的现成组，
   * 直接换用理牌那几张实体牌。这是"提示不按一键理牌来"的总根修。 */
  const natSig = (cards) => cards.map(c => (isJoker(c) ? 'j' + suitOf(c) : isWildCard(c, lv) ? 'w' : rankOf(c))).sort().join(',');
  const alignToGroups = (p) => {
    if (!guard.groups || p.t === 'tonghua' || p.t === 'saturn') return null;
    for (const g of guard.groups) {
      if (g.kind !== p.t || g.cards.length !== p.cards.length) continue;
      if (natSig(g.cards) !== natSig(p.cards)) continue;
      if (g.cards.every(c => p.cards.includes(c))) return null;   // 本来就是这组，无需换
      return { ...p, cards: [...g.cards] };
    }
    return null;
  };
  const seenKey = new Map();
  const cands = [];
  for (const raw of plays) {
    const aligned = alignToGroups(raw);
    const p = aligned || freeVariant(raw);
    const k = `${p.t}:${p.rank ?? ''}:${p.high ?? ''}:${p.len ?? ''}:${p.trio ?? ''}:${p.pair ?? ''}:${p.cards.length}`;
    const cost = p.cards.reduce((n, c) => n + (hardCards.has(c) ? 1 : 0), 0);
    const prev = seenKey.get(k);
    if (!prev) { seenKey.set(k, { p, cost }); cands.push(p); continue; }
    if (cost < prev.cost) {
      const i = cands.indexOf(prev.p);
      if (i >= 0) cands[i] = p;
      seenKey.set(k, { p, cost });
    }
  }

  // 残局接管：只剩两家、全场 ≤14 张 → 交给穷举搜索
  if (ctx.endgame) {
    const eg = ctx.endgame(cands, before);
    /* 2026-11-15 修（autoLoop 崩溃实例：残局搜索建议"过牌"时 endgame 回调
     * 返回 null，这里直接读 eg.combo 抛 TypeError）：
     *  - eg 为 null = 残局搜索认为所有出法都会被对手接住、建议先过——
     *    仅在"跟牌"时采纳；自由出牌不允许过，退回常规打分路径。 */
    if (eg) {
      const mate = partner && partner.left > 0 ? `对家 ${partner.left} 张` : '对家已经走完';
      const st = [
        `我先把牌数一遍：你手上 ${myHand.length} 张，最省 ${before} 手走完，${mate}；残局就这么几张，我直接把后面几轮算到底了。`,
        /* fix42：残局搜索路径手写 story 也挂技巧引用——"算最快的一条路"就是手数思维 */
        tipTag(eg.exact
          ? (eg.text || `残局精确穷举：${eg.combo ? comboText(eg.combo, lv) : '先过'}`)
          : (eg.combo
            ? `算下来最快的一条路是 ${comboText(eg.combo, lv)}——${eg.reasons?.[0] || '对手接不住这一手'}。`
            : `算下来没有稳赢的出法：${eg.reasons?.[0] || '先过，等他先表态'}。`), 'hand-count-thinking'),
      ];
      return pack({ ...eg, roles, myPower, story: st });
    }
    if (!isFree) {
      const st = [
        /* fix42：残局先过＝"这手我有把握收回来" */
        tipTag(`残局就这么几张了（我 ${myHand.length}，对手合计还能压住我现在的出法），先过一手，看他先表态——他出的牌大概率我最后一手能接。`, 'order-recapture'),
      ];
      return pack({ combo: null, pass: true, window: null, yield: null, roles, myPower,
        text: st[0], altText: '', story: st, reasons: ['残局搜索：所有出法都大概率被接住，先过更稳'] });
    }
    // 自由出牌：不许过，继续往下走常规打分（cands 里一定有得选）
  }

  // ② 喂牌窗口先算：要保证它的候选一定进入打分集合，否则永远选不中
  //    主攻时只在"对家快走完（≤5 张）"时才考虑递牌——否则喂牌就是给自己降速
  let window = null;
  const feedAllowed = partner && partner.left > 0 && partner.left <= 12
    && (isFree || lastPlayer !== partnerSeat)
    && (roles.mine !== 'lead' || partner.left <= 5);
  if (feedAllowed) {
    window = buildWindow(myHand, partner, mem, isFree ? null : last, myHand);
  }

  /* ②b 配合对家的细化建议：先讲定位（攻还是守），再讲这一手具体怎么做 */
  const oppMin = liveOppMin();
  coop.push(`【定位】${roles.text}`);
  if (partner && partner.left > 0) {
    const shape = shapeCn(partner.strongShape);
    if (roles.mine === 'lead') {
      // 我是主攻：讲怎么赢，不讲话怎么让
      coop.push(`你是主攻：这手的判断标准是"能不能让我自己更快走完"，对家舒服不舒服排在第二位。别为了给他递牌把顺子/炸弹拆了`);
      if (partner.role === 'lead' && partner.left > myHand.length) {
        coop.push('对家也在往前冲：让他冲，但牌权到了你手里就别再交出去——谁上手谁打，别互相客气');
      }
    } else if (roles.mine === 'support') {
      if (partner.left <= 3) {
        coop.push(`对家只剩 ${partner.left} 张：这局唯一目标是让他走完。他出的牌一律不压；他接不住时你上手，出最小的${shape}递给他`);
      } else {
        coop.push(`你负责压对手，压完立刻出${shape}（对家惯用这个型、接得最顺），别跟他抢领出`);
      }
      if (partner.aboutToWin) coop.push('他已经进收尾阶段：你手里的炸别用来抢牌权，只用来拦对手');
    } else {
      coop.push(`双方牌力接近（按记牌粗估）：谁上手谁打，不用刻意让也不用抢；领出优先选${shape}，两边都能接`);
    }
  }
  if (oppMin <= 2) {
    const rule = ruleText(oppMin);
    coop.push(`对手有人只剩 ${oppMin} 张：${rule}`);
  } else if (oppMin <= 5) {
    coop.push(`对手有人剩 ${oppMin} 张：${ruleText(oppMin)}`);
  }
  if (window) coop.push(`这手有喂牌窗口：出${fmt(window.play, lv)}，对家接得住、你几乎不亏`);
  else if (!isFree && lastPlayer === partnerSeat) {
    /* fix148：对家剩 4~6 张在冲时，这句笼统"就别压"会与防截胡教义打架——
     * 他这手不硬、你零拆接得住，就该接住锁牌权（与实战 AI 同口径）。
     * 剩牌数以 ctx.counts 为准（与 fix58-2 / guardRush 同口径）。 */
    const pLeftCoop = counts[partnerSeat] ?? partner.left ?? 27;
    coop.push(pLeftCoop >= 4 && pLeftCoop <= 6 && oppMin > 6
      ? `对家只剩 ${pLeftCoop} 张在冲：他这手不硬、你零拆接得住就接住，把牌权锁给他，别让对手截胡`
      : roles.mine === 'lead'
        ? '桌上是对家的牌，但你正在打主：只要你出完这手能接回来，该压就压，别让节奏停在这里'
        : '桌上是对家的牌：不拆结构、对手也没快走完，就别压，牌权留给他');
  }
  // 手上的"弹药"：留着什么牌给他接
  {
    const byRank = new Map();
    for (const c of myHand) { if (isJoker(c)) continue; const r = rankOf(c); (byRank.get(r) || byRank.set(r, []).get(r)).push(c); }
    /* fix89（2026-12-13）：「小而好喂」必须按比较序判，旧版裸 r<=10：
     * 打6 时级牌对（rank=6）被列成"小对子接口"——它其实是最大对子、喂给对家
     * 是白送牌权；自然 2（rank=15）反被排除，可它才是全场最容易喂出去的那张。
     * orderOfRank：级牌=16 排除、自然 2=2 纳入，与 mx/ordOf 口径统一。 */
    const smallPairs = [...byRank.entries()].filter(([r, l]) => l.length >= 2 && orderOfRank(r, lv) <= 10).map(([r]) => r).sort((a, b) => a - b);
    const smallSingles = [...byRank.entries()].filter(([r, l]) => l.length === 1 && orderOfRank(r, lv) <= 10).map(([r]) => r).sort((a, b) => a - b);
    const nm = (r) => (r === 15 ? '2' : r === 11 ? 'J' : r === 12 ? 'Q' : r === 13 ? 'K' : r === 14 ? 'A' : String(r));
    if (partner && partner.left > 0 && partner.left <= 12) {
      if (partner.strongShape === 'pair' && smallPairs.length)
        coop.push(`你手里的小对子（${smallPairs.slice(0, 3).map(nm).join('、')}）就是他最好的接口，先别急着打掉`);
      else if (partner.strongShape === 'single' && smallSingles.length)
        coop.push(`他吃单张：留着${smallSingles.slice(0, 3).map(nm).join('、')}这几张小的，上手后一张张喂给他`);
      else if (['shunzi', 'liandui'].includes(partner.strongShape))
        coop.push(`他吃${shapeCn(partner.strongShape)}：你手里的连张先别拆，凑成${shapeCn(partner.strongShape)}再喂`);
    }
  }

  // 粗排：用快的内置贪婪估算筛出前 8 个候选（外加喂牌窗口），只对它们做精确手数搜索
  /* fix51-K（2026-11-28，用户截图"可以考虑出KKK啊"）：枚举器总是按固定顺序
   * 取同点数的牌（slice(0,n)）——K 的第一张 ♣K 若被同花顺/炸弹占用，
   * "KKK带对3"这种整组跟法就被判成拆结构拦掉，而"用 ♥K♠K♦K 的变体"
   * 完全不拆任何东西，却从未进入候选池。→ 对被硬组占用的候选生成
   * "同点换花变体"（把占用牌换成同点数散张），让正常打分在两者之间比。 */
  const hardOwned = new Set();
  for (const g2 of (guard.hard || [])) for (const c2 of g2.cards) hardOwned.add(c2);
  const variants = [];
  for (const p of cands) {
    if (p.t !== 'trio2' && p.t !== 'triple' && p.t !== 'pair' && p.t !== 'single') continue;
    if (!p.cards.some(c2 => hardOwned.has(c2))) continue;
    // 逐张尝试把"硬组占用牌"换成同点数、不在任何硬组的替身
    const freeByRank = new Map();
    for (const c2 of myHand) {
      if (isJoker(c2) || isWildCard(c2, lv) || hardOwned.has(c2)) continue;
      const r2 = rankOf(c2);
      if (!freeByRank.has(r2)) freeByRank.set(r2, []);
      freeByRank.get(r2).push(c2);
    }
    let cards2 = [...p.cards];
    const used2 = new Set(cards2);
    let swapped = 0;
    for (let i = 0; i < cards2.length; i++) {
      if (!hardOwned.has(cards2[i])) continue;
      /* fix58-15（2026-12-01，自动对局卡死溯源）：癞子/王在组合里是"当别的点数
       * 用"的——按它的真点数换实体牌会造出非法组合（实例：对12=[Q♥,♥4癞]
       * 被换成 [Q♥,4♣]，_findCombo 直接拒收，autoLoop 出牌被拒后停摆）。
       * 癞子/王一律不参与换牌。 */
      if (isJoker(cards2[i]) || isWildCard(cards2[i], lv)) continue;
      const cands2 = freeByRank.get(rankOf(cards2[i])) || [];
      const sub = cands2.find(c2 => !used2.has(c2));
      if (sub) { cards2[i] = sub; used2.add(sub); used2.delete(p.cards[i]); swapped++; }
    }
    if (swapped && !cands.some(q => q.t === p.t && q.cards.length === cards2.length
        && q.cards.every(c2 => cards2.includes(c2)))) {
      variants.push({ ...p, cards: cards2 });
    }
  }
  cands.push(...variants);

  /* fix58-15 防御网：对子/三张/炸弹候选里"非癞子不同点"= 非法组合（引擎会拒收、
   * autoLoop 停摆）——直接从候选池剔除，不进打分。 */
  for (let i = cands.length - 1; i >= 0; i--) {
    const p = cands[i];
    if (p.t === 'pair' || p.t === 'triple' || p.t === 'bomb') {
      const nats = p.cards.filter(c => !isJoker(c) && !isWildCard(c, lv));
      if (nats.length && new Set(nats.map(c => rankOf(c))).size > 1) cands.splice(i, 1);
    }
  }

  const estAll = estimateHands(myHand, lv);
  const ranked = cands
    .map(p => ({ p, est: estAll - estimateHands(myHand.filter(x => !p.cards.includes(x)), lv) }))
    .sort((a, b) => b.est - a.est);
  const top = ranked.slice(0, 8).map(x => x.p);
  if (window && !top.includes(window.play)) top.push(window.play);
  /* 开局领出：把"最小的一张散牌 / 最小的一对"强制送进精算池（v0.14）。
   * 为什么必须强制：粗排用的是贪婪手数估算，噪声大到"出一张散牌"常常算出 gain 0，
   * 被三带二/连对这类 5~6 张的牌挤出 top 8 —— 于是提示里永远看不到小单张，
   * 可开牌第一手本来就该先清最碍事的散牌（用户反馈"开局不建议出小单张有点怪"）。 */
  if (isFree) {
    /* 注意：同点数的两张牌 id 不一样（两副牌），所以按"比较序"挑，不能按 id 找——
     * 以前按 id 匹配，散牌那张是第二副牌的 8、候选里是另一张 8，就永远匹配不上，
     * 于是小单张根本没进精算池（"开局从不建议小单张"的直接原因）。 */
    const singles = cands.filter(p => p.t === 'single' && !isBoom(p))
      .sort((a, b) => ordOf(a.cards[0], lv) - ordOf(b.cards[0], lv));
    const pairList = cands.filter(p => p.t === 'pair' && !isBoom(p))
      .sort((a, b) => ordOf(a.cards[0], lv) - ordOf(b.cards[0], lv));
    /* fix45-D（2026-11-25，用户截图"没解释为什么没出单牌5"）：进池的单张
     * 先按"不碰硬牌组"优先排序——最小的两张单张常都在同花顺/顺子里
     * （实例：♣3-7 同花顺 + 散5，旧写法进池的单3/单4 全是拆同花顺的，
     * 散5 根本没被算过，"单5有打有收"这条路线永远讲不出来）。 */
    /* fix136（2026-12-31，用户图3"为什么不出更小的单牌6呢"）：进池的单张
     * 排序保持"避开硬牌组 + 由小到大"，另外把【最小的真散张】（guard.loose，
     * 一键理牌分出的孤张）强制送进精算池——旧版 3 个名额被顺子里的
     * 3♠4♠5♣ 占满，手上真正的散单 6♣ 根本没进过精算池，"出最小散单"
     * 这条路线永远算不到。只补最小那张，不把散单全塞进来（避免大孤张
     * 靠 deadQuasiLoose 之类加分挤掉小单）。 */
    const singlesForPool = singles.slice()
      .sort((a, b) => {
        const ha = guard.hard.some(g => g.cards.some(c => a.cards.includes(c))) ? 1 : 0;
        const hb = guard.hard.some(g => g.cards.some(c => b.cards.includes(c))) ? 1 : 0;
        return (ha - hb) || (ordOf(a.cards[0], lv) - ordOf(b.cards[0], lv));
      });
    const looseMin = singles.filter(p => guard.loose?.has(p.cards[0]))
      .sort((a, b) => ordOf(a.cards[0], lv) - ordOf(b.cards[0], lv))[0];
    for (const s2 of [...singlesForPool.slice(0, 3), ...pairList.slice(0, 1), ...(looseMin ? [looseMin] : [])]) {
      if (!top.includes(s2)) top.push(s2);
    }
    /* 2026-11-19（fix28，用户截图⑤"应该建议出三个2带对5才对"）：
     * 三张是 2/级牌 的三带二必须进精算池——2 是全场最小、最难走的牌，
     * "三个2带小对"一走 5 张还都是外面难处理的料，粗排永远排不进 top 8。 */
    for (const p of cands) {
      const to = orderOfRank(p.trio, lv);
      if (p.t === 'trio2' && (to === 2 || to === 16) && !top.includes(p)) top.push(p);
    }
  } else {
    /* 跟牌（v0.16 修）：所有"普通牌型能压过桌上"的候选强制进精算池。
     * 粗排的 est 噪声会把三张/对子挤出去——用户实例：桌上三个J、手握三个A，
     * 精算池里却没有 AAA，提示反而说"只有炸弹压得住"。能压的牌必须算过才有资格说"压不住"。 */
    for (const p of cands) if (TIER(p) === 0 && !top.includes(p)) top.push(p);
  }
  // 整组结构强制进精算池：一键理牌分出的同花顺/炸弹/连对/钢板/顺子整组，
  // 不允许因为 est 粗排被挤出 top 8（"建议拆同花顺"就是这么漏出来的）
  try {
    for (const g of arrangeHand(myHand, lv).groups) {
      /* 2026-11-19（fix28，用户截图①"该出对5不该出顺子6-10"）：补 'pair'——
       * 一键理牌分出的现成对子（对5）也会被 est 粗排挤出池子，候选都没算过
       * 当然永远不会被推荐。 */
      if (!['tonghua', 'saturn', 'bomb', 'liandui', 'gangban', 'shunzi', 'trio2', 'triple', 'pair'].includes(g.kind)) continue;
      const hit = cands.find(p => p.cards.length === g.cards.length && g.cards.every(c => p.cards.includes(c)));
      if (hit && !top.includes(hit)) top.push(hit);
    }
  } catch { /* 结构池只是保底，失败不影响主流程 */ }
  /* 2026-11-18（fix27，用户实测"自由出牌推荐单张，而不走三个2带对4"）：
   * est 粗排对多张组合系统性低估（出牌越多、剩牌重新组牌的变数越大），
   * 三带二/钢板这类 5~6 张的整组常被单张挤出精算池——候选都没算过，
   * 当然永远不会被推荐。把非炸弹的"大手"（≥4 张）按 est 取前 3 个补进池子。 */
  {
    const bigs = cands.filter(p => !isBoom(p) && p.t !== 'single' && p.t !== 'pair' && p.cards.length >= 4
        && !top.includes(p))
      .map(p => ({ p, est: estimateHands(myHand, lv) - estimateHands(myHand.filter(x => !p.cards.includes(x)), lv) }))
      .sort((a, b) => b.est - a.est)
      .slice(0, 3);
    for (const b of bigs) top.push(b.p);
  }
  /* fix99（图2 用户截图"左手AI只剩9张…我有两个炸弹，应该考虑拿炸弹换牌权"）：
   * 炸弹/同花顺/天王候选也会被 est 粗排挤出精算池——本局 bombLedger 点名的
   * "三张J+配"和"4张2炸"连分都没打（scored 12 个候选里没有它们），玩家问
   * "两个炸弹怎么不炸"，引擎其实只算过一个。跟牌时"能压的牌必须算过才有资格
   * 说压不住"此前只放行普通牌型（TIER===0），把最该算的炸弹漏了；这里把
   * 所有能压的炸弹类候选统一送进精算池（领出同理：bombLedger 里的炸都得算过）。 */
  for (const p of cands) if (isBoom(p) && !top.includes(p)) top.push(p);

  /* ── fix34（2026-11-21，用户截图③"出三个J带对7才是对的，没拆什么J三带二"）──
   * 三头/三带二候选取牌此前按枚举顺序拿同点前 3 张，可能拿走同花顺/顺子里
   * 的那张（真实案例：J♠J♥J♦ 独立三头 + J♣ 在同花顺，枚举取了 J♣ →
   * 整个候选被误标"拆顺子"重罚，真该出的三个J带对7 反而算不对）。
   * 同点若有不碰守卫组的冗余张，先换用它们再打分。 */
  for (const p of top) {
    if (p.t !== 'triple' && p.t !== 'trio2') continue;
    if (p.cards.some(c => isJoker(c) || isWildCard(c, lv))) continue;
    const cntMap = new Map();
    for (const c of p.cards) cntMap.set(rankOf(c), (cntMap.get(rankOf(c)) || 0) + 1);
    let trioR = -1;
    for (const [r, n] of cntMap) if (n === 3) trioR = r;
    if (trioR < 0) continue;
    const inGuard = (c) => guard.hard.some(g => g.cards.includes(c));
    const curGuarded = p.cards.filter(c => rankOf(c) === trioR && inGuard(c));
    if (!curGuarded.length) continue;
    const usedSet = new Set(p.cards);
    const free = myHand.filter(c => !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === trioR
      && !inGuard(c) && !usedSet.has(c));
    if (free.length < curGuarded.length) continue;
    p.cards = p.cards.map(c => (curGuarded.includes(c) ? free.pop() : c));
  }

  /* ── fix37-A2（2026-11-22，用户截图"提示出10而不是8…最佳组牌就是778899用
   * 两个8、剩一个单牌8打出去——这个问题特别普遍"）──
   * 单张/对子候选的同点冗余替换：候选枚举/去重可能固定拿了守卫组（三连对/
   * 顺子/钢板/三张）里的那张，而同点还有散张——于是整个候选被误判"拆结构"
   * 重罚，该出的牌因为"存在其他组牌方式"被淘汰。同点有组外散张时先换散张
   * 再打分，口径与 fix34 的三头替换一致。 */
  for (const p of top) {
    if (p.t !== 'single' && p.t !== 'pair') continue;
    if (p.cards.some(c => isJoker(c) || isWildCard(c, lv))) continue;
    const r0 = rankOf(p.cards[0]);
    if (!p.cards.every(c => rankOf(c) === r0)) continue;
    const inStruct = (c) => guard.groups.some(g => g.cards.includes(c));
    const cur = p.cards.filter(inStruct);
    if (!cur.length) continue;
    const usedSet = new Set(p.cards);
    const free = myHand.filter(c => !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === r0
      && !inStruct(c) && !usedSet.has(c));
    if (free.length < cur.length) continue;
    p.cards = p.cards.map(c => (cur.includes(c) ? free.pop() : c));
  }

  // ① 规则打分
  /* ── fix29（2026-11-20，用户两张截图："跟对9建议拆3个10出对10"、"跟对Q建议拆A炸弹出对A"不可理解）──
   * 跟牌抽单/抽对的"拆炸"定性此前依赖一键理牌的唯一守卫分组：两个癞子分给哪个
   * 三头不同，同一手牌一会儿被说成"拆炸弹10"、一会儿"拆A炸弹"，推荐跟着漂移。
   * 改为按点数自然张数直接判定（与守卫分组无关）：
   *   · 自然 ≥4 张 → 真炸弹，抽 1~3 张 = 拆炸；
   *   · 自然 3 张且手上有癞子 → 准炸弹（差一张癞子就是 4 张炸），抽任何张 = 拆炸。
   * 拆炸豁免（fix15"能压住才拆炸"）补一条硬前提——没有代价更小的压制手段：
   * 手里还有不碰炸弹/准炸弹就能压过的跟法（如钢板/三头里拆出的小对）时，
   * 拆炸跟牌一律"不值"。 */
  const wildCnt = myHand.filter(c => isWildCard(c, lv)).length;
  const rankNatCnt = new Map();
  for (const c of myHand) {
    if (isJoker(c) || isWildCard(c, lv)) continue;
    const r = rankOf(c);
    rankNatCnt.set(r, (rankNatCnt.get(r) || 0) + 1);
  }
  const bombRiskOf = (p) => {
    if (isFree) return null;                     // 领出另有专门的拆炸/结构账（bigTrio2Clear 等）
    if (p.t !== 'pair' && p.t !== 'single') return null;
    const nat = p.cards.filter(c => !isJoker(c) && !isWildCard(c, lv));
    if (!nat.length || nat.some(c => rankOf(c) !== rankOf(nat[0]))) return null;
    const r = rankOf(nat[0]);
    const cnt = rankNatCnt.get(r) || 0;
    if (cnt < 3) return null;
    const used = p.cards.length;
    /* fix36（2026-11-22，用户"三个8——4张炸"对照"跟单7该出8"）：抽走之后炸弹还在
     * 就不算拆炸——8×4+癞子时打单8，剩 888+癞子仍是 4 张炸，炸弹没死，
     * 这张 8 是冗余张（跟单7 正该出它而不是出Q）。只有"抽完组不出 4 张炸"
     * 才是真拆。判定：剩余自然张 + 剩余癞子 ≥ 4 → 炸弹还在 → 豁免。 */
    const wildUsed = p.cards.filter(c => isWildCard(c, lv)).length;
    const remainNat = cnt - nat.length;
    const remainWild = wildCnt - wildUsed;
    if (remainNat >= 0 && remainNat + remainWild >= 4) return null;
    if (cnt >= 4) return { kind: 'bomb', r, used, total: cnt, cntNat: cnt, soft: false,
      text: `这手要从${rn(r, lv)}的 ${cnt} 张炸里抽 ${used} 张——炸弹拆了就再也组不回来` };
    if (wildCnt < 1) return null;
    /* fix111（2026-12-23，用户"准炸弹10基本不可能组了，逢人配已经用在
     * 最佳组牌的同花顺里了"）：准炸要成立，必须有一张**没被硬牌组占用**的
     * 逢人配。癞子已经锁在同花顺/天王/真炸里时，三张同点根本配不出炸弹，
     * 抽它出去只是清散张，不能再按"拆准炸"罚分/劝不要。 */
    const freeWildForBomb = myHand.some(c => isWildCard(c, lv)
      && !(guard.hard || []).some(g => (g.cards || []).includes(c)));
    if (!freeWildForBomb) return null;
    /* fix64-B（2026-12-05，用户截图"准炸弹7是不可能出的，要拆顺子代价太高，
     * 当然可以出对7"）：只看点数自然张数判"三张+癞子=准炸"是幻账——
     * 实测该手牌 ♥7 在同花顺里、♦7♣7 是现成对子，癞子也锁在同花顺里，
     * 三张7根本凑不成 7 炸；拿"拆准炸7"反对出对7是张冠李戴。
     * 判据：三张同点牌里只要有一张已被最佳组牌安排进【顺子/连对/钢板/
     * 同花顺/天王】（不是孤零零凑在一起等癞子），就不算准炸坯子——
     * 抽出来出对子/单张不碰任何资产，该出就出。
     * 真炸（cnt>=4，上面已 return）不受影响。 */
    const remainNatOfR = myHand.filter(c => !isJoker(c) && !isWildCard(c, lv)
      && rankOf(c) === r && !p.cards.includes(c));
    const lockedElsewhere = remainNatOfR.length > 0 && (guard.groups || []).some(g =>
      ['tonghua', 'saturn', 'bomb'].includes(g.kind)
      && (g.cards || []).some(c => remainNatOfR.includes(c)));
    if (lockedElsewhere) return null;
    return { kind: 'bomb', r, used, total: cnt + 1, cntNat: cnt, soft: false,
      text: `这手要把${rn(r, lv)}的三张+癞子（差一张就是 4 张炸）拆走 ${used} 张——准炸弹拆了就再也组不回来` };
  };
  /* 代价分层预扫：0=不碰结构 1=拆软结构 2=拆炸/准炸弹。
   * 供"拆炸豁免"判断"有没有代价更小的压制手段"用。 */
  const costCls = new Map();
  for (const q of top) {
    const spq = splitHard(guard, q.cards);
    if ((spq && !spq.soft) || bombRiskOf(q)) { costCls.set(q, 2); continue; }
    let cls = 1;
    if (!spq) {
      try { cls = (brokeWhat(myHand, q.cards, lv) || structuralHit(myHand, q.cards, lv, guard).penalty) ? 1 : 0; }
      catch { cls = brokeWhat(myHand, q.cards, lv) ? 1 : 0; }
    }
    costCls.set(q, cls);
  }
  const hasCheaperBeater = (p) => top.some(q => q !== p && !isBoom(q) && (costCls.get(q) || 0) < 2);
  /* （炸弹/同花顺整组出不算"更便宜的压制手段"——它们走自己的炸弹纪律，
   * fix15 实例：桌上对K 手握 5555，"拆对5 压住"与"开整炸"都在碰这组炸弹，
   * 拆炸豁免不能被整炸候选锁死。） */
  /* 出完每手后剩牌的手数，统一预计算（候选之间要互相对比：比如
   * "炸弹能收官，但普通牌型同样能收官"时应该留炸弹）。 */
  const afterCache = new Map();
  for (const q of top) {
    if (bigHand) {
      /* fix38：大手从理牌分解出发——没被碰的组原样计数，被碰的组只对
       * 残余片段（≤9 张）精算（每候选最多碰 2~3 组，性能无忧）。
       * 同一口径下 before/after 可比：出散张必 -1，不再有贪心重组假象。 */
      const used = new Set(q.cards);
      let a2 = 0;
      for (const g2 of leadGroups) {
        const remain = g2.cards.filter(c => !used.has(c));
        if (!remain.length) continue;                                // 整组被出走
        if (remain.length === g2.cards.length) { a2++; continue; }   // 没被碰
        /* fix56（2026-11-30）：budget 25 → 40——25ms 下 4~5 张残片（含癞子
         * 组合空间）精搜也会偶发超时，超时兜底按单张计（4 张残片算成 4 手），
         * after 账虚高到 17，把"对手 5 张该开炸管住"的正解拦成"不要"
         * （test-tips-audit A1 回归失败）。40ms 与 else 分支同口径。 */
        a2 += minHands(remain, lv, { budget: 40 });                  // 残余片段精算
      }
      afterCache.set(q, a2);
    } else {
      /* budget 40ms（2026-11-17 提自 8ms）：8ms 下 14 张手的精搜几乎必然中途
       * 超时，残缺值随机器负载抖动——同一手牌两次提示会不一样（用户实测）。
       * 40ms 让 ≤14 张的精搜基本都能算完，配合"超时不缓存"保证稳定。 */
      afterCache.set(q, minHands(myHand.filter(x => !q.cards.includes(x)), lv, { budget: 40 }));
    }
  }
  /* fix34：同收益更便宜的走法——存在"不拆炸/不碰硬牌组、手数收益不低于"的
   * 其他候选时返回 true（拆炸候选该让位：等价走法先走，炸弹留着管场面）。 */
  const sameGainCheaper = (p) => {
    const a0 = afterCache.get(p) ?? 99;
    return top.some(q => q !== p && !isBoom(q) && (costCls.get(q) || 0) < 2 && (afterCache.get(q) ?? 99) <= a0);
  };
  /* fix37-B（2026-11-22，用户截图"跟对Q提示出对K——外面还有6张能压…
   * 出对A或者不要不行吗"）：对子/三张的"压了守不守得住"要按同型精确数——
   * unseenBeaterCount 是单张口径（外面剩 A×1+级牌×5 时报 6，其实一个
   * 更大的对都凑不出），驱动"同手数选更小"把对K顶到对A前面。
   * 这里数"外面更大点数的自然张数能凑成同型（对/三）"的门数：只有
   * 真能凑出更大的同型，最小候选"出了多半被再压"才成立。 */
  const outsideNatOf = (r) => outsideCount(seen, r, lv,
    myHand.filter(c => !isJoker(c) && rankOf(c) === r).length);
  const sameTypeBeaters = (combo) => {
    if (!combo || (combo.t !== 'pair' && combo.t !== 'triple')) return 0;
    const r0 = orderOfRank(rankVal(combo, lv), lv);
    const need = combo.t === 'pair' ? 2 : 3;
    let n = 0;
    for (let r = 3; r <= 15; r++) {
      if (orderOfRank(r, lv) <= r0) continue;
      if (outsideNatOf(r) >= need) n++;
    }
    const jokerMine = (s2) => myHand.filter(c => isJoker(c) && suitOf(c) === s2).length;
    if (r0 < 18 && outsideCount(seen, 18, lv, jokerMine(5)) >= need) n++;   // 大王对/三
    if (r0 < 17 && outsideCount(seen, 17, lv, jokerMine(4)) >= need) n++;   // 小王对/三
    return n;
  };
  /* 开局最小牌的官方序（2026-11-18 fix27 重定义）：手上最小的一张自然牌。
   * 开局领出优先"包含这张最小牌的不拆结构候选"——它可能是最小单张/对子，
   * 也可能是三个2带对4（2 在三张里，单独出反而拆结构；整组走清 5 张）。 */
  const minFreeOrd = Math.min(...myHand.filter(c => !isJoker(c) && !isWildCard(c, lv))
    .map(c => ordOf(c, lv)), 99);
  /* fix52-B（2026-11-29）：领出时被留下的"结构里的最小牌"（如三个3 的 3）
   * ——选中散张领出后，把这个决定讲出来（"3 留给 333"）。 */
  let structKeepNote = null;
  const scored = top.map(p => {
    const rest = myHand.filter(x => !p.cards.includes(x));
    const after = afterCache.get(p);
    /* 2026-11-15（残局次序）：出完这手只剩一手时，看剩下那手是"硬牌"
     * （炸弹/同花顺/天王，对手压不住）还是普通牌——硬牌留收官最稳，
     * 先走可能被压的那手。只在 after===1 时才算，不增加常规开销。 */
    const restIsHard = (after === 1 && rest.length >= 1)
      ? (() => {
          try {
            if (arrangeHand(rest, lv).groups.some(g => g.kind === 'tonghua' || g.kind === 'bomb' || g.kind === 'saturn')) return true;
            /* 2026-11-16（图14 收尾原则）：剩 1~2 张且全是王/级牌——单张王、
             * 级牌、对级牌外面基本压不住，同样算"硬牌收官" */
            if (rest.length <= 2 && rest.every(c => isJoker(c) || rankOf(c) === lv)) return true;
            /* fix99（用户截图：手上 KKK+777、外面 A/级牌/王已出完，AI 却让出
             * "三个K带对7"只留单7——"这里还是走777保险，可以用KKK收，走KKK77
             * 剩下一张小7不好走"）：剩的一手与所出这手**同型**、且外面已经凑不出
             * 更大的同型牌（封顶）——先走这手就算被压，剩下的封顶同型也能反压
             * 回去收官；反过来先烧大的、只剩小7，被炸一下再也接不回来。
             * 旧口径只认炸弹/同花顺/王级牌，把"封顶三张/对子/单张"当普通牌，
             * 于是 trio2 靠 endgameBig/pairFromTrio 压过了留 KKK 的三张 7。 */
            /* v100 图1：三带二也要算封顶硬牌——"出88833保险，再用JJJ44收"：
             * 剩 JJJ44（更大的三带二）封顶时，先走小的 88833、留 JJJ44 收官。
             * fix99 只放行 single/pair/triple，trio2 不在列 → 两个三带二都是
             * after=1 时，JJJ44 靠 endgameBig/pairFromTrio 先走、只剩 88833
             * 接不回来。三带二能否被压只看三头，故按 trio 点数做同点守卫。 */
            const capKind = p.t === 'trio2' ? 'trio2' : p.t;
            if (capKind === 'single' || capKind === 'pair' || capKind === 'triple' || capKind === 'trio2') {
              const gs = arrangeHand(rest, lv).groups;
              if (gs.length === 1 && gs[0].kind === capKind && gs[0].cards.length === rest.length) {
                const beaterProbe = capKind === 'trio2'
                  ? { t: 'trio2', trio: p.trio ?? 0, cards: gs[0].cards }
                  : { t: gs[0].kind, cards: gs[0].cards };
                if (unseenBeaterCount(beaterProbe, myHand, seen, lv) === 0) {
                  /* 同点同型也要外面凑不出——对手用"和剩下这手同点"的三张/对子压我的
                   * 第一手时，我的同点牌压不回去（canBeat 要比它大）。单张不用管：
                   * 平点单张本来就不算压。三带二看三张（need=3），跟带牌对子无关。 */
                  if (capKind === 'single') return true;
                  const r0 = capKind === 'trio2'
                    ? (gs[0].trio ?? (gs[0].cards.find(c => !isJoker(c)) ? rankOf(gs[0].cards.find(c => !isJoker(c))) : 0))
                    : rankOf(gs[0].cards.find(c => !isJoker(c)) ?? 0);
                  if (r0) {
                    const need = (capKind === 'triple' || capKind === 'trio2') ? 3 : 2;
                    const mineN = myHand.filter(c => !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === r0).length;
                    const seenN = seen.reduce((n, cnt, c) => n + (cnt && !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === r0 ? 1 : 0), 0);
                    if (8 - mineN - seenN < need) return true;
                  }
                }
              }
            }
            return false;
          } catch { return false; }
        })()
      : false;
    /* 手数增益封顶（v0.14）：一手牌最多只能让手数降 1——你出的是"一手"。
     * 旧版直接拿 before-after 当收益，而 estimateHands 在 27 张牌上本身有 ±2 手的噪声，
     * 于是三带二/连对经常算出 "10 手→7 手" 的假收益（+120），把所有小单张都压死；
     * 这也正是"为了减少手数不择手段"的来源。 */
    const gainRaw = before - after;
    /* 2026-11-16（图15"应出三个4带对2而不是对9"）：收益封顶从 1 放宽到 2——
     * 三带二/炸弹一次走 5~6 张，真的能少两手；封死在 1 会让"一次多走一手"
     * 和"清一张散张"得分一样，小单张靠杂项加分反超。before/after 都来自
     * minHands 精确搜索（不是粗排 estimate），"±2 手噪声"的旧论据不再成立；
     * 仍封 2 防止预算边界上的系统性高估。 */
    const gain = Math.max(-1, Math.min(2, gainRaw));   // 精算口径下最多记 2 手收益
    /* fix76（2026-12-09，用户 img2"多花 5 手还推荐啊…和手数思维严重冲突"）：
     * 收益方向封顶是为了防估算高估，但**亏手方向封顶就是错账**——旧版把
     * 手数 +5 和 +1 都记成 gain=-1（-12 分），炸的"炸完接着走"加分一顶就翻案，
     * 提示里却还理直气壮写着"多花 5 手…这手仍推荐它"。这里保留真实增量。 */
    const handsDelta = after - before;
    /* fix76（用户 img1"拆三带二是可以的，剩下的对子非常大，级牌对，还有对子
     * 刚好可以拿这个收"）：出完这手，剩下有没有"自己就能拿回牌权的硬对"
     * ——点序 ≥K 的天然对，或级牌对。有它，"拆结构涨手"这笔账是能赚回来的，
     * 不能一刀切按手数劝"不要"。 */
    const payback = (() => {
      const cm2 = new Map();
      for (const c of rest) {
        if (isJoker(c) || isWildCard(c, lv)) continue;
        const r2 = rankOf(c);
        cm2.set(r2, (cm2.get(r2) || 0) + 1);
      }
      let bestR = null;
      for (const [r2, n2] of cm2) {
        if (n2 < 2) continue;
        if (r2 === lv || orderOfRank(r2, lv) >= 13) {
          if (bestR === null || orderOfRank(r2, lv) > orderOfRank(bestR, lv)) bestR = r2;
        }
      }
      return bestR;
    })();
    /* fix78（图1"就该出三个10带对9，再用555KK收"）：跟普通一手时，先拿小一档
     * 三带二去压，把"三个级牌 + 一对"这组最大的三带二留在手里当回收牌权的
     * 正手——它压得住外面绝大多数三带二。只有多花 ≤1 手才算划算。 */
    const recaptureTrio2 = !isFree && last && TIER(last) === 0
      && p.t === 'trio2' && p.trio !== lv && handsDelta <= 1
      && (() => {
        /* 不按最佳组牌看——癞子会被贪心塞进 5♦5♣5♣ 凑成炸，可玩家手里
         * 照样能拿 555 + 任意对（KK）当"最大的三带二"用。只看实物牌。 */
        const cm3 = new Map();
        for (const c of rest) {
          if (isJoker(c) || isWildCard(c, lv)) continue;
          const r3 = rankOf(c);
          cm3.set(r3, (cm3.get(r3) || 0) + 1);
        }
        if ((cm3.get(lv) || 0) < 3) return null;
        let bigPairR = null;
        for (const [r3, n3] of cm3) {
          if (r3 === lv || n3 < 2) continue;
          if (bigPairR === null || orderOfRank(r3, lv) > orderOfRank(bigPairR, lv)) bigPairR = r3;
        }
        return bigPairR;   // 这组级牌三带二拿哪一对当带牌
      })();
    /* fix29：准炸弹/真炸弹抽牌判定——与守卫分组无关，点数自然张数直接算。
     * 命中时 brk 标"准炸弹X/炸弹X"，拆炸分支按硬拆处理。 */
    const bombRisk = bombRiskOf(p);
    /* fix58-4（2026-12-01，用户截图"777可以考虑出，拆了777KK但剩下的对KK
     * 比较大走得掉"）：这手出完、手上还剩一个 ≥K 的天然对——它自己就是
     * 一手大牌、走得掉。这种"拆准炸/三带二剩大牌"的账划算，拆炸罚分和
     * "压得住守不住"罚分都要豁免。 */
    const leftoverBigPair = (() => {
      const rest2 = myHand.filter(x => !p.cards.includes(x));
      const cm = new Map();
      for (const c of rest2) {
        if (isJoker(c) || isWildCard(c, lv)) continue;
        const r2 = rankOf(c);
        cm.set(r2, (cm.get(r2) || 0) + 1);
      }
      for (const [r2, n2] of cm) if (n2 >= 2 && orderOfRank(r2, lv) >= 13) return r2;
      return null;
    })();
    const brk = bombRisk
      ? (bombRisk.total > bombRisk.cntNat ? `准炸弹${rn(bombRisk.r, lv)}` : `炸弹${rn(bombRisk.r, lv)}`)
      : brokeWhat(myHand, p.cards, lv);
    const st = structuralHit(myHand, p.cards, lv, guard);   // 与一键理牌同一口径的结构检查
    /* fix113（2026-12-24，用户图8"把炸弹放到三带二里，还不如先出7再用炸弹收"）：
     * splitHard 只认"部分抽用"硬组，可当一组【配补炸】（三个K + 逢人配）被
     * 全套拿去凑三个K带对7（逢人配改当 7 的对子）时，used === total，
     * splitHard 反倒认为"没拆"——实际是把一门炸改铸成了三带二。
     * 这里只拦"配补炸/天王被改铸成别的牌型"；配补同花顺整组换成同手数
     * 顺子属于整组重组（probe-v60 S3 认可），不按拆同花顺罚死。 */
    const wildRepurpose = (() => {
      for (const g of guard.hard || []) {
        if (g.kind !== 'bomb' && g.kind !== 'saturn') continue;
        if (!g.wildUsed || !g.cards.every(c => p.cards.includes(c))) continue;
        const same = g.kind === 'bomb' && p.t === 'bomb' && p.len === g.cards.length;
        if (same) continue;
        const cn = g.kind === 'bomb' ? '炸弹' : '四大天王';
        return { kind: g.kind, used: g.cards.length - 1, total: g.cards.length,
          soft: false, wildRepurpose: true,
          text: `这手把原本补${cn}的逢人配改派别的用处，等于把整门${cn}铸成了${p.t === 'trio2' ? '三带二' : '别的牌型'}` };
      }
      return null;
    })();
    const split = bombRisk || wildRepurpose || splitHard(guard, p.cards);     // 有没有拆炸弹/同花顺/天王（fix29：准炸弹硬拆优先于守卫 soft 判定）
    /* fix105（2026-12-20，用户截图"这里又在拆炸弹疯了吧，手数没减，损失炸弹，
     * 不可能拿到牌权，有什么意义"）：拆的到底是"三张+逢人配"的准炸，还是
     * 天然 4/5 张真炸——旧版下方 trio2LeftBigPair 分支拿同一句"拆准炸…账划算"
     * 套给 99999 拆三个9：真炸抽 3 张后炸弹就没了（剩对9），既没减手数也
     * 拿不到牌权，绝不能算"账划算"。只有命中的硬牌组本身含逢人配（准炸）
     * 或 bombRisk 判准炸时，才走轻罚口径。 */
    const splitQuasi = !!(split && split.kind === 'bomb' && (() => {
      if (bombRisk) return bombRisk.total > bombRisk.cntNat;
      const g = (guard.hard || []).find(g2 => g2.kind === 'bomb'
        && g2.cards.some(c => p.cards.includes(c)) && g2.cards.some(c => !p.cards.includes(c)));
      return !!(g && g.cards.some(c => isWildCard(c, lv)));
    })());
    /* fix108：真炸拆分统一判定——不管出单张/对子/三张/三带二，只要从【自然 ≥4 张】
     * 真炸里抽牌（不是整炸出），就是消耗一次性资产。旧版 G2 不变量只挡 single/pair，
     * 而 worthIt 又拿 mx>=14 放行了「拆 AAAA 出三个A」「拆 AAAA 凑 AAA 带小对」，
     * 形成"为了少一手/压一手就随便拆炸弹"的口子。 */
    const realBombTear = (() => {
      if (p.t === 'bomb' || p.t === 'tonghua' || p.t === 'saturn') return null;
      const cm = new Map();
      for (const c of p.cards) {
        if (isJoker(c) || isWildCard(c, lv)) continue;
        cm.set(rankOf(c), (cm.get(rankOf(c)) || 0) + 1);
      }
      for (const [r2, n2] of cm) {
        const nat = rankNatCnt.get(r2) || 0;
        if (nat < 4 || n2 === 0 || n2 >= nat) continue;
        /* 必须最佳组牌里确实把这 nat 张排成了整炸——若其中一张已被同花顺/
         * 顺子合理占用，剩下几张本就组不成炸，抽出来不算拆真炸。 */
        const whole = (guard.hard || []).some(g => g.kind === 'bomb'
          && g.cards.length >= 4
          && g.cards.every(c => !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === r2));
        if (whole) return r2;
      }
      return null;
    })();
    /* fix51-K（2026-11-28，用户截图"可以考虑出KKK啊"）：对手领小牌
     * （三张/对子/单张 ≤J）、大家都还深（>8 张）时，拆一点结构跟一手
     * 三带二清 5 张是正经选择——"炸弹/同花顺永远别拆"不是铁律，
     * 小桌面轻罚放行，让正常打分决定；紧急/大牌桌面维持原红线。 */
    const smallTable = !isFree && last
      /* fix88：三带二与三张互不相压——桌面是三张时只能用更大三张/炸弹跟，
       * 不存在"拆结构凑三带二跟三张"这条路，'triple' 必须从放行列表移除。 */
      && ['single', 'pair', 'trio2'].includes(last.t)
      && orderOfRank(last.trio ?? last.rank ?? 0, lv) <= 11
      && liveOppMin() > 8;
    let s = 0; const why = [];
    /* 决策证书（2026-12-08）：每一笔加减都记进 parts，解释层不再"另写一套理由"，
     * 而是直接读这份账——彻底消除"解释与决策打架"这一类缺陷（fix73 的
     * altBomb 取错 fact、ledgerLine 整行消失都是这个病）。
     * 未记账的零碎加减合并成 restScore，证书上显示为"其他"。 */
    const parts = [];
    const add = (k, d) => { s += d; parts.push({ k, d }); };
    let keep = true;
    /* facts：与 why 并行收集的"结构化理由"——why 给程序用（拼接、判分），
     * facts 给 explain.js 翻译成人话。两边同源，所以提示里说的都在真的算过。 */
    const facts = [];
    const winsNow = rest.length === 0 || p.cards.length === myHand.length;
    if (rest.length === 0) { add('finish', 500); why.push('出完这手你就走完了'); facts.push({ k: 'finish' }); }
    /* 开局阶段"手数"这条依据要压低权重（v0.14）：开局 27 张牌的面太宽，
     * 先以"这张牌有多难走"为主、手数为辅，所以 early 领出时把单位收益降到 24。 */
    const gainW = (isFree && early) ? 24 : 45;
    if (gain > 0) {
      add('hands', gainW * gain);
      why.push(gain > 1
        ? `出完这手，你的牌从 ${before} 手压到 ${after} 手——一次多走一手，实打实的进度`
        : `出完这手，你的牌从 ${before} 手压到 ${after} 手`);
      facts.push({ k: 'down', before, after });
    } else if (gain === 0) { add('flat', 6); why.push('这手不增加手数'); facts.push({ k: 'flat' }); }
    else { add('handsUp', -12 * Math.min(5, Math.max(1, handsDelta))); why.push(`这手会把手数从 ${before} 涨到 ${after}，等于拆了结构`); facts.push({ k: 'up', before, after }); }
    /* fix114（2026-12-25，用户截图"多一手多出很多单牌没必要吧"）：
     * 只精准拦一种假账——拆顺子/连对/钢板凑三带二、手数不降反升，
     * 而拿来当"还能收回牌权"的 payback 大对原本嵌在别的整组
     * （如"三个3带对级牌2"的带牌对）里，它根本不是额外的一手稳牌权；
     * 拆完顺子散出的单牌却回不去。其余场景维持 fix76 口径，不误伤历史账本。 */
    const paybackFake = (() => {
      if (payback === null || p.t !== 'trio2' || handsDelta < 1) return false;
      const own = (guard.groups || []).filter(g => g.cards.some(c =>
        !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === payback));
      if (own.length === 1 && own[0].kind === 'pair' && own[0].cards.length === 2) return false;
      return (guard.groups || []).some(g => ['shunzi', 'liandui', 'gangban'].includes(g.kind)
        && g.cards.some(c => p.cards.includes(c)) && !g.cards.every(c => p.cards.includes(c)));
    })();
    const paybackEff = paybackFake ? null : payback;
    /* fix76（img1）：跟牌拆结构涨手，但剩下的硬对能自己拿回牌权——这笔账划得来，
     * 加分并挂 fact，解释层就能把"剩下的对X还能收"讲出来（不是"外面压不住"）。 */
    if (!isFree && paybackEff !== null && handsDelta >= 1 && !winsNow
        && (st.penalty || brk || split)
        && !(split && !split.soft && (split.kind === 'tonghua' || split.kind === 'bomb' || split.kind === 'saturn'))) {
      add('paybackBigPair', 55);
      facts.push({ k: 'paybackBigPair', rank: paybackEff, before, after });
      why.push(`剩下的对${rn(paybackEff, lv)}能自己拿回牌权——多走的这几手赚得回来`);
    }
    /* fix78：手牌里 9♠9♦9♣10♠10♦10♣ 这种"三门相接"的牌，既能组 999+1010
     * 也能组 101010+99；带牌大小不参与三带二的比较，三头大的那组严格更强
     * （被压的门数更少），旧的候选顺序会白白拿 999 当三头。 */
    if (p.t === 'trio2' && p.pair != null && p.trio != null
        && orderOfRank(p.pair, lv) > orderOfRank(p.trio, lv)
        && cands.some(q => q !== p && q.t === 'trio2'
          && q.trio === p.pair && q.pair === p.trio
          && !q.cards.some(c => isWildCard(c, lv))   // 换头若吃掉癞子、拆了同花顺就不算更优
          && !p.cards.some(c => isWildCard(c, lv)))) {
      add('misc', -3);
      facts.push({ k: 'weakerTrioHead', trio: p.trio, pair: p.pair });
    }
    if (recaptureTrio2) {
      /* 同一三头、带对6/带对9 手数打平时，优先带走点数更大的那对——
       * 留小对给后面的小三带二当带牌，大对单独成手更值钱（用户点名带对9）。 */
      add('misc', 80 + ((p.pair ?? 0) >= 9 ? 2 : 0));
      facts.push({ k: 'recaptureTrio2', rank: p.trio, pair: recaptureTrio2, lv });
      why.push(`先用这手三带二压，三个级牌带对那手最大的三带二留着——被反压时它直接把牌权收回来`);
    }

    /* fix41-A（2026-11-23，用户截图"建议拆了两个炸弹，怎么就值了啊——
     * 你目前就是为了盲目减少当下的手数，减少一手都愿意走，不考虑损失有多大，
     * 剩下的牌就烂多了"）：这一手同时动两个炸弹（真炸/准炸/双王拆单），
     * 而收益只有 ≤1 手——炸弹一拆就没有了，剩下烂牌更难走。重罚让位，
     * 只留"出完就上岸 / 对手快走完必须顶"两个例外。 */
    const touchBombs = (() => {
      let n = 0;
      let wildAvail = myHand.filter(c => isWildCard(c, lv)).length;
      for (const [r, k] of rankNatCnt) {
        const touched = p.cards.some(c => !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === r);
        if (!touched) continue;
        if (k >= 4) n++;
        else if (k === 3 && wildAvail > 0) { n++; wildAvail--; }
      }
      if (p.cards.some(c => isJoker(c)) && myHand.filter(isJoker).length >= 2) n++;   // 双王拆单也算动炸
      return n;
    })();
    if (!isFree && touchBombs >= 2 && gain <= 1 && !winsNow && liveOppMin() > 2) {
      add('multiBombSplit', -220);
      why.push(`这一手要同时动 ${touchBombs} 个炸弹才换来${gain > 0 ? '少一手' : '一点手数都不赚'}——炸弹一拆就没有了，剩下的牌更烂更难走，不值`);
      facts.push({ k: 'multiBombSplit', n: touchBombs, gain });
    }
    /* fix91（2026-12-13，用户"这样走太可惜，2是级牌而且损失一个炸弹，
     * 可以考虑出单J就行"）：级牌三张是全场最大的三头（压 A），而"三个级牌
     * + 逢人配"本身就是一门 4 张炸。拿它们去凑三带二＝把一个炸拆成一手
     * 普通牌，只赚一手手数——除出完就上岸、对手 ≤4 张要顶，一律不值得。
     * touchBombs 的门槛是 ≥2 门，这里动的是 1 门但值一个"压过一切普通三头"
     * 的封顶三张，属于资产级成本，按既有铁律走剪枝而不是软罚。 */
    if (p.t === 'trio2' && p.trio === lv && !winsNow && liveOppMin() > 4
        && !p.cards.some(c => isWildCard(c, lv))
        && myHand.some(c => isWildCard(c, lv))
        && (rankNatCnt.get(lv) || 0) >= 3 && !wildLockedByTonghua(myHand, lv)) {
      add('misc', -(200));
      keep = false;
      why.push(`三个级牌是全场最大的三头，配还能把它补成 4 张炸——拿它去凑三带二等于白拆一个炸，太可惜；要走就先出普通牌`);
      facts.push({ k: 'levelTrio2Waste' });
    }

    /* fix93（2026-12-14，"把各种掼蛋技巧实现彻底到位"逐条核对）：
     * 技巧页《炸完不送小单——白炸》原先只写没做——牌力/提示从不看"我这轮
     * 的牌权是怎么来的"。按技巧原文：炸完牌权在手，转头给下家领一张小单，
     * 他顺手带走一张、牌权还回去，这次炸弹等于只换了个空气。
     * 判据用比较序（级牌/2 的口径同 fix89，不能裸 rank 比）：单张 ≤J、
     * 对子 ≤10 都算"会被顺手拿走的小牌"；对手都到危险线（≤2 张）时不罚——
     * 那是 feedRisk/fix45-I 的场，双重扣费会把正常顶牌也罚掉。
     * 留 4 张以上才管：手里就剩这一手，领出去就是收官路线，不在此列。 */
    if (isFree && lastWonBomb && !winsNow && liveOppMin() > 2
        && !feedNextPartner                      // 下家是对家＝这是喂牌，不是白炸
        && (p.t === 'single' || p.t === 'pair')
        && orderOfRank(p.rank ?? p.high ?? 0, lv) <= (p.t === 'single' ? 11 : 10)
        && myHand.length - p.cards.length >= 4) {
      add('misc', -(50));
      why.push(`这次牌权是上一手炸弹换来的，转头领${p.t === 'single' ? '单张' : '对子'}，下家顺手就能接走一张还拿回牌权——炸弹等于白炸；这轮要么走成型的整组，要么顶大牌卡住下家`);
      facts.push({ k: 'bombThenFeed', t: p.t });
    }

    /* 硬牌红线（v0.14，直接回答"为了减少手数拆同花顺和炸弹"）：
     * 天然炸弹/同花顺/天王只能整组出，不许抽一两张换手数——
     * 唯一例外是这一手出完就上岸（赢了就结束，牌型不再有意义）。
     * v0.15 第二例外（"能压住才拆炸"）：跟牌时每个候选都压得住桌上这手——
     * 拆出来的对子/三张如果够大（A/级牌/王），压住夺回牌权是正着；
     * 对手快走完必须顶住时也一样。只有"压了也不划算"的小牌才硬禁。
     * （用户实例：打5，桌上对K，手握 5555——拆出对5=级牌对正好压住，
     *   旧版硬禁后只剩"开整炸"一条路，提示错误地变成"只有炸弹压得住"。） */
    if (split && !winsNow) {
      /* fix61-A3：splitWildAssist 提升到 soft/hard 两个分支共用——拆天然
       * 同花顺的判定（tearTonghuaNoGain）在 hard 分支也要用（癞子凑的同
       * 花顺抽普通牌可解放不算永拆，soft/hard 口径一致）。 */
      const splitWildAssist = split.kind === 'tonghua' && (() => {
        for (const g2 of guard.hard) {
          if (g2.kind !== 'tonghua') continue;
          const used2 = g2.cards.filter(c => p.cards.includes(c)).length;
          if (used2 && used2 < g2.cards.length && g2.cards.some(c => isWildCard(c, lv))) return true;
        }
        return false;
      })();
      if (split.soft) {
        /* 2026-11-12（用户反馈"级牌有两张并不会拆同花顺/顺子"）：拆了结构但
         * 手数没有变多——说明剩下的牌还能组回来——这就不算真拆，只轻罚；
         * 手数真变多了（多花一手）才按"可惜"重罚。
         * 2026-11-15（用户实例：手里有 ♦A-♦5 天然同花顺，自由出牌却建议
         * "出3"——♦3 正是同花顺的牌）：同花顺抽 1 张就是永拆，A-2-3-4-5
         * 缺 3 再也组不回来；"after<=before 就算能组回来"的启发式在
         * 同花顺上不成立（剩下的 4 张常常并进别的对/炸里把手数凑平）。
         * → 同花顺只认"对手 ≤1 张必须抢牌权"这一条例外，否则重罚。
         * fix36（2026-11-22，用户"开局该领单6——小牌而且有王可以收"）：
         * 癞子凑的同花顺（硬组里含癞子）抽 1 张普通牌不算永拆——癞子解放后
         * 还能配炸弹/别的顺子，按"能组回来"轻罚。 */
        /* fix41-D（2026-11-23，tips-audit A1 回归）：紧急阈值 1 → 5——
         * 口诀"逢五要管，六必治"，对手剩 ≤5 张（一手顺子/三带二就能走完）
         * 时，该用炸/同花顺管住，不再算"非拆不可"。fix39 的"对手只剩 1~2 张"
         * 表述过窄，挡住了"对手剩 5 张开炸"的标准打法。 */
        const urgentSplit = liveOppMin() <= 5;
        const freeSplit = (split.kind !== 'tonghua' || splitWildAssist) && after <= before;
        /* fix39（2026-11-23，用户截图"跟钢板却推荐拆双同花顺出钢板10-J…
         * '只是这一手没有更好的选择'——不要就是更好的选择！"）：
         * 天然同花顺抽 1 张虽然只判"soft"，但 -130 压不住"一次走 6 张"
         * 带来的手数收益（+90 起），提示就会推拆同花顺。技巧页的红线是
         * "同花顺永远别拆"——跟牌时不存在"必须拆"的理由，除非：
         *   ① 这手出完就走完（winsNow）；② 对手 ≤5 张必须管（urgentSplit，
         *   fix41-D 按口诀"逢五要管"放宽）。
         * 其余情况一律按"宁可过牌"处理（keep=false），让"不要"浮上来。
         * 领出不能过，仍按原轻罚（自己牌权，拆不拆是另一套账）。
         * fix52-C（2026-11-29，回归修复）：撤回 fix51-K 给软拆同花顺开的
         * "小桌面放行"口子——fix51-K 针对的是炸弹/准炸/普通结构（走 912/921
         * 的 bombBreakSmall 分支），同花顺不在其列；对手领小牌也压不住
         * "拆终结资产换一次牌权"的账（v39/v49 回归实测）。 */
        const natTonghua = split.kind === 'tonghua' && !splitWildAssist;
        /* fix63-B（2026-12-04，用户 img1"刚开局拆同花顺，炸弹就没了"/img3"疯了吧
         * 又在拆同花顺"）：癞子凑的同花顺抽【普通牌】时，癞子并不能"解放出来配
         * 炸弹"——它得留在组里顶替被抽走的那张，同花顺还是那条同花顺，癞子反而
         * 被锁死了。旧文案"不亏"是假账。开局/中盘（对手都还有 >8 张）一律按拆
         * 真同花顺处理，只有残局必须抢权（≤8 张）或这一手出完就走才放行。 */
        /* 抽的正是癞子本身（级牌单张刚够压=duty）不算"普通牌抽走锁死癞子"，豁免。 */
        const wildThEarly = splitWildAssist && !winsNow && liveOppMin() > 8
          && !p.cards.some(c => isWildCard(c, lv));
        /* fix61-A（2026-12-02，img16"还在拆同花顺…跑一张10拆了同花顺根本不值，
         * 也拿不到牌权，这个乱拆同花顺的问题务必彻底解决"）：领出拆天然同花顺
         * 抽 1 张，若手数没有真正减少（after>=before，fix52-C 之前只罚 22 被
         * "少走一手"的账盖过），同样按跟牌红线重罚——领出时本来就有牌权，
         * 拆终结资产换"跑一张"毫无意义；整组同花顺自己就是最硬的领出。
         * 手数真减 ≥1 手才按 worthIt 账走（老规则保留）。 */
        /* fix76（img1）：例外——拆一点结构凑【三带二整组走 5 张】、而且出完
         * 手里还剩"自己能拿回牌权的硬对"（≥K 天然对/级牌对）时，这手是用户
         * 认可的正着："拆三带二是可以的，剩下的对子非常大，级牌对，还有对子
         * 刚好可以拿这个收"。整组走 ≠ 抽一张跑牌，不去走软罚分通道。 */
        const paybackTrio2 = payback !== null && p.t === 'trio2';
        if (((natTonghua && !winsNow && !urgentSplit && (!isFree || after >= before)) || wildThEarly)
            && !paybackTrio2) {
          add('keepTonghua', -240); keep = false;
          why.push(wildThEarly
            ? `${split.text}——这条同花顺里有癞子，抽走普通牌癞子就得留在组里顶替，根本解放不出来配炸弹；对手手里都还有牌（最少的 ${liveOppMin()} 张），为一手小牌把最硬的资产拆了太亏，宁可先过`
            : `${split.text}——跟这一手没有非拆不可的理由，宁可先过，牌权等下一轮换型再抢`);
          facts.push({ k: 'keepTonghua' });
        } else {
          add('softSplit', -(freeSplit ? 22 : urgentSplit ? 30 : (split.kind === 'tonghua' ? (splitWildAssist ? 55 : 130) : 70)));
          why.push(freeSplit
            ? (splitWildAssist
              ? `${split.text}——不过这是癞子凑的，抽一张癞子就解放出来，还能配炸弹/别的顺子，不算真拆`
              : `${split.text}——不过剩下的牌还能组回来，不算真拆`)
            : urgentSplit && split.kind === 'tonghua'
              ? `${split.text}——但对手快走完了，抢牌权更要紧`
              : `${split.text}——这一手要是没有非压不可的理由，过牌往往更划算`);
          facts.push({ k: 'softSplit', kind: split.kind, wildAssist: splitWildAssist,
            /* fix63-B：抽出的是否正是癞子本身——只有这种才算真"解放" */
            wildDrawn: !!(splitWildAssist && p.cards.some(c => isWildCard(c, lv))) });
        }
      } else {
        const mx = Math.max(...p.cards.map(c => ordOf(c, lv)));
        /* 2026-11-19（fix28，用户截图⑤"应该建议出三个2带对5才对"）：
         * 领出时用三张 2/级牌 拆炸弹凑三带二、带一副小对子——2 和小对子
         * 本来就是全场最难走的料，这 5 张一走清掉两门死牌，是"整着走"
         * 的正着，不算乱拆炸弹。仅限领出 + 三张是 2/级牌 + 带的是小对 +
         * 手数不变多。 */
        const trioOrd = p.t === 'trio2' ? orderOfRank(p.trio, lv) : 0;
        /* fix34（用户截图①"三个2带对7拆了炸弹2太亏"，对照 tip④"三个4带对7 手数一样"）：
         * 清死料奖励的真正边界是"同收益不拆炸优先"——存在不拆炸/不碰硬牌组、
         * 手数收益不低于此候选的其他走法时，拆炸组三带二让位（等价走法先走，
         * 炸弹留着管场面）。trio2BreaksBomb 只负责给这条让位一个专属解释。 */
        let trioNat = 0;
        if (p.t === 'trio2') {
          const cm = new Map();
          for (const c of p.cards) { if (isJoker(c) || isWildCard(c, lv)) continue; const r2 = rankOf(c); cm.set(r2, (cm.get(r2) || 0) + 1); }
          for (const [r2, n2] of cm) if (n2 === 3) trioNat = rankNatCnt.get(r2) || 0;
        }
        const trio2BreaksBomb = p.t === 'trio2' && (trioNat >= 4 || (trioNat === 3 && wildCnt >= 1));
        /* fix59-3（2026-12-01，img1"拆了炸弹，拿不到牌权，不值得"）：拆真炸凑
         * 三带二前先算"这手能不能稳拿牌权"——外面 K/A 的三头都没露面
         * （≥3 张）时，三带二可能被更大的压住：炸弹拆了、牌权还拿不到=双输。
         * 炸弹留着自己开才是稳拿牌权——"不要"的长期收益更好。
         * （级牌三头除外：级牌一般留着对子/单张收牌，极少有人凑三头。） */
        const biggerTrio2Outside = p.t === 'trio2' && (() => {
          for (let r = 3; r <= 15; r++) {
            if (r === lv || r === p.trio) continue;
            if (orderOfRank(r, lv) > orderOfRank(p.trio ?? 0, lv) && outsideNatOf(r) >= 3) return true;
          }
          return false;
        })();
        const trioNatCnt2 = rankNatCnt.get(p.trio) || 0;
        /* fix113（2026-12-24，用户图1"2222炸弹非常大了，变成三带二还可能被左右
         * AI炸了，还不如出个炸弹比如6666再出9"、图3"剩下的都是炸弹，还是先出
         * 炸弹拿头游要紧，这样拆炸弹可能拿不到头游"）：旧版把"三个2/级牌带小对"
         * 一律当"清两门死料"奖励，可当 2222 本身就是一门真炸（4 张同级牌，
         * 或 3 张自然级牌 + 未用的逢人配）时，凑三带二等于把最大的炸拆成普通
         * 一手——外面随便一个大三头或炸弹就能反压，牌权和炸一起丢。
         * 只有"没动到活炸"的 222/级牌三带二才算清死料。 */
        const breaksLiveBomb = trioNatCnt2 >= 4 || (trioNatCnt2 >= 3 && wildCnt >= 1);
        const bigTrio2Clear = isFree && p.t === 'trio2' && !breaksLiveBomb
          && (trioOrd === 2 || trioOrd === 16)
          && orderOfRank(p.pair ?? 99, lv) <= 11
          && after <= before
          && !sameGainCheaper(p);
        /* fix29：拆炸豁免的硬前提——没有代价更小的压制手段。
         * 桌上对Q、钢板 10-J 可拆出对10/对J 时，拆 A 炸弹出对A 永远"不值"；
         * 反过来手上只有这一条路能压（fix15 实例：5555 拆对5 压对K）才放行。
         * fix37（2026-11-22，用户截图"提示出10而不是8…最佳组牌方式就是
         * 两个8放在778899三连对、剩一个单牌8打出去——要看最佳组牌方式"）：
         * 拆炸判定此前只看"这组牌还能不能组回炸弹"，不看最佳组牌的账——
         * 三个8+癞子被守卫分组判成"准炸"，抽一张 8 就算"拆准炸"-800 淘汰；
         * 但最佳组牌里癞子本该去配同花顺、778899 只要两个 8——抽完手数不增
         * 反减，是"账面不亏"的假拆。→ after<=before（且不是 wildRefill 幻账）
         * 时按假拆轻罚放行，让这张牌回到正常比较里（出8还是出10再公平比）。 */
        /* fix39（2026-11-23）：假拆豁免只给"准炸弹"（三张+癞子）——那是
         * fix37 的场景（888+癞子，抽一张 8 手数账不亏，8 本来就是冗余张）。
         * 天然 4 张炸 / 同花顺 / 天王抽牌，手数账再好看也不能拿来当理由：
         * 账面"不亏"往往正是癞子顶位或分段重组的假象，牌一拆就真的组不回来
         * （用户："不要就是更好的选择"）。这类走 worthIt / keepBomb 两条路。 */
        const quasiBomb = !!bombRisk && bombRisk.total > bombRisk.cntNat;
        /* fix54-B（2026-11-30，用户截图"推荐拆炸弹非常愚蠢"）：这手碰到的是
         * 不是"真炸"（某 rank 天然 ≥4 张）——真炸拆了就真的没有了，跟
         * fix37 的"准炸假拆"是两回事。真炸+亏手（after>before）时，
         * "牌大压得住"不构成拆的理由：放过去对手拿牌权，也比白扔一个
         * 五炸强（fix41-A 同一门账）。 */
        const realBombTouched = (() => {
          const cm = new Map();
          for (const c of p.cards) {
            if (isJoker(c) || isWildCard(c, lv)) continue;
            cm.set(rankOf(c), (cm.get(rankOf(c)) || 0) + 1);
          }
          for (const [r2, n2] of cm) if (n2 >= 1 && (rankNatCnt.get(r2) || 0) >= 4) return true;
          return false;
        })();
        const bombSplitLose = realBombTouched && after > before && liveOppMin() > 5;
        /* fix61-A2（2026-12-02，img7"还在推荐拆同花顺，我要疯了…手数没变，
         * 跑了对3但失去同花顺，不如拿同花顺获得牌权再出33，这一手出去也拿
         * 不到牌权"）：拆天然同花顺凑三带二/三张时，"牌够大拆炸夺牌权"
         * （mx>=14）不构成拆的理由——同花顺压得过一切普通炸弹，拆出去的
         * 三带二还未必拿得到牌权（外面更大的三头/炸弹），等于双输。只有
         * ①出完就走（winsNow）②对手快走完（≤5张必须管）③手数真减
         * 才允许考虑。 */
        /* fix62-A（2026-12-02，img3"不可理喻，拆了同花顺而逢人配组牌放弃了"）：
         * 拆天然同花顺去组【同长度的普通顺子】是资产降级——同花顺压得过
         * 一切普通炸弹，普通顺子连小炸都压不过，哪怕手数减了一手也不值；
         * 降级拆一律按"亏账"处理。加上 fix61-A2 的手数账（after>=before）。
         * 仍允许：出完就走、对手快走完（≤5 张必须管）。 */
        /* fix63-B：癞子凑同花顺抽多张同理——开局/中盘（对手 >8 张）也按拆
         * 终结资产处理，不许拿"癞子解放"当免罪牌（对手牌还多时没有必要）。 */
        const wildThHardEarly = split && split.kind === 'tonghua' && splitWildAssist
          && !winsNow && liveOppMin() > 8
          && !p.cards.some(c => isWildCard(c, lv));
        const tearTonghuaNoGain = split && split.kind === 'tonghua' && (!splitWildAssist || wildThHardEarly)
          && (after >= before || p.t === 'shunzi' || p.t === 'liandui' || wildThHardEarly)
          && !winsNow && liveOppMin() > 5;
        const bestAcc = quasiBomb && !isFree && after <= before && (() => {
          try { return !structuralHit(myHand, p.cards, lv, guard).wildRefill; } catch { return true; }
        })();
        /* fix108：拆真炸只有在「确有必要」时才放行——
         *   ① 这手出完就上岸；② 对手已到危险线（≤5 张，口诀"逢五要管"）；
         *   ③ 清 222/级牌三带二两门死料（bigTrio2Clear，且无更便宜走法）。
         * "牌够大(mx>=14)"或"当下手数不涨"都不是拆掉一门真炸的理由：
         * 真炸整组本身就能压回来，拆开只剩散牌；放过去比白扔炸强。 */
        const bombTearNecessary = !!(winsNow || liveOppMin() <= 5 || bigTrio2Clear);
        const worthIt = bigTrio2Clear
          /* fix41-D：紧急口径 2 → 5（口诀"逢五要管"）——对手剩 ≤5 张时
           * 开炸/拆硬牌管住是标准打法（tips-audit A1）。
           * fix54-B：拆真炸且亏手（after>before）时不在此列——"牌够大"
           * 换不回一个真炸，放过去也比白扔炸强。
           * fix61-A2：拆天然同花顺凑牌型（tearTonghuaNoGain）也不在此列——
           * 同花顺压得过一切普通炸弹，"牌够大"换不来一个同花顺。
           * fix108：真炸必须过「确有必要」门槛，堵死 mx>=14 放行口子。 */
          || (!tearTonghuaNoGain && !isFree && (mx >= 14 || liveOppMin() <= 5)
              && !hasCheaperBeater(p) && !bombSplitLose
              && (!realBombTear || bombTearNecessary))
          || bestAcc;
        if (realBombTear !== null && !bombTearNecessary) {
          add('bombTearNoNeed', -800); keep = false;
          const usedN = p.cards.filter(c => !isJoker(c) && !isWildCard(c, lv)
            && rankOf(c) === realBombTear).length;
          why.push(`这手要从${rn(realBombTear, lv)}的 ${rankNatCnt.get(realBombTear)} 张真炸里抽 ${usedN} 张——对手最少的还有 ${liveOppMin()} 张，既不是收官也不必抢这手牌权；炸弹拆了就再也组不回来，宁可过牌，整炸留到该开的时候`);
          facts.push({ k: 'bombTearNoNeed', rank: realBombTear,
            nat: rankNatCnt.get(realBombTear), used: usedN, oppN: liveOppMin() });
          facts.push({ k: 'keepBomb' });   // 兼容既有账本口径：这手就是"留炸弹不打"
        } else if (bigTrio2Clear) {
          /* 2026-11-19：这手清掉的是全场最难走的两门牌——不罚反奖
           * （拆四张炸的代价远小于这手的价值，用户实测认可）。 */
          add('misc', 30);
          why.push(`拆四张炸凑三个${rn(p.trio, lv)}带对${rn(p.pair, lv)}——2 和小对子是全场最难走的牌，这 5 张一走清掉两门死料，大牌整着走是好棋`);
          facts.push({ k: 'bigTrio2Clear', trio: p.trio, pair: p.pair });
        } else if (tearTonghuaNoGain) {
          /* fix61-A2（img7 用户原话）：拆同花顺凑三带二/三张，手数没减、
           * 这手也未必拿得到牌权——跑了小对却失去同花顺，双输。
           * fix62-A（img3）：拆同花顺组普通顺子/连对更是资产降级——
           * 哪怕手数减一手，同花顺"比炸大"的地位没了，癞子组牌的本钱也丢了。 */
          add('assetTear', -800);
          keep = false;
          why.push(wildThHardEarly
            ? `这手是从癞子凑的同花顺里抽牌——开局/中盘抽走普通牌，癞子只能留在组里顶替，解放不出来；同花顺整组压得过一切普通炸弹，为一手牌把它拆散太不值`
            : p.t === 'shunzi' || p.t === 'liandui'
            ? `这手是把同花顺拆成普通${p.t === 'shunzi' ? '顺子' : '连对'}——纯亏：同花顺压得过一切普通炸弹，拆出来的顺子连小炸都压不过，手数就算减一手也换不回来；有逢人配在手里更该留着组牌，这手坚决不拆`
            : `这手要从同花顺里抽牌凑出去——手数没变（${before}→${after}），跑了一手小牌却把同花顺拆没了，而且三带二出去还未必拿得到牌权；同花顺整组自己就是最硬的牌权（压得过一切普通炸弹），留着整走、小对子后面跟着走，这手不值`);
          facts.push({ k: 'keepTonghua', trio: p.trio, pair: p.pair });
        } else if (bestAcc) {
          add('misc', -(25));
          why.push(`${split.text}——不过按最佳组牌算账：这手出去手数 ${before}→${after} 没变多，剩下的牌换个组法还能组回来，不算真拆${mx >= 14 ? '，这手还压得住桌上牌' : ''}`);
          facts.push({ k: 'bombFakeSplit' });
        } else if (worthIt) {
          add('misc', -(90));
          why.push(`${split.text}——但这手压得住、牌也够大，拆炸夺牌权是对的`);
          facts.push({ k: 'bombPress' });
        } else if (trio2BreaksBomb && trioNat >= 4 && biggerTrio2Outside) {
          /* fix59-3b（img1）：拆真炸凑三带二，外面还有更大的三头（拿不到牌权）
           * ——炸弹拆了、牌权还抢不到，双输。有同手数替代走法更说明不该拆
           * （旧版 !hasCheaperBeater 把这种"有替代"的情况放行了，正是 img1
           * 的场景）。炸弹留着自己开才是稳拿牌权，"不要"的长期收益更好。 */
          add('assetTear', -600);
          keep = false;
          why.push(`拆四张炸凑三个${rn(p.trio, lv)}带对${rn(p.pair, lv)}，这手还未必拿得到牌权——外面更大的三头（K/A）都没露面，被更大的三带二压住就白拆了；炸弹留着自己开才是稳拿牌权，这手不要的长期收益更好`);
          facts.push({ k: 'trio2RiskyBomb', trio: p.trio, pair: p.pair });
        } else if (trio2BreaksBomb && sameGainCheaper(p)) {
          /* fix51-K：小桌面拆炸跟牌轻罚放行——对手领小牌、大家都深时，
           * "同样手数收益不拆炸"的优先级降低，让打分自己权衡。 */
          if (smallTable) {
            add('misc', -(80));
            why.push(`拆${trioNat >= 4 ? '四张炸' : '准炸'}凑三个${rn(p.trio, lv)}带对${rn(p.pair, lv)}——对手领的是小牌、大家牌都还深，拆炸跟一手清 5 张可以接受，但炸弹没了后面要靠别的牌管场面`);
            facts.push({ k: 'bombBreakSmall', trio: p.trio, pair: p.pair });
          } else {
            add('misc', -(300)); keep = false;
            why.push(`拆${trioNat >= 4 ? '四张炸' : '准炸'}凑三个${rn(p.trio, lv)}带对${rn(p.pair, lv)}手数是 ${before}→${after}，但手里有同样手数收益、不用拆炸的走法——先走那个，这组炸留着管场面`);
            facts.push({ k: 'bombBreakTrio2', trio: p.trio, pair: p.pair });
          }
        } else if (smallTable && !bombSplitLose) {
          /* fix51-K：小桌面拆炸跟牌（如 KKKK 拆出 KKK 带对3 跟三个10）——
           * 轻罚放行，不再"宁可这手不打"一刀切。
           * fix54-B：只放行"不亏手"的拆炸——真炸拆了还多花一手，
           * 小桌面也不值（用户："推荐拆炸弹非常愚蠢"）。 */
          add('misc', -(150));
          why.push(`${split.text}——不过对手领的是小牌、大家牌都还深，拆炸跟一手整组清牌可以接受；代价是炸弹没了，后面要靠大牌管场面`);
          facts.push({ k: 'bombBreakSmall' });
        } else if (!isFree && (quasiBomb || splitQuasi) && p.t === 'single' && !winsNow
            && unseenBeaterCount(p, myHand, seen, lv) > 0) {
          /* fix134（2026-12-30，用户图1"外面还有2，拆了三个a出a不值得"）：
           * 拆准炸（三张A+逢人配坯子）抽单张出去，而这张单张外面还有级牌/王
           * 能压——牌权多半拿不到，准炸坯子倒是真没了，双输。旧版走
           * trio2LeftBigPair 的"账划算"轻罚 −50 让它照样出头，文案里
           * "账划算"与"拆了组不回去"自相矛盾。与"拆准炸凑三带二剩大对"
           * （出整组三带二、大对自己能走）区分开：那才是账划算，单张压不住
           * 不是。 */
          add('assetTear', -800); keep = false;
          why.push(`拆${split?.text?.includes('炸') ? '准炸' : `三${rn(p.rank ?? rankOf(p.cards[0], lv), lv)}`}抽单张出去，这张外面还有能压它的级牌/王——牌权多半拿不到，准炸坯子倒是真没了，双输；要么不要，要么出手里压得住的大单`);
          facts.push({ k: 'quasiTearBeatable', rank: p.rank ?? rankOf(p.cards[0], lv) });
        } else if (!isFree && (quasiBomb || splitQuasi) && after <= before && leftoverBigPair !== null) {
          /* fix58-4：拆准炸剩大牌——这组本来就是"三张+大对"的三带二坯子，
           * 出三张剩对K/A 自己是一手大牌走得掉，账划算，不按"拆炸"重罚。
           * （fix58-4b：triple 候选的 bombRiskOf 恒返回 null、quasiBomb 恒 false，
           * 准炸判定要兜 splitHard 的 split.kind==='bomb'——777+癞子拆出三个7 就是这条路。）
           * fix105：只限"准炸"（含逢人配的 3+1/3+2）——天然 4/5 张真炸拆了就是
           * 真没了（99999 拆三个9 只剩对9），手数不降、牌权也拿不到，归下面
           * assetTear 重罚；不再拿"准炸账划算"替它开脱。 */
          add('misc', -(50));
          why.push(`拆准炸跟这手——${split ? split.text.replace(/^这手/, '这组').replace('——宁可这手不打', '') : ''}剩下的对${rn(leftoverBigPair, lv)}够大、自己就是一手牌走得掉，这组本来就是三带二的坯子，账划算`);
          facts.push({ k: 'trio2LeftBigPair', pair: leftoverBigPair });
        } else {
          add('assetTear', -800);
          keep = false;
          why.push(`${split.text}——宁可这手不打`);
          facts.push({ k: 'keepBomb' });
        }
      }
    }

    /* 结构保护（2026-11-14 改为权衡，用户反馈"不要破坏结构优先级过高，有时必须破坏结构"）：
     * 拆结构值不值得，看三件事——
     * ① 出完这一手手数有没有真降（after < before：拆了换少一手，值得）；
     * ② 对手是不是快走完了（牌权比结构值钱）；
     * ③ 拆完剩下的牌还能不能组回来（能组回来 = 没真拆，轻罚）。
     * 值得拆 → 罚分打 2 折并说明为什么；领出探路小牌 → 打 3 折并明说代价；否则全额罚。 */
    if (st.penalty && !split) {
      const urgent = liveOppMin() <= 2;
      /* 2026-11-16（用户："破坏结构未必是坏事，要考虑最佳组牌"）——
       * 拆软结构（顺子/连对/钢板/三张/对子）值不值得，最终看"最佳组牌"的账：
       * 出完这手剩牌的最佳手数没有变多（after <= before），说明剩下的牌
       * 换个组法手数一样、结构等于还能组回来——这就不算真拆，罚分大幅缩水；
       * 手数真变多才全额罚。
       * 硬结构（同花顺/炸弹/天王）抽一张就组不回来，仍按重罚，
       * 且"手数下降"不再构成拆它们的理由——只有对手快走完才值得（图5 实例：
       * 为了凑三带二拿 ♠Q 拆同花顺，明明有不拆的三带二）。 */
      /* fix36（2026-11-22）：癞子凑的同花顺不算硬结构——抽走普通牌后癞子解放，
       * 剩牌还能重组，按软结构走"能不能组回来"的账。 */
      const hardKind = st.kind === 'saturn' || st.kind === 'bomb'
        || (st.kind === 'tonghua' && !st.wildAssist);
      /* 2026-11-18（fix27，用户实测"对10 拆三10带对5，声称手数 12→9，一键组牌算出来是 11→12"）：
       * 这一拆要是靠把游离癞子填进被拆的结构才"组得回来"，那 minHands 给出的
       * after 就是假象——癞子重新组牌（补炸弹/补三张）把账面手数压低了，
       * 实际是吃掉了配炸弹/同花顺的本钱。→ 有 wildRefill 时不许拿 after<before
       * 当"值得拆/还能组回来"的依据，按真拆全额罚。 */
      const phantom = !!st.wildRefill;
      const regroupable = !hardKind && !phantom && after <= before;
      const worthIt = urgent || (!hardKind && !phantom && after < before);
      if (worthIt) {
        add('misc', Math.floor(st.penalty / 5));
        const gain = after < before ? `出完这一手手数从 ${before} 降到 ${after}` : `对手只剩 ${liveOppMin()} 张，抢牌权比留结构更要紧`;
        why.push(`${(st.text || '拆了结构').replace(/^这手[会把拆]*/, '').replace(/——.*$/, '')}——这一步${gain}，值得拆`);
        facts.push({ k: 'worthBreak' });
      } else if (regroupable && isFree && TIER(p) === 0 && st.kind) {
        add('misc', Math.floor(st.penalty / 6));
        const gTxt = [...new Set(st.group.map(c => rankOf(c)))].sort((a, b) => a - b).map(r => rn(r, lv)).join('');
        why.push(`出这张等于把${st.text.split('——')[0].replace(/^这手/, '')}（${gTxt}）拆开——不过最佳组牌手数不变（剩下的牌还能组回来），不算真拆；小单张先探路占便宜`);
        facts.push({ k: 'leadBreak' });
      } else if (isFree && TIER(p) === 0 && st.kind && p.cards.length <= 2) {
        /* 领出探路 3 折只适用于单张/对子——成把的牌（三带二/顺子）拆结构去凑
         * 没有探路价值，按全额罚（图5 实例：三个Q带对3 拆同花顺） */
        add('misc', Math.floor(st.penalty / 3));
        const gTxt = [...new Set(st.group.map(c => rankOf(c)))].sort((a, b) => a - b).map(r => rn(r, lv)).join('');
        why.push(`出这张等于把${st.text.split('——')[0].replace(/^这手/, '')}（${gTxt}）拆开——${after > before ? `拆完要多走一手（${before}→${after}）` : '拆完还能组回来'}。权衡：小单张最难被接，先探路占便宜；${st.kind === 'liandui' ? '三连对' : st.kind === 'gangban' ? '钢板' : st.kind === 'shunzi' ? '顺子' : st.kind === 'triple' ? '三张' : '对子'}留着等有牌权时整走`);
        facts.push({ k: 'leadBreak' });
      } else if (!isFree && st.kind === 'pair'
        && (st.group || []).length === 2 && st.group.every(c => isJoker(c))
        && unseenBeaterCount(p, myHand, seen, lv) === 0) {
        /* fix54-C（2026-11-30，用户截图"跟单K手握对王当然可以出大王"）：
         * 跟牌抽一张王、而它上去没人接得住（外面的王已出尽）时，
         * "拆对王"不算拆罪——王对留着不会更硬，必拿的牌权比形式上的
         * 整组值钱。按 5 折轻罚放行。 */
        add('misc', Math.floor(st.penalty / 5));
        why.push('抽一张王上去——它上去没人接得住、必拿牌权，王对留着也不会更硬，不算拆罪');
        facts.push({ k: 'jokerPairBreakSafe' });
      } else if (!isFree && (st.kind === 'liandui' || st.kind === 'gangban')
          && liveOppMin() > 5 && !winsNow && p.cards.length <= 2
          /* fix128（2026-12-28，用户"要敢于拆牌，根据最佳组牌来拆"）：零拆损
           * （抽走后残余成员重排另有归宿 / 残余为空）时不算真拆——放行走
           * regroupable 轻罚路径；真拆出孤张才按硬红线劝不要。 */
          && !noNewOrphans(p)) {
        /* fix63-E（2026-12-04，用户 img6"拆三连对不值啊"）：跟小单/小对从
         * 现成三连对/钢板里抽一张——连对/钢板六张一次走、是整组资产，抽
         * 一张出去剩下的更难走，牌权还没必要抢。旧版走 regroupable 只罚
         * 十几分被"手数没变"盖过，这里直接按硬红线劝不要。 */
        add('keepLiandui', -150); keep = false;
        why.push(`这张是从${st.kind === 'liandui' ? '三连对' : '钢板'}里抽出来的——${st.kind === 'liandui' ? '连对' : '钢板'}六张一次走、是整组硬牌，抽一张出去剩下的反而更难走；对手还深（最少的 ${liveOppMin()} 张），为一手小牌拆整组不值，宁可先过`);
        facts.push({ k: 'keepLiandui', kind: st.kind });
      } else if (regroupable) {
        add('misc', Math.floor(st.penalty / 4));
        const remain = remainTopLabel(rest);
        why.push(`这手从结构里抽了牌——不过最佳组牌手数没变，剩下的牌还能组回来${remain ? `（比如还能组出${remain}）` : ''}，不算真拆`);
        facts.push({ k: 'softRegroup' });
      } else {
        add('misc', st.penalty);
        if (st.text) why.push(st.text);
        facts.push({ k: 'structHit' });
      }
    } else if ((st.whole || st.pairWhole) && !split) {
      add('misc', 14);
      if (isFree) why.push(st.pairWhole && !st.whole
        ? '对子是手上三张里整对拿的——三张剩一张变散张，但奉献对整着用不亏'
        : '这是手上现成的整组（一键理牌就是这么分的），整着走别拆');
      facts.push({ k: 'whole' });
    }

    // 现成的组优先：手上已经组好的牌型（不拆结构、不借王/癞子、不含大牌）提示里排前面——
    // "明明有组好的牌非要给其他建议"就是缺了这一条
    /* 2026-11-17：自然 2（非级牌）是全场最小的牌，"现成的对2/三个2"也算
     * natural——旧版 rankOf<13 把 2 当大牌排除（用户反馈"把不是级牌的2看成大牌"）。
     * fix89（2026-12-13）：级牌本身也算"现成的组"是错的——它压 A，是最大的
     * 普通牌，走掉它等于自废一张封顶对子/三张。旧条件 rankOf<13 会把打6 的
     * 一对级牌6 当小牌 +16 分并劝"先走现成的"（文案口径与 mx 的比较序矛盾）。 */
    const natural = !brk && !st.penalty && p.cards.every(c => !isJoker(c) && !isWildCard(c, lv)
      && rankOf(c) !== lv && (rankOf(c) < 13 || rankOf(c) === 15));
    if (natural && (isFree || gain >= 0)) { add('misc', 16); if (isFree) why.push('这是手上现成的组，不拆不借，先把现成的走掉'); facts.push({ k: 'natural' }); }

    // 领出"先小后大"：小牌先清干净，大牌留控场（比较序：2 最小 → 最该先走）
    if (isFree && TIER(p) === 0) {
      const mx = Math.max(...p.cards.map(c => ordOf(c, lv)));
      /* fix45-H（2026-11-25，用户"残局要考虑左右AI还有什么牌，尽量出大牌
       * 夺取牌权而不是出小牌"）：残局（对手 ≤8 张）时小牌探路的收益大减
       * ——这时探路已没有意义，牌权才是命：出大牌让对手接不住，才能把
       * 节奏攥在自己手里。小牌加成乘 0.35、大牌（mx>10）反而加分。 */
      const lateGame = liveOppMin() <= 8;
      add('misc', Math.max(0, 12 - mx) * (early ? 2 : 1.5) * (lateGame ? 0.35 : 1));
      if (lateGame) add('misc', Math.max(0, mx - 8) * 6);
      if (natural && mx <= 9 && !lateGame) why.push('小牌先走干净，别留到残局被卡死');

      /* fix45-I（2026-11-25，审计局14/17/39：对手只剩 1 张还领小单，手里明明
       * 有更大的单张——领小单=直接送他走完。残局表已把单张硬封杀（-260），
       * 但当手上全是单张没有别的型可领时，兜底会按基础分挑最小——这里把
       * 罚分分级：非最大单张额外重罚，最大单张反而奖励，兜底自然选对。 */
      /* fix59-7（2026-12-01，img10"这里当然从最大的8开始出"）：对手只剩
       * 1~2 张（一手对子/顺子就可能走完）时，手上全是单张也必须从最大的
       * 领——领小单直接送他接牌权走人。旧版只管"剩1张"，剩2张照旧先小后大。 */
      if (liveOppMin() <= 2 && p.t === 'single') {
        const ord0 = p.cards.some(isJoker) ? 20 : orderOfRank(rankOf(p.cards[0]), lv);
        const maxOrd = Math.max(...myHand.filter(c => !isWildCard(c, lv))
          .map(c => (isJoker(c) ? 20 : orderOfRank(rankOf(c), lv))), 0);
        /* fix71-J（2026-12-07，img8"是可以从小单张出气的，再用2压，尾盘不是说
         * 一定从大牌出起的"）：尾盘 ≤3 张、手里还留着封顶单张（级牌/王）时，
         * 小单不是"送牌"而是"钓牌"——他压上来正好用封顶压回，最后一张走完；
         * 反过来先把封顶打掉，剩下两张小牌都没牌权。 */
        const capLeft = myHand.some(c => !p.cards.includes(c)
          && (isJoker(c) || orderOfRank(rankOf(c), lv) >= 16));
        const bait = myHand.length <= 3 && capLeft && ord0 <= 13;
        if (ord0 < maxOrd && !bait) {
          add('leadSmall', -150);
          why.push(`对手只剩${liveOppMin()}张——领小单等于送他接牌权走完，要么领最大的单张、要么换他接不了的牌型`);
          facts.push({ k: 'feedRisk' });
        } else if (ord0 < maxOrd) {
          add('misc', 16);
          why.push(`对手只剩${liveOppMin()}张也别怕这张小单——他压上来，我手里的封顶单张正好压回去，最后一张跟着走完；先把封顶打掉才是真送`);
          facts.push({ k: 'endBait', rank: rankOf(p.cards[0]) });
        } else add('misc', 30);
      }

      /* fix44-B（2026-11-24，用户截图"不理解为什么不出对4，小的为什么要后面走"）：
       * 领出对子/三张是"送门探路"不是"压人"——同型里还有更小的候选、手数一样时
       * 就该出小的：小的同样能探路，大的留在手里关键时刻还能压一手。
       * "大牌先稳住这一轮，小的后面再走"对领出不成立（对跟牌才成立）。 */
      if ((p.t === 'pair' || p.t === 'triple') && !lateGame) {
        const oMine = orderOfRank(rankVal(p, lv), lv);
        const smaller = top.some(q => q !== p && q.t === p.t
          && orderOfRank(rankVal(q, lv), lv) < oMine
          && (afterCache.get(q) ?? 99) <= after);
        if (smaller) {
          add('misc', -(18));
          why.push('同型的更小候选手数一样——领出按先小后大，出小的探路，大的留着压人');
          facts.push({ k: 'leadBigSame', t: p.t });
        }
      }

      /* fix57-J（2026-12-01，用户截图"出顺子45678更稳吧，顺子毕竟比对小5
       * 这种双牌组成的概率小"）：自由出牌、手数收益相同时，中小对子（≤10）
       * 让位给整组顺子——两副牌同点有 8 张，外面能凑出更大对的门数远多于
       * 能凑出更大顺的门数；顺子一次还多清 3 张。 */
      if (p.t === 'pair' && TIER(p) === 0
          && orderOfRank(rankVal(p, lv), lv) <= 10
          && top.some(q => q !== p && q.t === 'shunzi'
            && (afterCache.get(q) ?? 99) <= after
            && Math.max(...q.cards.map(c2 => ordOf(c2, lv))) <= 10)) {
        add('misc', -(22));
        why.push('同样手数收益下整组顺子更稳——对子两副牌有 8 张、被更大对压的概率大，顺子被压概率小，一次还多清三张');
        facts.push({ k: 'straightOverPair' });
      }

      /* fix57-H2（2026-12-01，用户截图"这是收尾阶段了，当然应该尽量出大牌
       * 拿牌权啊，出对J很危险，出45678再用10JQKA收或者出778899都更合适"）：
       * 收官（对手 ≤8 张）领中小对子（<级牌）多半马上被更大的对反压——
       * 牌权就是命。有同样手数收益的整组顺子/连对/钢板、或大牌候选时，
       * 中小对让位。 */
      /* fix105（2026-12-20，用户"这里不该推荐出对K吧，后面对9怎么走啊应该
       * 出对9用对A收，单牌小6更不推荐"）：残局自由领对子——手里还捏着能收
       * 牌权的大对（A/级牌，未锁在硬牌里）时，先领小对钓、大对留着收；先领
       * 大对，被更大的对压住后小对就再也走不掉了。旧版 lateGame 的大牌加分
       * 把对K顶到第一，还让 endPairRisky 反过来罚对9——两头都反了。 */
      if (lateGame && p.t === 'pair' && TIER(p) === 0
          && orderOfRank(rankVal(p, lv), lv) < 16) {
        const pOrd0 = orderOfRank(rankVal(p, lv), lv);
        const rest1 = myHand.filter(x => !p.cards.includes(x) && !isJoker(x));
        const freeRest = rest1.filter(c => !guard.hard.some(g => g.cards.includes(c)));
        const cntRest = new Map();
        for (const c of freeRest) {
          const r0 = rankOf(c);
          cntRest.set(r0, (cntRest.get(r0) || 0) + 1);
        }
        let catcher = null;
        for (const [r0, n0] of cntRest) {
          if (n0 >= 2 && orderOfRank(r0, lv) >= 14
              && (catcher === null || orderOfRank(r0, lv) > orderOfRank(catcher, lv))) catcher = r0;
        }
        const catcherOrd = catcher !== null ? orderOfRank(catcher, lv) : -1;
        const smallerSame = top.some(q => q !== p && q.t === 'pair' && TIER(q) === 0
          && orderOfRank(rankVal(q, lv), lv) < pOrd0
          && (afterCache.get(q) ?? 99) <= after);
        const isBigLead = pOrd0 >= 14 || (catcher !== null && pOrd0 >= catcherOrd);
        if (isBigLead && smallerSame) {
          const smallR = top.filter(q => q !== p && q.t === 'pair' && TIER(q) === 0
            && orderOfRank(rankVal(q, lv), lv) < pOrd0
            && (afterCache.get(q) ?? 99) <= after)
            .sort((a, b) => orderOfRank(rankVal(a, lv), lv) - orderOfRank(rankVal(b, lv), lv))[0];
          const smallRank = smallR ? rankOf(smallR.cards[0]) : rankOf(p.cards[0]);
          if (catcher !== null && pOrd0 === catcherOrd) {
            add('misc', -(30));
            why.push(`对${rn(rankOf(p.cards[0]), lv)}是收牌权的本钱，不该先领掉——先出对${rn(smallRank, lv)}钓对手，对${rn(catcher, lv)}留在手里收回来`);
            facts.push({ k: 'leadCatcherPair', rank: rankOf(p.cards[0]), smaller: smallRank });
          } else {
            add('misc', -(30));
            why.push(`先出对${rn(rankOf(p.cards[0]), lv)}会把收牌权的大对打早了——对手用更大的对压住后，对${rn(smallRank, lv)}就再也走不掉；先领对${rn(smallRank, lv)}钓，对${rn(catcher !== null ? catcher : rankOf(p.cards[0]), lv)}留着收牌权`);
            facts.push({ k: 'leadBigPairFirst', rank: rankOf(p.cards[0]), smaller: smallRank,
              catcher: catcher !== null ? catcher : rankOf(p.cards[0]) });
          }
        } else if (catcher !== null && pOrd0 < catcherOrd && !smallerSame) {
          add('misc', 12);
          why.push(`先领对${rn(rankOf(p.cards[0]), lv)}钓一手——被压了下一手对${rn(catcher, lv)}收回来，有打有收`);
          facts.push({ k: 'pairBaitCatch', rank: rankOf(p.cards[0]), catcher });
        }
        /* 手里有能收牌权的大对时，小对先出不算"送牌权"（被压了对A收回来），
         * endPairRisky 不再罚它；没有大对可收才罚。 */
        const hasCatcher = catcher !== null && pOrd0 < catcherOrd;
        const saferEnd = !hasCatcher && top.some(q => q !== p && (afterCache.get(q) ?? 99) <= after
          && ((q.t === 'shunzi' || q.t === 'liandui' || q.t === 'gangban')
            || Math.max(...q.cards.map(c2 => ordOf(c2, lv))) >= pOrd0 + 4));
        if (saferEnd) {
          add('misc', -(30));
          why.push('收官阶段牌权就是命——中小对子出去多半马上被更大的对压住；有对手接不住的整组（顺子/连对）或大牌，出那个');
          facts.push({ k: 'endPairRisky' });
        }
      }

      /* 清散张（v0.14）：散牌先走、越小越先走——这是开牌的第一原则。
       * 散张留在手上不会自己变少，越到后面越碍事；先出它还能顺带探一探外面的牌型。
       * fix41-C：王不是"散牌"——单张小王是抢牌权的本钱（双王还是天王炸），
       * 把它当孤张清掉是误导。 */
      const ln = looseUsed(guard, p.cards.filter(c => !isJoker(c)));
      if (ln) {
        add('misc', clearLooseValue(guard, p.cards, lv, c => ordOf(c, lv)));
        facts.unshift({ k: 'clearLoose', n: ln, all: ln === p.cards.filter(c => !isJoker(c)).length });
        if (ln === p.cards.length && p.cards.length === 1 && mx <= 9
            && !why.some(w => w.includes('散'))) {
          why.push('这是手上最散的那张孤张，先清出去——留着到残局就是一张出不掉的牌');
        }
      } else if (p.t === 'single' && guard.singles >= 1 && !isBoom(p)) {
        /* 2026-11-12（用户反馈"出3不合理应该出6"）：这张不在散张里——它在
         * 顺子/三带二这些结构组里有位置，而手上还有真散张没清。
         * 先走结构牌等于自己拆自己的路，真散张才该先走（两个小单张，不打不健康）。
         * fix52-B（2026-11-29，用户截图"这里3留给333好像更合适"）：取消
         * "最小牌豁免"——三个3 的那张 3 也是"结构里有位置"，它再小也不当
         * 探路料：按最佳组牌讲，三张留成 333 整组（还能带对/凑炸）比拆一张
         * 出去值钱。手上一个真散张都没有时，领结构里的最小牌仍是唯一
         * 合理选择（此时 guard.singles===0，不进本分支）。 */
        const g0 = guard.groups.find(g => g.cards.includes(p.cards[0]));
        add('misc', -(16));
        why.push(g0 && g0.kind === 'triple'
          ? `三个${rn(rankOf(p.cards[0]), lv)}是一手整组（还能带对/凑炸），别拆一张出去探路——先走真散张（口诀"两个小单张，不打不健康"）`
          : '这张在结构里有位置（顺子/三带二要用它），先走真散张，别拆自己的路');
        facts.push({ k: 'structSingle' });
        if (ordOf(p.cards[0], lv) === minFreeOrd && !structKeepNote) {
          structKeepNote = { rank: rankOf(p.cards[0]), kind: g0 ? g0.kind : 'struct' };
        }
      }
      /* 开局探路（v0.14）：牌局前段先丢一张最小的出去，看外面谁接、用什么型接，
       * 这一手换回来的信息比它本身的值钱——这是掼蛋开牌的标准打法 */
      if (early && p.t === 'single' && mx <= 9) {
        add('misc', 12);
        facts.push({ k: 'probe', rank: p.rank });
        /* fix36（2026-11-22，用户"单6小牌而且有王可以收"）：开局领小单被压也不亏——
         * 手里握着王，被压一手后还能用王/炸抢回来，牌权丢不了。 */
        if (myHand.some(c => isJoker(c))) {
          add('misc', 8);
          facts.push({ k: 'recapture' });
        }
      }
      /* fix111（2026-12-23，用户图6"这里可以出10啊，因为准炸弹10基本不可能组了，
       * 逢人配已经用在最佳组牌的同花顺里了"）：三张同点里有两张已经压在
       * 顺子/连对/三带二/同花顺里，第三张是散在外面的孤张，而唯一的逢人配
       * 已被最佳组牌的同花顺占用——这个"准炸"根本组不回来。这张孤张就该
       * 按真散张尽早清掉，不能因为牌面像炸坯子而压在手里。 */
      if (isFree && early && p.t === 'single' && !brk && !st.penalty) {
        const c0 = p.cards[0];
        const r0 = rankOf(c0);
        const g0 = (guard.groups || []).find(g => g.cards.includes(c0));
        const wildLockedHard = wildCnt > 0 && (guard.hard || []).some(g =>
          ['tonghua', 'saturn', 'bomb'].includes(g.kind)
          && g.cards.some(c => isWildCard(c, lv)));
        const peersInStruct = (guard.groups || []).some(g => g.kind !== 'single'
          && g.cards.some(c => !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === r0));
        if (!isJoker(c0) && !isWildCard(c0, lv) && rankNatCnt.get(r0) === 3
            && g0 && g0.kind === 'single' && wildLockedHard && peersInStruct) {
          /* fix142（2027-01-01，用户截图"不理解为什么不出最小的单张8，也没解释"）：
           * 旧版无条件 +72 分，把比它更小的真散张（8）和现成整组（对3）一起压过去——
           * 散牌"越小越先走"被倒挂，且 explain 没有 deadQuasiLoose 的文案，玩家
           * 看不到那 72 分，只看到一句"9 是最散的孤张"。现在只有手上还压着 ≥2 张
           * 比它更小的真散张（清小散要排队，先把这个假炸坯清掉，probe-v111 图6：
           * 3/4 两张小散 + 死准炸10）才给这 72 分；只有一张更小散张（8）时按大小
           * 顺序先清小的，不给分，只留账本与解释。 */
          const smallerLoose = [...(guard.loose || [])].filter(c => !isJoker(c) && !isWildCard(c, lv)
            && orderOfRank(rankOf(c), lv) < orderOfRank(r0, lv)).length;
          if (smallerLoose >= 2) add('misc', 72);
          why.push(`三个${rn(r0, lv)}凑不成准炸——逢人配已经用在最佳组牌的同花顺里，这张${rn(r0, lv)}是散在外面的孤张，按真散张尽早清掉，别把它当炸弹坯子留着`);
          facts.push({ k: 'deadQuasiLoose', rank: r0 });
        }
      }
      /* fix59-6（2026-12-01，img2/img6"出对4/对5是因为有对A可以收-这个没说"）：
       * 领小对探路，手里还捏着不拆结构的大对（A/级牌）——被压一手下一手
       * 用对A收回来，正是"有打有收"。把这条账记进 facts，explain 讲出来。 */
      /* fix77（2026-12-09，用户"对子3可以用对2级牌收"）：只要不是拆同花顺/
       * 天王/真炸，拆软结构（顺子/连对）出小对也把这笔账讲出来——手上那对
       * 级牌/A 真的能把它收回来，这是玩家自己算出"这手安全"的依据。
       * 加分口径不动（仍只在不拆结构时 +10），只放宽"讲不讲"。 */
      const hardTear77 = st.kind === 'tonghua' || st.kind === 'saturn' || st.kind === 'bomb';
      if (isFree && p.t === 'pair' && ordOf(p.cards[0], lv) <= 11 && !hardTear77) {
        const rest = myHand.filter(x => !p.cards.includes(x));
        /* fix62-D（2026-12-02，img6"出对2…有对级牌可能可以收"）：对级牌的
         * 本钱可能是"天然级牌+逢人配"——癞子本身 rankOf 就是级牌，算进大对
         * 计数（它当级牌用收牌权正是本职，不算浪费）。 */
        /* fix96-A（用户"把技巧实现彻底到位"继续审计）："手里有对A能收"必须是
         * **两张都能单独/成对打出**的真对子。旧判据只数点数：一张 ♥A 锁在同花顺
         * （♥10JQKA）里、另一张 ♠A 散着，也被当"对A"加 +10 并讲"用对A收回来"——
         * 真要收就得拆同花顺，根本收不回。与 fix95 的"锁死三A"同一个盲区。 */
        const bigInHard = (c) => guard.hard.some(g => g.cards.includes(c));
        const bigPairCard = rest
          .filter(c => !isJoker(c) && !bigInHard(c) && orderOfRank(rankOf(c), lv) >= 14
            && rest.filter(x => !isJoker(x) && !bigInHard(x)
              && orderOfRank(rankOf(x), lv) === orderOfRank(rankOf(c), lv)).length >= 2)
          .sort((a, b) => orderOfRank(rankOf(b), lv) - orderOfRank(rankOf(a), lv))[0];
        const bigPair = !!bigPairCard;
        if (bigPair) {
          if (!brk && !st.penalty) add('misc', 10);
          /* fix77：把这门"能收牌权的大对"具体是哪一门带出去——玩家说的是
           * "对3可以用对2级牌收"，文案里写死"对A/对级牌"就不准了。 */
          facts.push({ k: 'recapturePair', soft: !!(brk || st.penalty), rank: rankOf(bigPairCard) });
        }
      }
      /* fix62-E（2026-12-02，img2"这里该跑小单牌7啊"）：级牌对是收牌权的
       * 本钱（跟着补牌权用），不是清手的小对——中盘（>10 张）领出级牌对，
       * 而手上还有"抽走不拆任何结构"的散张小单时，先跑散张。 */
      if (isFree && p.t === 'pair' && ordOf(p.cards[0], lv) === 16
          && myHand.length > 10 && !brk && !st.penalty) {
        const loneSmall = myHand.filter(x => !p.cards.includes(x)).find(x => {
          if (isJoker(x) || isWildCard(x, lv)) return false;
          if (orderOfRank(rankOf(x), lv) > 10) return false;
          try { return structuralHit(myHand, [x], lv, guard).penalty <= 0; } catch { return false; }
        });
        if (loneSmall) {
          add('misc', -(30));
          why.push(`级牌对留着收牌权用（被压了它能收回来），别当普通对子清手——手上还有不拆任何组的散张小单（${rn(rankOf(loneSmall), lv)}）可以先跑`);
          facts.push({ k: 'levelPairLead', rank: rankOf(loneSmall) });
        }
      }
      /* fix49-D（2026-11-26，用户"第一手还是考虑出单牌8，可以有打有收-用大王收"）：
       * 开局领出、手里有王、有不出结构的中单张（6~J）时优先领它——被压了
       * 下一手大王把牌权收回来，有打有收；连对/三带二整组留着有牌权时一次清，
       * 比现在就摊开更稳（有王兜底，单张被压也不亏）。 */
      if (isFree && early && p.t === 'single' && !brk && !st.penalty
          && ordOf(p.cards[0], lv) >= 6 && ordOf(p.cards[0], lv) <= 12
          && myHand.some(c => isJoker(c))) {
        add('misc', 18);
        why.push('领中单张探路——被压了下一手大王把牌权收回来，有打有收；连对/整组留着有牌权时整走');
        facts.push({ k: 'recapture' });
      }
      /* fix94（2026-12-14）：技巧页《双贡局首攻出单张》——双贡局（两家都进过贡）
       * 双方都是弱势方，首攻出单张把牌权递给搭档让他先走；但王别首攻——双贡局
       * 王是全场最大的控制张，先出等于把收牌权的手段交出去。
       * 以前 ctx 里连进贡字段都没有，这条技巧只能被"开局领最小牌探路"冒名引用。 */
      if (isFree && firstLead && doubleTribute && p.t === 'single') {
        if (p.cards.some(c => isJoker(c))) {
          add('misc', -(30));
          why.push('双贡局首攻别出王——王是全场最大的控制张，先出等于把收牌权的手段交出去；出小单张把牌权递给对家');
          facts.push({ k: 'doubleTributeNoJoker', rank: rankOf(p.cards[0]) });
        } else {
          add('doubleTributeLead', 30);
          why.push('双贡局（两家都进过贡、都是弱势方）首攻出单张——对家随便一张大牌就能接走，先把牌权递给他');
          facts.push({ k: 'doubleTributeLead', rank: rankOf(p.cards[0]) });
        }
      }
      /* fix58-12（2026-12-01，用户截图"对家已经走完……101010jjj和qqkkaa都比5
       * 合适"）：对家已走完＝单主打法，对手还都一把牌（≥10张）时领最小的
       * 孤张多半被压、白丢一次牌权——该用三张/三带二/钢板/连对整组抢权冲二游。
       * "两个小单张不打不健康"是前期口诀，单主打法不适用。 */
      {
        const partnerDone0 = (counts[partnerSeat] ?? 27) === 0;
        if (isFree && partnerDone0 && liveOppMin() >= 10 && after >= 2) {
          if (p.t === 'single' && ordOf(p.cards[0], lv) <= 10) {
            add('misc', -(60));
            why.push('对家已走完，这局只剩你自己——领小单张多半被压、白丢一次牌权；用三张/三连对/顺子整组抢权，冲二游');
            facts.push({ k: 'soloLeadBig' });
          } else if (['triple', 'trio2', 'gangban', 'liandui'].includes(p.t)) {
            add('misc', 14);
            facts.push({ k: 'soloLeadBig' });
          }
        }
        /* fix58-2（2026-12-01，用户"对家就剩两张牌，送他头游"）→ fix148 重定口径：
         * 与实战 AI fix147 R1 喂头游领单**同口径**——对家剩 1~2 张时自由领出
         * 领最小单张喂他上手（他接住后自己领最后一张就走完，或剩 1 张再喂一手）；
         * 对子/多张他一张跟不了（除非他手里恰好是对子——那是赌，feed-breakdown
         * 实测领小单(3-7)能接率 66.7%、领级牌+ 只有 6.3%）。旧版"剩 2 领对子优先"
         * 与实战 AI 相反，两套 AI 必须同口径（fix67）。豁免：手上无孤立散单
         * （全是 ≥2 张同点/结构里）时不强制——硬拆结构领单不值，领对子/整组照常。 */
        else if (isFree && (counts[partnerSeat] ?? 27) === 2 && after >= 1) {
          if (p.t === 'single') {
            const big = ordOf(p.cards[0], lv) >= 12;
            const isolated = !brk
              && myHand.filter(x => rankOf(x) === rankOf(p.cards[0])).length === 1;
            if (big) {
              add('misc', -55);
              why.push('对家只剩 2 张，领大牌他接不住（能接率不到一成）——领最小单张喂他上手');
              facts.push({ k: 'partnerFeedPlan', n: 2 });
            } else if (isolated) {
              add('misc', 42);
              why.push('对家只剩 2 张——领最小单张喂他接牌权冲游：他接住后自己领最后一张就走完');
              facts.push({ k: 'partnerFeedPlan', n: 2 });
            }
          } else if (myHand.some(x =>
              !isJoker(x) && !isWildCard(x, lv) && rankOf(x) !== lv
              && myHand.filter(y => rankOf(y) === rankOf(x)).length === 1)) {
            /* 手上有孤立散单——单张能喂，对子/多张让位 */
            add('misc', -48);
            why.push('对家只剩 2 张，对子/多张他一张跟不了——领单张喂他');
            facts.push({ k: 'partnerFeedPlan', n: 2 });
          }
        }
        /* fix58-2b（img2 后半句"如果对家只剩一张牌，那就要出单牌9"）：
         * 对家就剩 1 张时正好反过来——领小单张他随便一张大牌就能接走头游。
         * 这是团队最优（对家头游后自己冲二游），奖励给足（+45）；对手都不急
         * （≥6 张）时，不带他玩的其他领出路线（整组/大牌/散张）统一轻罚让位。 */
        else if (isFree && (counts[partnerSeat] ?? 27) === 1
            && p.t === 'single' && ordOf(p.cards[0], lv) <= 12) {
          add('partnerFeedSingle', 45);
          why.push('对家就剩 1 张——领单张他随便一张大牌就能接走头游，正是喂他的牌');
          facts.push({ k: 'partnerFeedPlan', n: 1 });
        } else if (isFree && (counts[partnerSeat] ?? 27) === 1
            && rest.length > 0 && liveOppMin() >= 6) {
          add('misc', -(35));
          why.push('对家就剩 1 张——这手不带他玩：领小单张他一把就能接走头游，牌权留给喂他那手');
          facts.push({ k: 'partnerFeedPlan', n: 1 });
        }
      }
      /* fix58-13（2026-12-01，用户截图"这里不出777才是拆了777出对7不可理喻"）：
       * 自由牌里对子候选若是从三个同点里拆的（手数还一样），重罚——整组
       * 三个X走，剩下的牌更好组，拆完剩一张孤X更难走。 */
      if (isFree && p.t === 'pair'
          && !p.cards.some(c => isJoker(c) || isWildCard(c, lv))) {
        const r0f = rankOf(p.cards[0]);
        if ((rankNatCnt.get(r0f) || 0) === 3) {
          const trioCand = top.find(q => q !== p && q.t === 'triple'
            && rankOf(q.cards[0]) === r0f && (afterCache.get(q) ?? 99) <= after);
          if (trioCand) {
            add('misc', -(40));
            why.push(`出对${rn(r0f, lv)}要从三个${rn(r0f, lv)}里拆——三个${rn(r0f, lv)}整着走，剩下的牌更好组；拆完剩一张孤${rn(r0f, lv)}更难走`);
            facts.push({ k: 'pairFromTrioFree', rank: r0f });
          }
        }
      }
      /* 开局领最小（2026-11-17，用户"应该打最小的单牌2或对3"；2026-11-18 fix27
       * 扩展"三个2带对4 当然要走牌多好"）：手上还有大半副牌时，包含手上
       * 最小自然牌、且不拆结构的候选就是最该先走的一手——最小单张/对子，
       * 或者最小牌所在的三带二（单独出最小牌反而拆结构，整组走清得更多）。 */
      if (early && (p.t === 'single' || p.t === 'pair' || p.t === 'trio2')
          && (st.penalty === 0 || (st.wildAssist && after <= before))
          && !p.cards.some(c => isJoker(c) || isWildCard(c, lv))) {
        const o0 = Math.min(...p.cards.map(c => ordOf(c, lv)));
        /* fix52-B（2026-11-29，用户截图"这里3留给333好像更合适"）：领最小探路
         * 只认"真散张"——单张/对子候选若是从三张/三带二/连对这类结构组里抽的
         * （牌不在散张组、对子候选也不是现成对组），最小也不给探路加成：
         * 按最佳组牌讲，结构整组留着，探路由真散张来。三带二整组不受此限，
         * 但奉献对是"三张的一部分"（点数自然张数 ≥3）时同样受限——
         * 那是拆三张凑的奉献，fix52 的本意就是别这么干。 */
        const inStructGroup = (c) => {
          const g2 = (guard.groups || []).find(g3 => g3.cards.includes(c));
          return g2 && g2.kind !== 'single' && g2.kind !== 'pair';
        };
        const pairRankDup = p.t === 'pair' ? rankNatCnt.get(rankOf(p.cards[0])) || 0 : 0;
        const structOwned = (p.t === 'single' && !guard.loose.has(p.cards[0]))
          || (p.t === 'pair' && (pairRankDup >= 3 || !(guard.groups || []).some(g => g.kind === 'pair'
            && g.cards.length === 2 && p.cards.every(c => g.cards.includes(c)))))
          || (p.t === 'trio2' && p.pair != null && (rankNatCnt.get(p.pair) || 0) >= 3
            && p.cards.some(inStructGroup));
        if (o0 === minFreeOrd && o0 <= 10 && !structOwned) {
          add('probe', 36);
          why.push(`开局先出包含最小牌的${p.t === 'single' ? '单张' : p.t === 'pair' ? '对子' : '三带二'}探路——信息比这张牌值钱，成把的和大牌都留着`);
          facts.push({ k: 'leadSmallest', t: p.t });
        }
      }
    }

    /* fix45-A（2026-11-25，用户"出了炸弹，同花顺也得算下"）：算"这手被压/
     * 被炸"的风险时，要连手里的反制资产一起算——手上有同花顺/炸弹（不在这
     * 手里）时，被炸了下一手还能炸回来抢牌权，风险不是净亏，可放手走小牌。
     * fix48-D（2026-11-26，test-v10 回归）：这条只对跟牌成立——领出时"被压"
     * 不是即时风险，+8 反而把"散张清牌"顶到"现成整组同花顺"前面
     * （实例：♠A 散张 80 vs 同花顺 79，领出却建议先出散A）。领出时
     * "整组走别拆"（whole +14 + 长套 +6）本来就管着排序，不叠加这份风险减免。 */
    /* fix69-A（2026-12-06，用户 img9/img10"拆炸弹打对7非常不值，拿不到牌权还损失炸弹"
     * "逢人配的准炸弹随便拆太不值"）：拆炸/准炸/同花顺的这一手本身就是消耗终结资产，
     * 再讲"你手里还有炸弹能炸回来"是幻账——那笔反制资产算的就是正在拆的这组，
     * 或者是别的炸也救不回"这手拆炸换来的牌权未必站得住"。拆炸候选一律不享受
     * bombBackup 的 +8 减免；没拆炸的普通跟牌维持 fix45-A 原语义。 */
    const tearAsset = !!split || !!bombRisk;
    if (TIER(p) === 0 && !isFree && !tearAsset) {
      const hardBack = (guard.hard || []).filter(g =>
        ['tonghua', 'bomb', 'saturn'].includes(g.kind)
        && !g.cards.some(c => p.cards.includes(c)));
      if (hardBack.length) {
        const kinds = [];
        if (hardBack.some(g => g.kind === 'tonghua')) kinds.push('同花顺');
        if (hardBack.some(g => g.kind === 'bomb' || g.kind === 'saturn')) kinds.push('炸弹');
        if (kinds.length) {
          add('misc', 8);
          facts.push({ k: 'bombBackup', n: kinds.join('和') });
        }
      }
    }

    /* fix130-C（2026-12-29，用户"跟单8为什么一下子要出最大的/这里推荐出级牌
     * 不合理，小单张出了用级牌收才是对的"）：级牌/王是抢牌权、配炸的本钱，
     * 不得当"最省跟法/清孤张"的耗材挥霍——
     * ① 跟小单张：有更便宜的自然牌能压时，烧级牌/王单张 = 把后面抢牌权的
     *    本钱一次花光，罚（例外：收官、没有更便宜的选择、或这手出完手数下降）；
     * ② 自由领出：手上有硬资产（炸/同花顺）能收时，先出小单张钓一手、
     *    级牌留着把牌权收回来（有打有收），领级牌清孤张罚；
     * ③ 自由领出：手上有硬资产时领最大档（K/A）单张也别急——出张小的
     *    慢慢来，大牌留着收口/收官（"慢慢来"）。 */
    if (p.t === 'single' && TIER(p) === 0 && after >= before && liveOppMin() >= 6
        /* fix106 豁免：王出完后级牌单张是全场最大单张（lvTopSingle 的正当路线），
         * 此时级牌不是"本钱"而是收牌权的正解，不罚；同样，本身已无 unseen
         * beater 的封顶单张也不罚。 */
        && unseenBeaterCount(p, myHand, seen, lv) > 0) {
      const lvSingle = p.cards.some(c => isJoker(c) || isWildCard(c, lv) || rankOf(c) === lv);
      const ordLv = orderOfRank(lv, lv);
      if (lvSingle && !isFree && last?.t === 'single') {
        const cheaper = plays.some(q => q !== p && q.t === 'single' && TIER(q) === 0
          && orderOfRank(q.rank ?? 0, lv) > orderOfRank(last.rank ?? 0, lv)
          && orderOfRank(q.rank ?? 0, lv) < ordLv
          && !q.cards.some(c => isJoker(c) || isWildCard(c, lv) || rankOf(c) === lv));
        if (cheaper) {
          add('misc', -80);
          why.push('跟小单张用级牌/王太奢侈——有更便宜的自然牌能压，级牌留着抢牌权、配炸才是本钱');
          facts.push({ k: 'lvWaste' });
        }
      } else if (lvSingle && isFree && (guard.hard || []).length >= 1) {
        const smallLoose = [...guard.loose].some(c => !isJoker(c) && !isWildCard(c, lv)
          && rankOf(c) !== lv && ordOf(c, lv) < ordLv);
        if (smallLoose) {
          add('misc', -60);
          why.push('级牌虽是最散的孤张但不是最该先走的——手上有炸能收，先出小单张钓一手，级牌留着把牌权收回来（有打有收）');
          facts.push({ k: 'lvHoldForRecapture' });
        }
      } else if (!lvSingle && isFree && after >= before && liveOppMin() >= 10
          && rest.length >= 8 && orderOfRank(p.rank ?? 0, lv) >= 13
          && (guard.hard || []).length >= 1
          && !p.cards.some(c => isJoker(c) || isWildCard(c, lv) || rankOf(c) === lv)) {
        add('misc', -25);
        why.push('开局手上有硬资产能收——领单张别急着甩最大的，出张小的慢慢来，大牌留到收口/收官时用');
        facts.push({ k: 'bigLeadEarly', rank: p.rank ?? null });
      }
    }

    /* fix133（2026-12-29，用户图"左手ai把逢人配当单级牌打不合理，明明可以组炸弹"）：
     * 逢人配（红桃级牌）单出当"单级牌"＝把万能牌卖成普通孤张，尤其手里有
     * 三张同点（配它即成炸弹）时是重大失误；与实战 AI 引擎 guandan-ai.js
     * ⑩ 同口径硬禁。只有"这手出完就走"或"对手只剩 1 张、且这手是外面压不住
     * 的封顶大单"才放行救急。 */
    if (p.t === 'single' && p.cards.length === 1
        && isWildCard(p.cards[0], lv) && !winsNow) {
      const dangerOne = liveOppMin() === 1;
      const capped = unseenBeaterCount(p, myHand, seen, lv) === 0;
      /* 跟牌时对手只剩 ≤2 张、这是唯一能顶住他的牌 → 放行救急 */
      const mustStop = !isFree && liveOppMin() <= 2;
      if (!(dangerOne && capped) && !mustStop) {
        const canBomb = myHand.some(c => !isJoker(c) && !isWildCard(c, lv)
          && myHand.filter(x => !isJoker(x) && !isWildCard(x, lv) && rankOf(x) === rankOf(c)).length >= 3);
        add('misc', canBomb ? -260 : -180);
        keep = false;
        why.push(canBomb
          ? '逢人配是配炸弹的本钱——手里有现成三张同点，配它就是一个炸弹，绝不能当单级牌打出去'
          : '逢人配是配炸弹/同花顺的本钱，不能当单级牌单出');
        facts.push({ k: 'wildSingleWaste', bomb: canBomb ? 1 : 0 });
      }
    }

    /* fix133：中盘不空烧炸——对手都还深（>6 张）、炸完还剩 ≥2 手、又不是反制
     * 桌上的炸弹时，炸弹/同花顺候选一律 keep=false（与 test-invariants I3 同口径）。
     * 旧版靠"逢人配单张"这类低质候选挡在前面，硬禁单出逢人配后会暴露炸弹候选
     * 未被拦住的问题，这里把根因一并补齐。
     * 两个豁免：① 全手都是炸（全炸手牌领出整炸，probe-v113 I3）；
     *          ② 3 门以上炸在手、领出且手数不涨（多炸开路，probe-v130 Z1）。 */
    const allBoomHand = top.every(isBoom);
    const multiBombOpen = isFree && after <= before && bombLedger(myHand, lv).playable >= 3;
    if (p.t === 'bomb' && after >= 3 && liveOppMin() > 6
        && !allBoomHand && !multiBombOpen
        && !(last && isBoom(last))
        && !facts.some(f => f.k === 'bombCounter') && !winsNow) {
      add('misc', -220);
      keep = false;
      why.push('对手都还深，这手炸完自己还要走好几手——炸弹先留着收官或反制，别现在空烧');
      facts.push({ k: 'keepBomb', after });
    }

    /* 开局别急着三带二（v0.14）：三张和对子各有别的用处——三张能凑炸/钢板，
     * 对子能留着送对家，一次捆掉两样，后面就少两个变化。
     * 但"无鬼打一夯"是正口诀：手上没王的时候，三带二快速清小牌是对的，不罚。
     * 2026-11-18（fix27，用户"三个2带对4 当然要走牌多好"）：小三张（J 以下）
     * 没什么"凑炸/钢板"的前途，对子也是小的——捆一起清掉正是开局该干的事，
     * 不罚；只有 J 以上的三带二才值得留。 */
    if (isFree && early && p.t === 'trio2') {
      const tr = orderOfRank(p.trio, lv);
      /* fix57-E（2026-12-01，用户截图"直接打对2当然也有KK可以收，但还是
       * 三带二稳吧——JJJ22/AAA33 走掉22"）：三带二带的是死料小对（≤8，
       * 2 这种全场最难走的牌）时，"开局别急着三带二"不成立——对子单独出
       * 也是一手，捆进三带二还是一手，但这手多带走一门最难走的料。
       * 带大牌对（9 以上）才维持原罚。 */
      const deadPair = p.pair != null && orderOfRank(p.pair, lv) <= 8;
      const pen = deadPair ? 0 : tr >= 13 ? 46 : tr >= 11 ? 30 : 0;
      if (pen) {
        add('misc', -(pen));
        why.push(`开局不急着三带二：三个${RANK_NAME[p.trio] ?? ''}和对子都还有别的用法，捆一起用掉，后面就少两个变化`);
        facts.push({ k: 'holdTrio2', trio: p.trio });
      } else if (deadPair) {
        add('misc', 10);
        why.push(`三带二带走的是${rn(p.pair, lv)}这种全场最难走的小对——它单独出也是一手，捆着走一次清两门死料，比裸出对子多带走三张`);
        facts.push({ k: 'deadPairClear', trio: p.trio, pair: p.pair });
      }
    }

    if (!isFree) {
      if (lastPlayer === partnerSeat) {
        // ── 压对家的牌：先看这手是不是"他的硬牌"（炸弹/大牌/他的路线）──
        if (TIER(p) > 0) {
          /* fix101（2026-12-16，随机审计 + 行为审计：压对家分支炸弹罚分 -80 压不住
           * "手数/整组"加分，AI 会拿 4 张炸去压对家的三个7/单A；对家只剩 ≤2 张时
           * 旧版还只罚 -10——符号反了：对家越接近走完越不能抢他牌权）。技巧页
           * 《慎接对家牌，不挡自家路》只留一个例外：自己出完这手就赢（winsNow）。
           * 用炸/同花顺/天王压对家的牌（不管他的牌硬不硬）都是白耗终结资产——直接剪掉。 */
          if (winsNow) {
            add('misc', -30);
            why.push('出完这手你就走完了——用炸收掉直接上岸，值');
          } else {
            const partnerHard = isPartnerHardPlay(last, lv);
            add('bombOverPartner', partnerHard ? -420 : (partner.aboutToWin ? -400 : -260));
            keep = false;
            why.push(partnerHard
              ? `${whyNotBeatPartner(last, lv)}——拿${p.t === 'tonghua' ? '同花顺' : '炸'}压上去更是白耗终结资产，这手放给对家`
              : partner.aboutToWin
                ? `搭档只剩 ${partner.left} 张、马上就走完了——用${p.t === 'tonghua' ? '同花顺' : '炸'}压他的牌等于抢走他这手牌权，绝不能这么打`
                : `搭档在出牌——用${p.t === 'tonghua' ? '同花顺' : '炸'}压他既抢他的节奏，又白耗一个终结资产，这手让他走，宁可先过`);
            facts.push({ k: 'bombOverPartner', partnerLeft: partner.left ?? 99, urgent: partner.aboutToWin ? 1 : 0 });
          }
        } else if (isPartnerHardPlay(last, lv)) {
          add('beatPartnerHard', -240);
          why.push(whyNotBeatPartner(last, lv));
        } else {
          const back = canGetBack(myHand, p, lv);
          const y = shouldYield({
            myHand, myPlay: { cards: p.cards, breaks: brk }, partner, mem,
            lastCombo: last, seatOfLast: lastPlayer, partnerSeat, mySeat,
            myRole: roles.mine,
          });
          // 我是主攻：压对家的普通牌可以接受（只要接得回来），不再是"纯抢牌权"
          /* fix148（与实战 AI fix147 防截胡同口径）：对家剩 4~6 张在冲、对手都
           * 还深（>6 张）时，零拆普通牌接住对家的领出＝帮他把牌权锁到下一轮，
           * 别让对手截胡。此时不按"压对家"罚，反而小幅加分；剩 ≤3 张收官让位
           * 由 shouldYield 的 aboutToWin 分支管（对家剩 ≤2 仍让，口径一致）。
           * 剩牌数以 ctx.counts 为准（mem 可能滞后，fix58-2 同口径）。 */
          const pLeftNow = counts[partnerSeat] ?? partner.left ?? 27;
          const rushGuard = !brk && TIER(p) === 0 && pLeftNow >= 4 && pLeftNow <= 6
            && liveOppMin() > 6
            && p.cards.every(x => !isJoker(x) && !isWildCard(x, lv) && rankOf(x) !== lv);
          if (rushGuard) {
            add('misc', 15);
            why.push(`对家只剩 ${pLeftNow} 张在冲——这手零拆不心疼，接住帮他把牌权锁到下一轮，别让对手截胡`);
            facts.push({ k: 'guardRush', n: pLeftNow });
          } else if (roles.mine === 'lead') add('misc', (brk || !back) ? -70 : -6);
          else add('misc', (brk || !back) ? -60 : -25);
          if (y.yield && !rushGuard) why.push(y.text);
          else if (!y.yield && roles.mine === 'lead' && back) why.push('你是主攻、压完还能接回来：这手接过去，节奏就归你');
        }
      } else {
        // 压对手
        add('misc', TIER(p) > 0 ? 4 : (roles.mine === 'lead' ? 26 : 20));
        /* 2026-11-17（用户："手数一样应该推荐级牌而不是小王"）：跟牌用
         * "刚够压住"的牌——同样压得住，出更大的牌就是把大牌白扔。
         * 按比较序每大一档扣 3 分，让"最小够压"的候选自然靠前；
         * 残局必须顶住/收官这些大分项不受影响。 */
        /* fix83（2026-12-11）：「刚够压」penalty 旧写法拿 max(牌面所有牌) 当牌力，
           * 三带二会把带的对子也算进去（三个9带对10 max=10、带对3 max=9，
           * 同为三头9 却扣不同分），违反"三带二只比三头"。
           * 但三带二跟三带二时，压制力看三头越大越强（fix78 三头优先、fix71-I
           * 被压门数），不是"越接近桌面越省"——这条 penalty 对 trio2 直接不适用，
           * 交给上面两条专门规则处理，避免与 fix78 的 -3 三头加分互相抵消。 */
        if (last && TIER(p) === 0 && p.t !== 'trio2' && last.t !== 'trio2') {
          /* fix85：comboRankValue 已与 canBeat 同口径（顺牌返回裸 high、级牌下放），
           * 这里不再二次 orderOfRank——二次转换会把打8 的顺子 high=8 提回 16 档，
           * 令"刚够压"罚分反向（45678 跟 A2345 被误扣 30 分，实为 6 分）。 */
          const pOrd = comboRankValue(p, lv);
          const lOrd = comboRankValue(last, lv);
          add('misc', -(Math.max(0, pOrd - lOrd - 1) * 3));
        }
        const nb = unseenBeaterCount(p, myHand, seen, lv);
        /* safe 口径收紧（2026-11-16，用户反馈"单张7开局就说没人接得住"）：
         * unseenBeaterCount 只数级牌+王这类"必有大牌"，nb=0 只在候选本身是
         * A/级牌/王（ord≥14）时才等于"真没人接得住"——小牌的 A/K/Q 天然
         * 压得住，不在统计里，不能宣称 safe。 */
        /* safe/unsafe 口径（2026-11-17 收紧）：单张/对子的"能压"计数是精确的
         * （任何更大的同类牌都能压），才允许写进推理链；顺子/连对/三带二
         * 只会被"更大的同型或炸弹"接住，单张比较序在这里说了不算——
         * 用户实测"顺子宣称外面接不住/还有X张能压"全是拍脑袋。 */
        const topOrd = Math.max(...p.cards.map(c => ordOf(c, lv)));
        const simpleType = p.t === 'single' || p.t === 'pair';
        if (simpleType && nb === 0 && topOrd >= 14) {
          why.push(`我看到的牌里没有比它更大的，这手出去暂时没人接得住`);
          facts.push({ k: 'safe', n: 0 });
          /* fix54-C（2026-11-30）：必胜跟牌要有实打实的分——上去稳拿牌权
           * 本身就值钱，不能只写在解释里不计分（用户："跟单K当然出大王"）。
           * fix55-C（2026-11-30，用户截图"跟单2当然该走小牌3，大王不着急
           * 出啊"）：分值看桌面——跟大牌（≥Q）时必胜候选值 +30（那是要害
           * 牌权）；跟小牌时"必胜"只是顺手，+8 就够——王留到收官更值钱，
           * 刚够压原则优先。 */
          const leadOrd0 = last ? orderOfRank(last.trio ?? last.rank ?? 0, lv) : 16;
          add('misc', leadOrd0 >= 12 ? 30 : 8);
        }
        /* fix51-D（2026-11-28，用户截图"出个小9非常亏——压不住左手AI没啥意义，
         * 要出也得考虑出Q"）：对手剩牌少（≤6 张）领小单张时，多半在凑手数——
         * 跟 ≤J 的小单压住了也大概率被下一张大的反压，等于白送；要跟就够到
         * Q/K/A 档（对手手里大概率的大牌之上），或者干脆不要。 */
        if (!isFree && last?.t === 'single' && liveOppMin() <= 6 && p.t === 'single') {
          const ordNow = topOrd;
          if (ordNow >= 12 && ordNow <= 15) {
            add('misc', 55);
            why.push(`对手只剩 ${liveOppMin()} 张在凑手数——跟就够到${rn(p.rank, lv)}这个档，小单压了也是白送`);
            facts.push({ k: 'reachBig', rank: p.rank });
          } else if (ordNow <= 11 && ordNow >= ordOf(last.cards[0], lv)) {
            add('misc', -(70));
            /* fix148：去掉"要么不要"的绝对化——小单最终被别的账选中时，这条
             * 文案挂在 why 里就成了自相矛盾（推荐 9 又说不要）；六必治口径下
             * 便宜跟牌本来就该出，改成"优先上大档"的正向表述。 */
            why.push(`对手只剩 ${liveOppMin()} 张在凑手数，跟${rn(p.rank, lv)}这种小单压了多半被反压——有 Q/K 档的跟法就优先上大档`);
            facts.push({ k: 'smallPress', rank: p.rank });
          }
        }
        else if (simpleType) facts.push({ k: 'unsafe', n: nb });
        /* 2026-11-17（用户截图"王都没出，拆2炸弹夺狗屁牌权"）：跟牌打出
         * 王/级牌的单张，而外面还有能压它的大牌没露面——压牌的意义在于
         * "压得住"；压不住的大牌跟牌＝牌权照样丢，还白烧一张抢牌权的本钱。
         * unseenBeaterCount 对单张是精确口径（任何更大的单张都能压），
         * 对对子/三张会高估，所以只限单张。
         * fix36（2026-11-22，用户"外面还有1个王，为什么要出2没意义"）：
         * 阈值 ≥2 → ≥1——级牌单张的 beater 只有王，外面剩 1 个王也必被压，
         * 出它同样是白烧；"手里还有更大的牌"的保护豁免不变。 */
        if (!isFree && p.t === 'single' && nb >= 1 && TIER(p) === 0
            && p.cards.some(c => isJoker(c) || rankOf(c) === lv)) {
          if (forceJokerWorth(p)) {
            add('misc', 26);
            why.push('级牌单张顶小单，逼左右对手把王亮出来——手里还有炸/硬牌能抢回牌权，这手交换划算');
            facts.push({ k: 'forceJoker' });
          } else {
            /* fix55-B（2026-11-30，用户截图"跟单6当然要出10，小王不着急"）：
             * 小桌面（对手领 ≤J）且对手都深时，王/级牌单张即使"手里有大牌
             * 兜底"也是白烧——王该留到收官或压大牌，跟小牌用刚够压的散张
             * 就够了。兜底豁免只在桌面大（≥Q）或对手快走完时生效。 */
            const smallLead = last && orderOfRank(last.trio ?? last.rank ?? 0, lv) <= 11
              && liveOppMin() > 6;
            const protectedHand = protectedByHand(rest, p, lv);
            if (!protectedHand || smallLead) {
              add('misc', -((protectedHand ? 16 : 28) + Math.min(nb * 4, 24)));
              why.push(protectedHand
                ? '对手领的是小牌——拿王/级牌去跟是白烧，王留到收官或压大牌再用，刚够压的散张就够了'
                : `外面还有 ${nb} 张大牌能压它——拿王/级牌单张去跟，多半被压住还白烧大牌`);
              facts.push({ k: 'bigRisky', n: nb, small: protectedHand ? 1 : 0 });
            }
          }
        }
        /* fix113（2026-12-24，用户图2"这里该出K啊再用王收，还是过早拿牌权的问题"）：
         * 跟对手小单（≤J）、还没到危险线时，手里有现成的 K/A 单张就够压住，
         * 不该先烧王去抢这一次小牌权——王是留到关键手/收官"收牌权"的本钱。
         * 出完就上岸、对手 ≤4 张要顶、或手里没有 K/A 档替代，都不拦。 */
        if (!isFree && p.t === 'single' && p.cards.some(isJoker)
            && last?.t === 'single' && orderOfRank(last.rank ?? 0, lv) <= 11
            && liveOppMin() > 4 && !winsNow
            && top.some(q => q !== p && q.t === 'single'
              && !q.cards.some(c => isJoker(c) || isWildCard(c, lv))
              && orderOfRank(q.rank ?? 0, lv) > orderOfRank(last.rank ?? 0, lv)
              && orderOfRank(q.rank ?? 0, lv) <= 14)) {
          add('misc', -(120)); keep = false;
          why.push(`对手领的是小单${rn(last.rank, lv)}，手里有现成的 K/A 档单张够压住——先烧王是过早拿牌权，王留到后面关键手收牌权更值`);
          facts.push({ k: 'jokerTooEarly' });
        }
        /* fix40-A（2026-11-23，用户截图"跟单K推出A拆对A——外面还有级牌，
         * 打A又拿不到牌权有何意义-还拆了对A"）：跟单拆掉天然对去打，而外面
         * 还有更大的单张能压——拆了结构还多半拿不到牌权，双重亏。级牌/王
         * 单张的白烧由上面 bigRisky 管，这里管 A/K/Q 这类"对子被拆去跟单"。
         * 手里还握着更大牌（能反压抢回）的保护豁免不变。 */
        if (!isFree && p.t === 'single' && nb >= 1
            && !p.cards.some(c => isJoker(c) || isWildCard(c, lv) || rankOf(c) === lv)
            /* fix44-A（收窄版）：手里有更大的牌（protectedByHand）时豁免不变
             * ——那是"被压下一手抢得回来"的正当理由（强度回归证明不能放宽）。
             * 唯一例外：拆的是三张（三带二/准炸的坯子）且这一手还亏手数——
             * 拆了结构还多走一手，抢回来也净亏（用户："没有单张不要就好了"）。 */
            && (!protectedByHand(rest, p, lv)
              || ((rankNatCnt.get(rankOf(p.cards[0])) || 0) >= 3 && after > before))) {
          /* fix44-A（2026-11-24，用户截图"出9拆了结构三个9，这么小的牌也抢不了
           * 什么牌权，没有单张不要就好了"）：fix40 只管"拆对"，拆三张跟单更亏
           * ——三张是三带二/准炸的坯子，抽一张去跟小单，牌权多半照样丢。
           * 拆三张的罚分比对子更重。 */
          const r0 = rankOf(p.cards[0]);
          const cnt0 = rankNatCnt.get(r0) || 0;
          /* fix128：出的是最佳组牌里的散张（或拆完残余各有归宿，零拆损）时
           * 敢于出——比如对Q里一张已被最佳组牌排进顺子，出另一张Q跟单根本
           * 没拆任何东西，不该按"拆对/拆三张"罚。 */
          if (cnt0 >= 2 && !noNewOrphans(p)) {
            const what = cnt0 >= 3 ? `手里的三个${rn(r0, lv)}` : `手里的对${rn(r0, lv)}`;
            add('misc', -(26 + Math.min(nb * 4, 20) + (cnt0 >= 3 ? 12 : 0)));
            why.push(`出这张${rn(r0, lv)}会把${what}拆散，而外面还有 ${nb} 张大牌能压它——拆了结构还多半拿不到牌权，不如留${cnt0 >= 3 ? '三张' : '对子'}`);
            /* fix90-B3（2026-12-13，与 fix89/fix90 同一口径）：fact 里必须同时带
             * **比较序 ord**——解释层按 rank 裸值挑技巧页，于是打6 拆"对级牌6"被
             * 归到"拆牌不是罪"（它其实是封顶对子），而拆"对2"被归到"防守阶段对 A
             * 对 K 该拆就拆"（2 才是全场最小的对子）。rank 只负责牌名，判大小看 ord。 */
            facts.push({ k: 'pairBreakRisky', rank: r0, ord: orderOfRank(r0, lv), n: nb, trio: cnt0 >= 3 });
          }
        }
        /* fix54-C（2026-11-30，用户截图"跟单K手握对王当然可以出大王"）：
         * 单张跟牌的"守得住让位"（fix37-B 是对子/三张版）——当前候选外面
         * 还有 nb 张更大单张能压（多半被反压、牌权照丢），而手里另有必胜
         * 单张（nb===0 且 ord≥14，如外面的王已出尽时的大王）→ 必胜单张
         * 上去稳拿牌权，当前候选让位罚分。手数放宽到 +1：必胜的牌权本身
         * 就值一手，且被反压时"少一手"的账本来就是假的。
         * fix55-C（2026-11-30，用户截图"跟单2当然该走小牌3，大王不着急"）：
         * 只在桌面是大牌（≥Q）时成立——跟大牌被反压的风险是真的；跟小牌
         * （≤J）刚够压就是正着，王留到收官，不许拿"必胜"压最小跟法。 */
        if (simpleType && nb >= 1 && TIER(p) === 0
            && last && orderOfRank(last.trio ?? last.rank ?? 0, lv) >= 12) {
          const saferS = top.find(q => q !== p && q.t === 'single'
            && (afterCache.get(q) ?? 99) <= after + 1
            && unseenBeaterCount(q, myHand, seen, lv) === 0
            && Math.max(...q.cards.map(c => ordOf(c, lv))) >= 14);
          if (saferS) {
            add('misc', -(40 + Math.min(nb * 3, 24)));
            why.push(`出${rn(p.rank, lv)}外面还有 ${nb} 张能压它，多半被反压、牌权照样丢——${comboText(saferS, lv)}上去没人接得住，直接把牌权拿到手`);
            facts.push({ k: 'singleRiskySafer', n: nb });
          }
        }
        /* fix57-F（2026-12-01，用户截图"要分析下是出对K，还是留着三带二AAAKK好
         * ——没必要太积极出这种可打不可打的牌"）：跟对的对子候选若和手上
         * "大牌三张"（≥Q）能凑成三带二整组（AAAKK 这类）——对拿走后三张就
         * 没了带的对，三带二整走 5 张的账没了。
         * 账永远要讲（探针 S7：对家剩 1 张时出对K 抢牌权喂他是对的，但
         * "留着三带二"这笔账也得摆出来）；罚分只在"对手还深、桌上是可打
         * 可不打的小对"时生效。检测用天然点数计数（arrange 可能把手牌排成
         * 同花顺/连对，guard.groups 里未必有 trio2，点数账才是本质）。 */
        if (!isFree && p.t === 'pair'
            && !p.cards.some(c => isJoker(c) || isWildCard(c, lv) || rankOf(c) === lv)) {
          const r0 = rankOf(p.cards[0]);
          if ((rankNatCnt.get(r0) || 0) === 2) {
            let t3 = null;
            for (const [r3, n3] of rankNatCnt) {
              if (r3 !== r0 && n3 === 3 && bestTrioRanks.has(r3) && orderOfRank(r3, lv) >= 12
                  && (t3 === null || orderOfRank(r3, lv) > orderOfRank(t3, lv))) t3 = r3;
            }
            if (t3 !== null) {
              const idle = liveOppMin() > 8 && last && last.t === 'pair'
                && orderOfRank(last.rank ?? 0, lv) <= 9;
              if (idle) {
                add('misc', -(36));
                why.push(`出对${rn(r0, lv)}会和三个${rn(t3, lv)}拆开——它们本来能凑成三带二一次整走 5 张；桌上是可打可不打的小对，放过去只丢一次小牌权，别太积极`);
              } else {
                why.push(`对${rn(r0, lv)}本来能和三个${rn(t3, lv)}凑成三带二整走 5 张，拆出来跟这手三带二就散了——但眼下这手牌权值得拿（拿了能接着把节奏攥住/喂对家），账划算，拆得起`);
              }
              /* fix106（图5 用户"出对10拆了555带对10我觉得可以，5 是级牌，
               * 拆了当三张/单张/对子都不对"）：拆的是级牌三头时，不能再套
               * "三带二整走 5 张更稳"那套——级牌三张散着根本没用（当三张
               * 压不住、当单张/对子又把最大的本钱贱卖），拿它的对子出来正是
               * 正经用法。把 isLv/worth 带出去，文案按实物讲。 */
              facts.push({ k: 'trio2PairBorrow', trio: t3, pair: r0,
                isLv: t3 === lv, worth: !idle });
            }
          }
        }
        /* fix47-A（2026-11-26，用户截图"拆jjj是为了清牌不值，剩下一个J可能更难走"）：
         * 跟对拆三张同理——从三个J里抽两张跟小对3，剩一张孤J更难走；三张是
         * 三带二/准炸的坯子，跟一手小对把它拆了，对手还远（不紧急）时不值。
         * 罚分要压过 natural/whole 的加分，让"不要"或现成散对浮上来。 */
        if (!isFree && p.t === 'pair' && liveOppMin() > 5
            && !p.cards.some(c => isJoker(c) || isWildCard(c, lv) || rankOf(c) === lv)) {
          const r0 = rankOf(p.cards[0]);
          const cnt0 = rankNatCnt.get(r0) || 0;
          /* fix64-B2：三张同点里，真正决定"抽两张会不会留孤牌"的是【没被
           * 这手用掉的那张】——它已在最佳组牌里另有归宿时不该罚。
           * fix126（2026-12-28）：判据从"硬牌组占用"扩到全部最佳组牌软结构
           * （顺子 10-J-Q-K-A 拿走一张Q/一张A，另两张本是现成对子，出对Q/对A
           * 不碰资产）。
           * fix128（2026-12-28，用户"要敢于拆牌，根据最佳组牌来拆，不仅仅是
           * 三张的情况"）：再升级为 noNewOrphans 零拆损判据——旧 trioLocked
           * 只查"剩余张在不在组里"，查不出"剩余张所在的组被候选抽走了同伴"
           * （三个J出对J剩孤J 会误放行）；现在按"被碰组的残余成员"逐张验
           * "残余重排后是否有归宿"，正反两个方向都精确：散张随便出（出最佳
           * 组牌散张零拆损）、整组随便走（整组出走无残余）、真拆才罚。 */
          if (cnt0 >= 3 && !noNewOrphans(p)) {
            /* fix71-K（2026-12-07，img5"拆三个9出对9没什么意义吧，单牌9更难跑，
             * 不要为了出牌而出牌"）：桌上是最小的对子（自然2/3/4）时，压它根本
             * 守不住牌权（下家随便一对就反压），为它拆三张纯亏——重罚到"不要"
             * 浮上来。 */
            const tinyPair = last && last.t === 'pair'
              && orderOfRank(last.rank ?? 0, lv) <= 4;
            add('tinyPair', -(tinyPair ? 210 : 70));
            why.push(tinyPair
              ? `桌上这个对${rn(last.rank, lv)}是最小的对子——压住也守不住（下家随便一对就反压），为它从三个${rn(r0, lv)}里抽两张，剩一张孤${rn(r0, lv)}更难走；这手不值得动，让它过去`
              : `跟这手要从三个${rn(r0, lv)}里抽两张——剩一张孤${rn(r0, lv)}更难走，三张本来能整走或凑炸；对手还远，不急这一手`);
            facts.push({ k: 'pairFromTrioFollow', rank: r0, tiny: !!tinyPair });
          }
        }
        /* fix71-L（2026-12-07，img5 续）：桌上是最小的对子时，拆炸/拆三张去跟
         * 一律不值——压住也守不住，还把能整走的资产打碎。让"不要"浮上来。 */
        if (!isFree && p.t === 'pair' && last && last.t === 'pair'
            && orderOfRank(last.rank ?? 0, lv) <= 4
            && (split || st.penalty || brk)) {
          add('tinyPairTear', -200); keep = false;
          why.push(`桌上这个对${rn(last.rank, lv)}是最小的对子——压住也守不住（下家随便一对就反压），为它拆自己的组不值；这手先不要，让它过去`);
          facts.push({ k: 'tinyPairKeep', rank: last.rank });
        }
        /* fix37-B（2026-11-22，用户截图"跟对Q提示出对K——外面还有6张能压，
        * 出对A或者不要不行吗"）：对子/三张跟牌的"最小够压"要让位给"守得住"——
        * 外面真能凑出 ≥2 门更大的同型时，最小的候选出了多半被再压（牌权丢+
        * 白烧），而更大的同型候选（对A：只剩级牌对/王对能压）守住的把握大得多。
        * 条件：非领出 + 同型精确口径 ≥2 门 + 存在同型更大、手数不差、被压门数
        * 更少的候选 → 最小候选罚分让位。两门都守不住时都罚，"不要"自然浮上来
        * （用户："出对A或者不要"）。 */
        if (!isFree && (p.t === 'pair' || p.t === 'triple') && leftoverBigPair === null) {
          /* fix58-4：拆准炸/三带二剩大牌（对K/A）时豁免——账划算的拆，不按
           * "压得住守不住"劝退。 */
          const myBeaters = sameTypeBeaters(p);
          if (myBeaters >= 2) {
            const pOrd = orderOfRank(rankVal(p, lv), lv);
            const safer = top.some(q => q !== p && q.t === p.t
              && orderOfRank(rankVal(q, lv), lv) > pOrd
              && sameTypeBeaters(q) < myBeaters
              && (afterCache.get(q) ?? 99) <= after);
            if (safer) {
              add('misc', -(38));
              /* fix57-G（2026-12-01，用户截图"出对6怎么压不住对4了，不可理喻"）：
               * 话术先承认"压得住"再说"守不住"——对6 对对4 当然压得住，
               * 真正的账是"压了多半马上被更大的对反压、牌权照样丢"。 */
              why.push(`${p.t === 'pair' ? '对' : '三个'}${rn(p.rank, lv)}确实压得住这手，但外面还有 ${myBeaters} 门更大的${p.t === 'pair' ? '对子' : '三张'}没露面——压了多半马上被反压、牌权照样丢；这种可打可不打的小牌先不要，有守得住的更大的再出`);
              facts.push({ k: 'cantHoldPair', n: myBeaters });
            }
          }
        }
        // 对面有人快走完了，必须管——牌权一交他可能直接走完（上家/下家剩牌数是硬约束）
        const oppMin2 = liveOppMin();
        const near2 = liveOppNear();
        if (oppMin2 <= 1) { add('misc', 45); why.push(`对手只剩 ${oppMin2} 张：这手必须顶住，压不住他接了牌权就直接走完`); facts.push({ k: 'oppMust', seat: near2.seat, n: oppMin2 }); }
        else if (oppMin2 <= 2) { add('misc', 25); why.push(`对手只剩 ${oppMin2} 张：能压就压，别把牌权再交回去`); facts.push({ k: 'oppClose', seat: near2.seat, n: oppMin2 }); }
        else if (oppMin2 <= 3) { add('misc', 18); why.push(`对手只剩 ${oppMin2} 张：他随时可能一手走完，能压就压`); facts.push({ k: 'oppClose', seat: near2.seat, n: oppMin2 }); }
        /* 2026-11-17（用户配合原则）：我剩的全是硬牌、头游基本稳了——
         * 对手快走完时把牌权用来压住他，帮对家拿二游（双上直接赢局，
         * 比自己抢先冲头游、让对手拿二游强得多）。 */
        if (allHardRest(rest, lv) && oppMin2 <= 4 && (counts[partnerSeat] ?? 0) > 0) {
          add('misc', 28);
          why.push('我剩下的全是硬牌、头游稳了——这手压住对手，帮对家拿二游（双上直接赢）');
          facts.push({ k: 'teamDouble' });
        }
        /* fix55-D（2026-11-30，用户截图"剩下的都是炸弹或同花顺，头游把握很大，
         * 左右手AI牌数还不少，不着急出啊，要考虑帮助对家啊，对家拿不上牌权
         * 时再考虑出"）：我剩牌全是硬牌、头游把握大，而对手都还深（>6 张）
         * 时，跟牌开炸抢牌权不值——手数多赚的那两手对手深时根本兑现不了，
         * 牌权先让对家去争；等对手快走完或对家接不上时再炸。仅限跟牌
         * （领出时手上全是硬牌没有别的选择）。 */
        /* fix149（2027-01-02，用户截图"炸完只剩一手、基本头游了，不炸的原因
         * 应该只是为了配合对家"）：fix55-D 的"牌权先让对家争"只在炸完还剩
         * ≥2 手时才成立——炸完只剩一手（after <= 1，且剩牌全是硬牌 =
         * allHardRest）时，拿牌权直接出掉就头游，比"让对家争"实在得多；
         * 何况桌上是对手的牌，不炸等于交权给对手，对家什么也没得到。
         * 加 after > 1 硬门控，保住 fix55-D 原本"剩两手以上别急炸"的口径。 */
        if (!isFree && TIER(p) >= 1 && oppMin2 > 6 && after > 1
            && allHardRest(rest, lv) && !winsNow) {
          add('misc', -(130)); keep = false;
          why.push('我剩的全是炸弹/同花顺、头游把握大——对手都还深，这一手不急：牌权先让对家去争，等对手快走完或对家接不上时再炸');
          facts.push({ k: 'hardRestHold', n: oppMin2 });
        }
      }
    } else {
      add('misc', roles.mine === 'lead' ? 14 : 8); // 领出本身就是主动权；主攻时更该抓牌权
      // 下一个真正能出牌的座位：跳过已走完的（0 张）——2026-11-11 修复
      // "对家头游后领小单还被罚'下家只剩0张'"的误判
      let ns = (mySeat + 1) % 4;
      for (let k = 0; k < 4 && (counts[ns] ?? 0) === 0; k++) ns = (ns + 1) % 4;
      const nc = ns === mySeat ? 99 : (counts[ns] ?? 27);
      /* fix89（2026-12-13）：这里必须走 orderOfRank 比较序，旧版裸用 rankVal——
       * rankVal 返回的是**原始 rank**（级牌=级牌点数、2=15），于是两头都错：
       *  ① 打6 的级牌单张 rank=6 → 被判"≤9 的小单"，下家剩 ≤5 张时重罚 120 分，
       *     还写"下家一张就接走"——可级牌单张只有王压得住，是封顶牌（fix71-H 口径）。
       *  ② 打7 的自然 2（rank=15）→ 15 > 9 不罚，可它才是全场最小的单张，
       *     领它出去别人随便一张就接走，正是这条要拦的"递牌"。
       * 改成比较序后：级牌=16、王=17/18 不罚；自然 2=2 触发罚（打2 时级牌仍是 16）。 */
      const leadSmallOrd = orderOfRank(rankVal(p, lv), lv);
      if (p.t === 'single' && leadSmallOrd <= 9 && nc <= 5 && ns !== partnerSeat) {
        add('misc', -(nc <= 2 ? 120 : 15));
        why.push(nc <= 2
          ? `下家只剩 ${nc} 张：领小单他一张就接走——要领就领封顶的大单，或改领对子`
          : `下家只剩 ${nc} 张，出小单等于给他递牌`);
        facts.push({ k: 'leadSmallRisk', seat: ns, n: nc, t: p.t });
      }
      // 读牌避实击虚：两个还在场的对手都"不要过"这一型 → 白拿牌权，还顺手清掉自己最弱的一门
      if (oppSeats.length && oppSeats.every(s2 => cannotBeat(s2, p))) {
        add('misc', 26);
        why.push(`${oppSeats.map(seatCn).join('、')}这一型都接不住（前面都不要过），出它最省、牌权也留得住`);
        facts.push({ k: 'readVoid', seats: oppSeats.map(seatCn).join('、'), t: typeCn(p.t) });
        /* fix119：卡下家比只压上家值钱——下家（下一手先动的人）接不住这一型，
         * 牌权才真正留在自己手里（技巧页《卡下家比压上家更值钱》）。 */
        const nxSeat = (() => { for (let k2 = 1; k2 <= 3; k2++) { const s2 = (mySeat + k2) % 4; if ((counts[s2] ?? 0) > 0) return s2; } return null; })();
        if (nxSeat != null && nxSeat !== partnerSeat && cannotBeat(nxSeat, p)) {
          facts.push({ k: 'guard', who: seatCn(nxSeat) });
        }
      }
      /* fix71-G（2026-12-07，img3"这里开局为什么不跑小单张5不理解"）：牌还一大把
       * （≥18 张）时，孤张小单（≤7、不在任何组里）是全手最难走的牌——越拖越
       * 走不掉。开局主攻先把它清出去，比"整组走一手"更值：三带二/顺子随时能走，
       * 孤张小单过了这个村就没这个店。 */
      if (p.t === 'single' && myHand.length >= 18 && roles.mine === 'lead'
          && !p.cards.some(c => isJoker(c) || isWildCard(c, lv))) {
        const c0 = p.cards[0];
        const ord0 = orderOfRank(rankOf(c0), lv);
        /* 真孤张 = 这个点数手上只有一张（对子被理牌拆开的"单张"不算孤张，
         * 它本来能整对走——probe-v59 S5 的 4♠4♥ 就是这种） */
        const lone = myHand.filter(c => !isJoker(c) && rankOf(c) === rankOf(c0)).length === 1;
        if (ord0 <= 7 && lone) {
          add('misc', 56);
          why.push(`开局牌还 ${myHand.length} 张，先把这个孤张小单${rn(rankOf(c0), lv)}清出去——它是全手最难走的一张，越拖越走不掉；三带二/连对这些整组随时能走，不差这一轮`);
          facts.push({ k: 'leadLoneSmall', rank: rankOf(c0), hands: myHand.length });
        }
      }
      /* fix71-H（2026-12-07，img8"这里左手AI还有两张，是可以从小单张出气的，
       * 再用2压，尾盘不是说一定从大牌出起的"）：只剩 3 张以内的尾盘，手上
       * 同时有"小单 + 封顶单张（级牌/王）"时，先出小单钓——被压了用封顶压回，
       * 再走最后一张；先出封顶等于把保险打光，剩下两张小牌都没牌权。 */
      if (p.t === 'single' && myHand.length <= 3 && !p.cards.some(c => isJoker(c))) {
        const restS = myHand.filter(c => !p.cards.includes(c));
        const hasCap = restS.some(c => isJoker(c) || orderOfRank(rankOf(c), lv) >= 16);
        const ordP = orderOfRank(rankOf(p.cards[0]), lv);
        if (hasCap && ordP <= 13) {
          /* 越小的先钓越划算：小单逼他出大牌，封顶压回后最后一张更从容 */
          add('misc', Math.max(12, 70 - ordP * 4));
          why.push(`只剩 ${myHand.length} 张：先出小单${rn(rankOf(p.cards[0]), lv)}钓一手——被压了手里还有封顶的能压回来，最后一张跟着走完；先把封顶打掉，剩下两张小牌就再没牌权了`);
          facts.push({ k: 'endSmallFirst', rank: rankOf(p.cards[0]) });
        }
      }
      /* fix71-I（2026-12-07，img2）：领三带二/三张时，"三头更大、外面能压的门数
       * 更少"才是能连走的牌权——旧版一律"出小的、大牌留着"，于是 999 带对10
       * 压过 QQQ 带对10。手牌不多（≤18）时按被压门数扣分。 */
      if ((p.t === 'trio2' || p.t === 'triple') && myHand.length <= 18) {
        const nbT = unseenBeaterCount(p, myHand, seen, lv);
        if (nbT > 0) add('misc', -Math.min(nbT, 8) * 5);
        /* fix80（用户截图：手上 999QQ + 333QQ + 单2 + 小王，提示却出 999QQ）：
         * fix71-I 的"三头越大越难被压"只在中高档成立（原 S5 是 QQQ vs 999）。
         * 极小三头（3/4/5）留着是死牌——被压 11 门、根本拿不到牌权；同收益下
         * 该先抛掉，把大三头留给手里的王/级牌收牌权后整组走。窄条件：领出、
         * trio2 三头 ≤5、外面还有同型的更大三头且手数不亏、手里有回收牌权的大牌。 */
        if (isFree && p.t === 'trio2' && p.trio != null
            && orderOfRank(p.trio, lv) <= 5 && nbT > 0
            && top.some(q => q !== p && q.t === 'trio2' && q.trio != null
              && orderOfRank(q.trio, lv) > orderOfRank(p.trio, lv)
              && (afterCache.get(q) ?? 99) <= after)
            /* fix95-A（用户截图"三个4拆三带二、多出一对7不值"）：旧判据
             * rankOf(c)>=14 把"锁在三张里的三个A"也算成回收牌权的大牌——
             * 但三个A 已经绑成三张，拿它去压就等于拆自己的大三头，收不回牌权，
             * 只剩多带出去的一对7 白扔。回收牌权必须是**还能单独打出的**单张/对子：
             * 王、级牌、>=A 的点数里，手里该点剩牌 1~2 张才算（3 张＝已锁三张）。 */
            && (myHand.some(c => isJoker(c))
              || [...new Set(myHand.filter(c => !isJoker(c) && !isWildCard(c, lv)
                    && (rankOf(c) === lv || orderOfRank(rankOf(c), lv) >= 14))
                    .map(c => rankOf(c)))].some(r =>
                    myHand.filter(c => !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === r).length <= 2))) {
          add('misc', 60);
          facts.push({ k: 'dumpTinyTrio2', trio: p.trio, nbT });
          why.push(`三个${rn(p.trio, lv)}这么小、外面 ${nbT} 门能压，留着拿不到牌权——先抛掉，大的三带二留着等牌权收回来整组走`);
        }
      }
    }

    // 炸弹纪律：领出/压普通牌时别乱开炸；但两种时机必须开（v0.16 放宽）：
    //   ① 反制——桌上本来就是炸弹/同花顺，我炸回去是"收一大把"的正当用法，不是乱开；
    //   ② 小炸及时用——4 张炸 + 对手剩 ≤5 张（口诀"小炸及时用，大炸留收官"）。
    if (isBoom(p) && keep) {
      const counter = !isFree && last && TIER(last) > 0;
      const oppMin3 = liveOppMin();
      // 2026-11-12（用户反馈）：对手剩 4 张也算"非炸不可"——4 张可能就是一手炸弹，
      // 放过去他接了牌权直接走完；同花顺整组反制同样正当（且不占炸弹的名额）。
      const winNext = after === 1 && rest.length > 0;
      const smallBomb = p.t === 'bomb' && p.len === 4;
      /* 2026-11-15（用户实例：跟"三个5带对4"，有现成"三个A带对10"同样收官，
       * 旧版却推荐 5 张炸；说明文字还说"选更小的"——自相矛盾）：
       * 普通牌型同样能做到"打完剩一手"时，炸弹留作后手更稳
       * （先炸会被对手更大的炸反压，普通型先走、炸弹殿后两不误）。
       * 2026-11-18（fix27，用户实测"左手AI剩3张出对8，握着炸却建议不要"）：
       * 对手只剩 ≤4 张时此逻辑必须让位——口诀"四不炸，五要管"，这时
       * 炸弹就是为了不让对手接牌权走完，"殿后"根本没有下一轮了。 */
      const bombRedundant = !isFree && last && TIER(last) === 0 && after === 1
        && liveOppMin() > 4
        && top.some(q => q !== p && !isBoom(q) && afterCache.get(q) === 1);
      /* 2026-11-15（用户反馈"炸弹总是在最后才建议出，太保守"）：两类时机
       * 开炸不再算"乱开"——① 手牌 ≤8 张的收尾阶段开炸直接让手数下降（炸完连着清场）；
       * ② 桌上普通牌型、手上没有任何普通候选压得住（炸弹是唯一夺权路径）。
       * 注意①要限收尾阶段：开局/中盘（手牌还很多）为省 1 手开炸是无谓浪费。 */
      const noNormalBeater = !isFree && last && TIER(last) === 0
        && !plays.some(q => TIER(q) === 0);
      /* 2026-11-16（图4：对手还一大把牌就领出同花顺，出完剩一堆散牌没法处理）：
       * 删掉"手牌 ≤8 张、开炸手数下降就不算乱开"的口子——收尾阶段先出散张、
       * 硬牌留收官才是稳的（图14 用户原则）；硬牌换牌权只有"炸完剩一手"
       * （after<=1）或"对手快走完/反制/没普通牌压得住"这几个正当时机。 */
      /* 2026-11-19（fix28，用户截图③⑥"我炸弹加同花顺有3个，该出炸弹抢牌权"）：
       * 对手领出大牌（K/A/级牌/王单张）多半是要跑牌的信号——这时候炸弹管住、
       * 夺回牌权让自己接着走牌，只要炸完手数真的下降（after <= before-1），
       * 就不算"乱开"。口诀"他打大牌我管牌"。仅限主攻（助攻不抢节奏）。 */
      const lastTopOrd = last ? Math.max(...last.cards.map(c => ordOf(c, lv))) : 0;
      /* fix71：手里现有几个炸（4 张同点 + 有配时的三张准炸）——开炸前先看"烧不烧得起" */
      const bombsInHand0 = (() => {
        let n = 0;
        for (const [, cnt] of rankNatCnt) if (cnt >= 4) n++;
        if (wildCnt >= 1) for (const [, cnt] of rankNatCnt) if (cnt === 3) n++;
        /* fix71-B2：同花顺也是一门炸——"炸弹充裕"（img1 三个炸）时它该算进预算 */
        try { n += tonghuaAssets(myHand, lv).count || 0; } catch { /* 保守忽略 */ }
        return n;
      })();
      /* 只限单张领出（v15 回归：对K 在桌、手握5555——"拆出级牌对压住"比
       * 整炸更省，大牌领出信号只对单张成立）。 */
      /* fix49（2026-11-26，用户场景"跟单A 该出大王，不该烧 4 张炸"）：
       * "他打大牌我管牌"只对真威胁成立——级牌/王（≥15 档）或对手已接近
       * 走完（≤8 张）。单 A/K 领出、对手还一大把时，A 多半只是探路/过牌，
       * 为它开炸是把"小炸及时用"的纪律打穿；大王这种封顶单张足够管。 */
      /* fix71-D（2026-12-07，img4"刚开始没几轮，就把唯一的炸弹出了太冒险"）：
       * "他打大牌我管牌"要连"我烧得起"一起算——25 张、手里就一个炸、炸完还剩
       * ≥3 手时，为一张单张大王开炸只换一次牌权，牌权还守不住。开炸要满足
       * "手牌已不多（≤14）/ 炸够用（≥2 个）/ 炸完就收官（after≤2）"之一。 */
      const bigLeadStop = !isFree && last?.t === 'single' && roles?.mine === 'lead'
        && lastTopOrd >= 13 && after <= before - 1
        && (lastTopOrd >= 15 || oppMin3 <= 8)
        && (myHand.length <= 14 || bombsInHand0 >= 2 || after <= 2);
      /* 2026-11-20（fix30，用户截图①"我4手能走完、手里2个炸弹，为什么不开炸"）：
       * 进攻视角的开路炸——此前 must 全是防守视角（对手快走完/反制/没普通牌压得住），
       * 漏了"自己就是先走热门"的情形：剩手数很少、非炸手数 ≤ 炸弹能买到的控制次数时，
       * 炸弹就是走牌链的一环（炸→出→炸→出=清场），再留着只会让对手越走越近，
       * 而自己的非炸手（顺子/三带二）永远等不到牌权。条件：压牌（非领出——领出时已有
       * 控制权，该先走弱手省弹药）+ 主攻 + 剩手 ≤ 5 + 手里炸弹（4张炸/癞子准炸）≥ 2
       * + 非炸手数 ≤ 2。 */
      const bombsInHand = bombsInHand0;
      /* fix130-B：多炸开路——3 门炸在手、中盘、炸完手数不涨的四张炸领出，
       * 算"该开就开"的节奏牌（见 must 处注释）。 */
      const bombInitiative = p.t === 'bomb' && isFree && after <= before
        && liveOppMin() >= 10 && bombsInHand0 >= 3;
      /* ownRush 只补位：有"手数进度同样好（after 不比炸差）"的普通跟法时，
       * 普通跟法优先、炸弹不抢这个出场位（test-v16①：三J 在桌、三个A 正好
       * 反压且进度相同——炸弹别来搅局）；只有普通牌压不住/压了进度更差时，
       * 开路炸才是正确的出场方式。 */
      const normalFollowAfter = plays.filter(q => !isBoom(q) && TIER(q) === 0)
        .reduce((a, q) => Math.min(a, afterCache.get(q) ?? 99), 99);
      /* fix71-B4（probe-v59 S3 保护）：桌上只是单张、手里还有级牌能免费压住时，
       * 不该拿同花顺去换这一次牌权——级牌跟是本职（fix58-9"有打有收"）。 */
      const cheapSingle = !isFree && last?.t === 'single'
        && myHand.some(c => !isJoker(c) && rankOf(c) === lv
          && orderOfRank(lv, lv) > orderOfRank(last.rank ?? 0, lv));
      const ownRush = !isFree && roles?.mine === 'lead' && !cheapSingle
        && after <= before - 1
        && before <= 5 && bombsInHand >= 2 && before - bombsInHand <= 2
        && after < normalFollowAfter
        /* fix34（用户反馈"我的炸弹还小、外面估计还有更大的炸，炸后剩走不掉的牌，
         * 不如留着后面用"）：开路炸必须是够大的炸（10 及以上）或对手快走完的
         * 紧急局面——小炸开路换来的牌权守不住，白拆控制力。 */
        /* fix71-A：同花顺候选只有 high、没有 rank——旧判据 orderOfRank(undefined)
         * 恒 false，于是"同花顺当开路炸"永远不成立（img1 炸弹充裕却劝不要）。 */
        && (orderOfRank(p.rank ?? p.high ?? 0, lv) >= 10 || oppMin3 <= 2 || bombsInHand >= 3);
      /* fix48-A（2026-11-26，用户截图"刚开局就用最大的同花顺拿一手牌权，而还有
       * 两个炸弹可以出，似乎没必要"）：同花顺是压过一切普通炸弹的终结资产
       * （口诀"小炸及时用，大炸留收官"里的大炸就含它）——开局（谁都没到危险线）
       * 拿它去接一张单张大牌，只换一次牌权，弹药就烧没了。此时按"不要"处理：
       * 各家剩牌都多、对家不需要救，让过这一手；同花顺留到对手开炸反压或
       * 收官冲游时再出，那时必抢回牌权。炸弹不受这条管——它另有"他打大牌
       * 我管牌"（bigLeadStop）的既有纪律。触发条件收得很窄：跟单张（≥K 档）
       * + 打完不止剩一手 + 对手/对家都 ≥10 张 + 自己 ≥12 张。 */
      const tonghuaEarlyWaste = p.t === 'tonghua' && !isFree && last?.t === 'single'
        && lastTopOrd >= 13 && after >= 2 && rest.length > 4
        && oppMin3 >= 10 && (counts[partnerSeat] ?? 27) >= 10
        && myHand.length >= 12;
      /* fix71-C（2026-12-07，img6"左手AI就剩6张，是不是该炸了啊"）：危险线从
       * 4 张提到 6 张——一手最多就是 6 张（连对 3 对 / 钢板 2 组 / 三连对），
       * 对手剩 6 张等于"一手就能走完"，这一手不炸就是送他走。 */
      /* fix72-D（2026-12-07，回归：probe-v58 S1 同花顺→J 压过了对A 3 分）：
       * 危险线（对手 ≤6 张）能让"4 张炸"上位，但不能让**同花顺**为普通一手
       * 上位——同花顺是压过一切普通炸的终结资产，有普通牌型能压住这一手时，
       * 先用普通牌压、同花顺留着反制/收官（口诀"大炸留收官"）。 */
      const dangerLine = oppMin3 <= 6
        && (p.t !== 'tonghua' || noNormalBeater || counter || after <= 1);
      /* fix113（用户图3"剩下的都是炸弹，还是先出炸弹拿头游要紧"）：
       * 整手都是硬牌（全炸/同花顺/封顶牌）时不存在"先清散牌"这条路，
       * 炸弹本身走牌链的一环，逐手开炸就是要抢牌权冲头游，
       * 不能按"留炸收官"一刀切全剪掉。 */
      const allHardHand = allHardRest(myHand, lv);
      const restAllHard = allHardRest(rest, lv);
      const must = !tonghuaEarlyWaste && (counter || dangerLine || (smallBomb && oppMin3 <= 5)
        || after <= 1 || rest.length <= 4 || p.cards.length === myHand.length || allHardHand
        || (noNormalBeater && (oppMin3 <= 6 || myHand.length <= 8))
        || bigLeadStop || ownRush
        /* fix44-E（2026-11-24，用户"对家都走完了，当然可以炸啊"）：对家已走完
         * （我方已拿头游），对手接了牌权就能安心跑二游——这时候炸弹没有
         * "留后手"的价值，对手 ≤6 张时该炸就炸，拦住二游。 */
        || (!isFree && (counts[partnerSeat] ?? 0) === 0 && oppMin3 <= 6)
        /* fix45-J（2026-11-25，审计局22/31：对手已经拿了头游、另一个对手还在
         * 跑，我方却把炸弹憋到输——双上输整局代价最大。对手已走完一家时，
         * 炸弹"留后手"的价值清零：拦住二游比什么都重要，对手 ≤8 张该炸就炸。） */
        || (!isFree && [0, 1, 2, 3].some(s2 => s2 !== mySeat && s2 !== partnerSeat
              && (counts[s2] ?? 27) === 0) && oppMin3 <= 8)
        /* fix130-B（2026-12-29，用户"手上有三个炸弹，可以考虑炸了拿牌权的"）：
         * 多炸在手的中盘领出不该被 hardLeadEarly 一刀切按"留炸收官"剪掉——
         * 炸够 3 门、对手还远没到危险线时，用四张炸抢一次牌权接着走牌，
         * 剩下的炸照样有反压/收官的余量，这正是"该开就开"的节奏牌。
         * 豁免收窄：只豁免 4 张炸（同花顺仍按"大炸留收官"的既有纪律管）、
         * 炸完手数不涨（after <= before）、对手最少 ≥10 张。 */
        || bombInitiative);
      /* fix47-N1（2026-11-26，用户"先jjjj炸弹是不是有风险被压就得不到二游要计算
       * 啊-现在看不到精细的算牌过程"）：开炸的风险账要亮出来——按记牌口径数
       * "外面还可能有多少门更大的炸"（未见 ≥4 张的更大点数 + 未见的王），
       * 连同"被反压的代价"和"为什么仍要/不要开"一起讲。 */
      let biggerBombs = [];   // fix65-B：提到块外供 winNext 否决复用（同花顺候选保持空）
      if (p.t === 'bomb') {
        for (let rr = 3; rr <= 15; rr++) {
          if (orderOfRank(rr, lv) <= orderOfRank(p.rank, lv)) continue;
          const mine = myHand.filter(c => !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === rr).length;
          const outCnt = seen.reduce((acc, cnt, c) => acc + (cnt && !isJoker(c) && rankOf(c) === rr ? 1 : 0), 0);
          if (8 - mine - outCnt >= 4) biggerBombs.push(rn(rr, lv));
        }
        const jokerOut = outsideCount(seen, 17, lv, myHand.filter(c => isJoker(c) && suitOf(c) === 4).length)
          + outsideCount(seen, 18, lv, myHand.filter(c => isJoker(c) && suitOf(c) === 5).length);
        if (biggerBombs.length || jokerOut >= 1) {
          const biggerTxt = biggerBombs.length ? `${biggerBombs.join('、')} 的炸${jokerOut >= 1 ? '和王' : ''}` : '王';
          why.push(`开炸前算了笔风险账：外面还可能有 ${biggerTxt} 能反压这手炸${p.len && p.len > 4 ? `（${p.len} 张）` : ''}——被压住就白丢一个炸${must ? `；但${oppMin3 <= 4 ? `对手只剩 ${oppMin3} 张，拦牌权更要紧` : '这一手是关键牌权'}，值得冒这个险` : '；这一手不是非炸不可，先忍一手更稳'}`);
          facts.push({ k: 'bombRisk', n: biggerBombs.length + (jokerOut >= 1 ? 1 : 0) });
        }
      }
      /* 2026-11-16（图4）：领出硬牌但打完还剩两手以上、对手又没到"五要管"
       * 的火候——这一炸/一顺只换一次牌权，剩下的散牌照样难走，重罚让
       * "先清散张"反超；等对手快走完或能连着收官时再用。
       * （放在 keep 判定之前：被 keep=false 排除的候选也要带上这个理由） */
      if (isFree && after >= 2 && liveOppMin() >= 5 && rest.length >= 3
          && !allHardHand && !restAllHard && !bombInitiative) {
        add('misc', -(170));
        why.push(`对手还都有一把牌（最少的 ${liveOppMin()} 张），这手硬牌甩出去只换一次牌权，剩下的散牌还是难走——先清散牌，硬牌留到能收官或反制时再用`);
        facts.push({ k: 'hardLeadEarly', n: liveOppMin() });
      } else if (bombInitiative) {
        add('misc', 30);
        why.push(`手上炸够多（${bombsInHand0} 门）——用这手炸抢牌权接着走牌，剩下的炸留作反压/收官，该开就开`);
        facts.push({ k: 'bombInitiative', n: bombsInHand0 });
      }
      /* fix49-H（2026-11-26，用户截图"出对J——清掉1张散牌，更要拆同花顺10"
       * "这里拆了同花顺风险太大"）：残局（手上 ≤10 张）手里有整条现成同花顺
       * 时，领它几乎必拿牌权、出完剩牌直接收官；拆它去出对子/散张是把最硬的
       * 资产打碎——同花顺被压的概率远小于小对。整组先走。 */
      if (isFree && p.t === 'tonghua' && !split && !st.penalty
          && myHand.length <= 10) {
        add('misc', 70);
        why.push('残局整组同花顺先走——它压过一切普通牌，出完剩下的牌直接收官；拆它出小牌是把最硬的资产打碎');
        facts.push({ k: 'endTonghuaLead' });
      }
      /* fix62-B（2026-12-02，img7"出同花顺还是太冒险啊，打了就没炸弹了，
       * 而各家的牌还不少，对家还有发力空间"；fix61 img17"出同花顺也点早，
       * 可以再观察下，等等对家"）：中盘（手上 >10 张）领出同花顺要过三道
       * 账——①出完手里再无真炸/准炸托底（打了就没炸了）；②对手最少的
       * 还剩 >8 张（牌还多，同花顺拿了牌权也接管不了场面）；③对家还有
       * >8 张没走完（还有发力空间，可以等对家先发力再出）。三道全占就
       * 软劝留手——不硬禁（牌权诱惑真实存在），只是"再观察一下"。 */
      if (isFree && p.t === 'tonghua' && !split && !st.penalty
          && myHand.length > 10) {
        const rest = myHand.filter(c => !p.cards.includes(c));
        const restTh = tonghuaAssets(rest, lv);
        const used2 = new Map(restTh.usedCnt || []);
        const cnt2 = new Map();
        let restBombs = restTh.count;
        for (const c of rest) {
          if (isJoker(c) || isWildCard(c, lv)) continue;
          const r = rankOf(c);
          if ((used2.get(r) || 0) > 0) { used2.set(r, used2.get(r) - 1); continue; }
          cnt2.set(r, (cnt2.get(r) || 0) + 1);
        }
        for (const [, k] of cnt2) if (k >= 4) restBombs++;
        const partnerN2 = counts[partnerSeat] ?? 27;
        if (restBombs === 0 && oppMin3 > 8 && partnerN2 > 8) {
          add('misc', -(55));
          why.push(`中盘就烧同花顺有点冒险——出完它你手里就没有炸弹/准炸托底了，而对手最少的还剩 ${oppMin3} 张、对家还有 ${partnerN2} 张没发力：这一轮可以先出别的手观察一下，同花顺留到对手开炸反压、或对家发力完你再收割的时候出，那时一出手就是头游节奏`);
          facts.push({ k: 'tonghuaHoldMid', oppN: oppMin3, partnerN: partnerN2 });
        }
      }
      /* 2026-11-16（图13/图14 收尾原则）：手上就剩几把了，开炸抢下牌权，
       * 剩下的小牌/硬牌跟着上岸——这时候弹药就是该用的 */
      if (isFree && myHand.length <= 6 && !counter
          /* fix111（2026-12-23，用户图4/图5"不该用炸/该出单2再用炸弹收"）：
           * 普通牌同样能把牌走到"剩一手"（如单级牌/小单张）时，这炸是拿来
           * 收官/反压的，不能因为手牌少就无脑加分推它先烧。 */
          && after <= 2
          && !top.some(q => q !== p && !isBoom(q) && (afterCache.get(q) ?? 99) <= after)) {
        add('misc', 40);
        why.push(`手上只剩 ${myHand.length} 张，开炸抢下牌权，剩下的牌跟着上岸`);
        facts.push({ k: 'bombNow', seat: liveOppNear().seat, n: oppMin3 });
      }
      /* fix66-A（2026-12-06，img1"这里用同花顺抢牌权真有必要吗，这是手上最大的
       * 炸弹了…手上的顺子太小，单牌还有大王没走，现在出炸弹后面这些牌可能走不掉
       * ——你现在就是单纯为了减少当下的手数"）：炸弹换牌权的账不能只算"这手出完
       * 少几手"，还要算"换来的这一次牌权够走几手"。跟牌（含反压对手的炸）时，
       * 若这是手上最后一个炸、出完还剩 ≥2 手、剩下的是小顺子/散单这类只能靠牌权
       * 才走得掉的牌，而对手都还有 >8 张（没人到危险线）——这一手先让：对手炸完
       * 还得继续出普通牌，我们用普通牌接得住；终结资产留到他再开炸/收官冲游时，
       * 那才是必抢的牌权。 */
      const lastBombPower = (() => {
        if (isFree || !isBoom(p) || winsNow) return null;
        if (myHand.length < 12) return null;  // 手牌已经不多：炸就是收官链的一环
        if (oppMin3 <= 8) return null;        // 有人到危险线：必须管
        if (after < 3) return null;           // 出完只剩一手/两手：那是收官链，该炸
        if (bigLeadStop) return null;         // 对手领大牌明显要跑
        /* 只拦"大炸"：同花顺、或点数 ≥Q 的炸——小炸本来就该及时用 */
        if (p.t !== 'tonghua' && p.t !== 'saturn'
            && orderOfRank(p.rank ?? 0, lv) < 12) return null;
        /* 出完剩几个"能拿牌权"的炸。fix71-B（2026-12-07，img1"炸弹充裕，
         * 可以考虑炸弹啊，剩下不是炸弹的只有两手"）：旧口径只认点数 ≥10 的
         * 4 张炸，5555/3333 这种小炸一律不算，于是"炸弹充裕"被算成"没后手"。
         * 改成全口径（同花顺 + 任意 4 张炸 + 有配时的三张准炸），再拿"出完后
         * 的非炸手数"跟炸数比：每个炸够买一手，这一炸就是收官链的一环。 */
        let restB = 0;
        try {
          const th2 = tonghuaAssets(rest, lv);
          restB += (th2.count || 0);
          const u2 = new Map(th2.usedCnt || []);
          const c2 = new Map();
          for (const c of rest) {
            if (isJoker(c) || isWildCard(c, lv)) continue;
            const r2 = rankOf(c);
            if ((u2.get(r2) || 0) > 0) { u2.set(r2, u2.get(r2) - 1); continue; }
            c2.set(r2, (c2.get(r2) || 0) + 1);
          }
          for (const [, k2] of c2) if (k2 >= 4) restB++;
          if (rest.some(c => isWildCard(c, lv))) for (const [, k2] of c2) if (k2 === 3) restB++;
        } catch { restB = 0; }
        /* 出完剩几个炸 = 后面还能买几次牌权；要走的弱牌组数超过它，这一次牌权
         * 就是"借来的"，问题没解决（fix66-A 第二轮：用户场景手里还有 4 张炸，
         * 但小顺子+散单+大王仍走不掉——不是"最后一炸"才拦）。 */
        /* 剩余牌里有没有"只能靠牌权才走得掉"的小牌 */
        const weakG = [];
        try {
          for (const g2 of arrangeHand(rest, lv).groups) {
            const nat = (g2.cards || []).filter(c => !isJoker(c) && !isWildCard(c, lv));
            if (!nat.length) continue;
            const hi = Math.max(...nat.map(c => rankOf(c)));
            const lo = Math.min(...nat.map(c => rankOf(c)));
            if (g2.kind === 'single') {
              const c0 = g2.cards[0];
              if (!isJoker(c0) && !isWildCard(c0, lv) && orderOfRank(rankOf(c0), lv) < 15) weakG.push(`单${rn(rankOf(c0), lv)}`);
            } else if (g2.kind === 'pair') {
              if (orderOfRank(lo, lv) <= 11) weakG.push(`对${rn(lo, lv)}`);
            } else if (['shunzi', 'liandui', 'gangban'].includes(g2.kind)) {
              if (orderOfRank(hi, lv) <= 10) {
                weakG.push(`${g2.kind === 'shunzi' ? '顺子' : g2.kind === 'liandui' ? '连对' : '钢板'}${rn(lo, lv)}-${rn(hi, lv)}`);
              }
            }
          }
        } catch { weakG.push('散牌'); }
        if (!weakG.length) return null;
        if (weakG.length <= restB) return null;   // 剩下的炸够把这些弱牌一组一组送走
        /* fix71-B：出完剩的非炸手数 ≤ 手上炸数 → 每个炸正好买一手，这炸就是
         * 收官链的第一环（img1：18 张、炸充裕、非炸只剩两手，该炸而不是让）。 */
        if (after - restB <= restB) return null;
        return { hands: after, weak: weakG, restB, partnerN: counts[partnerSeat] ?? 27, counter,
          bigJ: rest.some(c => isJoker(c) && suitOf(c) === 5) };
      })();
      if (tonghuaEarlyWaste) {
        add('misc', -(230)); keep = false;
        const partnerN = counts[partnerSeat] ?? 27;
        why.push(`同花顺是我压过一切炸弹的终结资产——${seatCn(lastPlayer)}领单张就烧它去接，只换一次牌权：算牌看，对手最少的还剩 ${oppMin3} 张、对家还有 ${partnerN} 张，没人到危险线，不用救也不用抢节奏。这手"不要"让它过去，同花顺留到对手开炸反压或我收官冲游时再出，那时必抢回牌权`);
        facts.push({ k: 'tonghuaKeepEarly', seat: lastPlayer, n: oppMin3, partnerN });
      }
      else if (lastBombPower) {
        add('misc', -(210)); keep = false;
        const f = lastBombPower;
        why.push(`桌上这手（${comboText(last, lv)}）只有${p.t === 'tonghua' ? '同花顺' : '炸'}压得过——可这是你手上最大的一手牌：出完还剩 ${f.hands} 手，${f.weak.join('、')} 这些都得靠牌权才走得掉，换来的这一次牌权只够走一手，剩下 ${f.restB} 个炸也只够再买 ${f.restB} 次。对手最少的还有 ${oppMin3} 张、对家还有 ${f.partnerN} 张，没人到危险线——先让过去，${p.t === 'tonghua' ? '同花顺' : '炸'}留到他再开炸、或你收官冲游时，那才是必抢的牌权`);
        facts.push({ k: 'lastBombPower', n: oppMin3, partnerN: f.partnerN, hands: f.hands,
          weak: f.weak.slice(0, 2).join('、'), isTh: p.t === 'tonghua', counter: !!f.counter,
          bigJ: f.bigJ });
      }
      else if (!must) { add('misc', -200); keep = false; why.push(`炸弹先留着——现在开只是换一次牌权，收不回来：炸完还剩 ${after} 手牌要走，这一手牌权买不回那些手`); facts.push({ k: 'keepBomb', after }); }
      else if (bombRedundant) {
        add('misc', -(80)); keep = false;
        why.push('普通牌型同样能走成"剩一手"——炸弹留作后手殿后更稳，别提前烧掉');
        facts.push({ k: 'keepBombFinish' });
      }
      else {
        if (bigLeadStop) {
          why.push(`对手领这么大的牌多半是要跑牌了——${p.t === 'tonghua' ? '同花顺' : '炸弹'}这时候管住、夺回牌权，你的牌还能接着走（${before}→${after} 手）`);
          facts.push({ k: 'bombStopBig' });
        }
        if (counter) {
          add('misc', 30 + (p.t === 'tonghua' ? 10 : 0));
          why.push(p.t === 'tonghua'
            ? '桌上是炸弹/大牌，我整组同花顺压回去正好收一大把——同花顺这时候就该用'
            : '桌上是炸弹/同花顺，我炸回去正好收一大把——炸弹这时候就该用');
          facts.push({ k: 'bombCounter' });
        }
        if (ownRush) {
          add('misc', 60);
          why.push(`你自己只剩 ${before} 手、手里还有 ${bombsInHand} 个炸弹——这炸就是走牌链的第一环（炸→出→炸→出=清场），再留着对手只会越走越近`);
          facts.push({ k: 'ownRush', hands: before, bombs: bombsInHand });
        }
        if (oppMin3 <= 4) { why.push(`对手只剩 ${oppMin3} 张，随时可能一手走完——这炸必须开，不然就是送他头游`); facts.push({ k: 'bombNow', seat: liveOppNear().seat, n: oppMin3 }); }
        else if (smallBomb && oppMin3 <= 5) { why.push(`小炸及时用（对手只剩 ${oppMin3} 张了）：小炸留着也是被换掉，先拿牌权`); facts.push({ k: 'bombNow', seat: liveOppNear().seat, n: oppMin3 }); }
        /* 2026-11-15（用户实例：7 张 = 同花顺+对A，提示却先出同花顺）：
         * "炸完剩一手"时先看剩下那手硬不硬——剩的是普通牌（对A），对手
         * 可能用对级牌压住它，我先出硬牌反而把自己卡死。正确次序：
         * 先走"可能被压的"，硬牌（压不住的）留收官。→ 剩牌非硬时降权，
         * 让"先出可被压的那手"反超。 */
        /* fix65-B（2026-12-06，img11"现在就炸，这个炸弹太小基本拿不到牌权，
         * 不如再观察下，看看三带二JJJ99后面能不能跑掉"）：小炸（4张、点数
         * <10）在对手还深（>8 张）时强开，被大炸反压就是白丢控制力。关键
         * 不是"炸完剩一手"就加分，而是剩下那手能不能真的拿到牌权——剩的
         * 是普通牌（三带二/顺子）又能被外面的大炸压住时，开炸只是把牌权
         * 送给别人。加否决线：小炸 + 剩非硬 + 外面 ≥3 门大炸 + 对手 >8
         * → 不加 winNext 分、劝先观察，让那手普通牌等别人出同型时跑掉。 */
        /* fix71-B3（img1"炸弹充裕，可以考虑炸弹"）：手里 ≥3 门炸时，小炸开路
         * 不是"没牌权"——后面还有同花顺/大炸托底，这次牌权买来就是让弱手走。 */
        const smallFarWeakRest = smallBomb && orderOfRank(p.rank, lv) < 10
          && !counter && !isFree   // 反制桌上的炸弹/领出时不拦——那必须管
          && !restIsHard && oppMin3 > 8 && biggerBombs.length >= 3
          && bombsInHand0 < 3;
        if (winNext && !smallFarWeakRest) {
          /* fix111（2026-12-23，用户图5"是收尾阶段，当然应该出单2再用炸弹收"）：
           * 普通牌也能走到"剩一手"、而且它不碰这手炸弹（炸弹完整留在手里收官）时，
           * 先出普通牌、炸弹殿后最稳——最后一张炸一出手就结束，不会先把炸烧掉
           * 再留一张单牌被外面更大的炸反卡。此时不再给炸先走 +250。 */
          const normalKeepsBomb = top.some(q => q !== p && !isBoom(q)
            && (afterCache.get(q) ?? 99) <= after
            && !q.cards.some(c => p.cards.includes(c)));
          if (!restIsHard) {
            add('bombWinNext', 110);
            why.push('炸完这手剩一手——不过剩下那手可能被对手压住，更稳的是先走它、把这手硬牌留收官');
          } else if (!normalKeepsBomb) {
            add('bombWinNext', 250);
            why.push('炸完这手，剩下的正好是一整手硬牌——下一手直接上游');
          }
          facts.push({ k: 'winNext' });
        } else if (smallFarWeakRest) {
          add('misc', -(120)); keep = false;
          why.push(`这个小炸（${rn(p.rank, lv)}炸）现在开基本拿不到牌权——对手最少的还剩 ${oppMin3} 张，外面还可能有 ${biggerBombs.length} 门更大的炸能反压它；炸完剩的那手是三带二/顺子这种普通牌，被压一趟这炸就白丢了。不如先过，看看那手普通牌能不能在别人出同型时跑掉，炸弹留到对手逼近或要抢关键牌权时再开`);
          facts.push({ k: 'smallBombNoPower', n: biggerBombs.length, oppN: oppMin3 });
        }
      }
    }
    // 任意一手：打完之后只剩一手牌，离上游就差一次牌权——明显加分（2026-11-11）
    if (!isBoom(p) && after === 1 && rest.length > 0 && (isFree || TIER(p) === 0)) {
      add('misc', 60);
      why.push('打完这手只剩最后一手——离上游就差一次牌权');
      facts.push({ k: 'oneLeft' });
      /* 2026-11-15（用户实例：7 张 = 同花顺+对A，旧版推荐先出同花顺）：
       * 剩下那手是硬牌（对手压不住）时，这手先走是必胜次序——
       * 就算这手被对手压住，硬牌也能把牌权抢回来收官；
       * 反过来先出硬牌，剩下这手普通牌可能被对级牌卡死。 */
      if (restIsHard) {
        add('misc', 90);
        why.push('这手先走：就算被压，剩下的硬牌也能抢回牌权收官——压不住的牌留最后最稳');
        facts.push({ k: 'hardFinisher' });
      }
      /* v100 图1（用户"这里还是出88833保险，再用JJJ44收啊"）：残局两手同型、
       * 都不封顶时，先出小的、把大的留作最后一手收官——被压了还有更大的一手
       * 能抢回牌权；反过来先烧大的、只剩小的，被压就再也接不回来。
       * fix99 的 hardFinisher 只管"剩下的是封顶硬牌"，这里补"剩下的同型但更大"
       * 这一档，避免两个三带二/三张/对子被 endgameBig 带偏先走大的。 */
      if (!restIsHard && p.t === 'trio2') {
        const restG = arrangeHand(rest, lv).groups;
        /* v100 收紧：只奖励"两手都是现成整组、谁都没拆结构"的先小后大——
         * 从三张里借对子凑的三带二（777 带 KK 借 KKK 的对）不算：那手已经在
         * 拆结构，留大的那手没意义（probe-v99 S2 靠这条守住 A 未断的旧行为）。 */
        const clean = !(facts || []).some(f =>
          ['structHit', 'pairFromTrioFollow', 'pairBreakRisky', 'softSplit', 'trio2BreaksBomb'].includes(f.k));
        const sameShape = clean && restG.length === 1 && restG[0].cards.length === rest.length
          && restG[0].kind === p.t;
        if (sameShape) {
          const ordRest = restG[0].kind === 'trio2'
            ? orderOfRank(restG[0].trio ?? rankOf(restG[0].cards.find(c => !isJoker(c)) ?? 0), lv)
            : orderOfRank(rankOf(restG[0].cards.find(c => !isJoker(c)) ?? 0), lv);
          const ordPlay = p.t === 'trio2'
            ? orderOfRank(p.trio ?? 0, lv)
            : orderOfRank(rankOf(p.cards.find(c => !isJoker(c)) ?? 0), lv);
          /* A/级牌/王是控场牌——按 fix95/技巧页该在关键手主动拿牌权，不是单纯
           * "留最后收官"的普通大牌（v95 S2：三个A锁死，出它才拿牌权）。这里只
           * 让比 A 小的三头吃"留大收官"，避免把控场牌也按普通次序留着。 */
          if (ordRest > ordPlay && ordRest < orderOfRank(14, lv)) {
            add('misc', 45);
            why.push('这手先走小的：留更大的一手在最后——被压了还能用它抢回牌权收官，先把大的烧了只剩小的就接不回来');
            facts.push({ k: 'reserveBigger', restOrd: ordRest, playOrd: ordPlay });
          }
        }
      }
      /* 残局决胜（v0.16 修）：同样"出完剩一手"，优先一次多走几张——
       * 用户实例：手里 222+7（打8），旧版被"清散张"加分带偏去先出单张 7；
       * 先出成把的赢回一次牌权就能领着最后一张直接上岸，先出单张则多半交出牌权。 */
      if (isFree && !early && myHand.length <= 8 && p.cards.length >= 3) {
        add('misc', 22);
        why.push('先把成把的走掉——赢回一次牌权，就能领着最后一张上岸');
      }
      /* 成把的高牌（级牌/A 的三张、连对、钢板）外面接不住——残局先拿牌权最稳。
       * 注意口径：2 是全场最小的牌（官方排序 …3>2），"222"这种最小三张不在此列。
       * 2026-11-16（图13"快结束了要出大牌让对手接不住"）：门槛从 ≤6 张放宽到
       * ≤8 张、"够大"从 A 下调到 J——残局末段大牌走在前面就是压场。 */
      if (isFree && !early && myHand.length <= 8 && p.cards.length >= 3
          && Math.max(...p.cards.map(c => ordOf(c, lv))) >= 11) {
        add('misc', 26);
        why.push('这把牌够大、对手基本接不住——先拿牌权，领着剩下的牌上岸');
        facts.push({ k: 'endgameBig' });
      }
    }
    /* 大牌晚用（主攻时放宽：主攻就是要用大牌抢牌权）
     * 口径：2 是全场最小的牌（官方 3>2），bigN 只统计王/级牌——
     * 领出阶段（自己选先手）甩王/级牌是最亏的：它本来是用来抢回牌权的。 */
    const bigN = p.cards.filter(c => isJoker(c) || rankOf(c) === lv).length;
    if (bigN && TIER(p) === 0) {
      const w = isFree ? (early ? 26 : 12) : (roles.mine === 'lead' ? 8 : 16);
      add('misc', -(bigN * w));
      if (isFree && early) facts.push({ k: 'bigLead', n: bigN });
    }
    /* 领出"整手都是王/级牌"（单张或对子）：王和级牌是用来抢回牌权的，
     * 拿它开路等于把命根子当小牌打——除非手上没别的东西可出。
     * 2026-11-18（fix27，用户"打大王然后同花顺和炸弹收尾多好"）例外：
     * 残局（手牌 ≤12 张）领出这张必赢的大牌后，剩下的牌过半是硬牌
     * （同花顺/炸弹）且 ≤3 手——这就是"必赢大牌开路、硬牌链收尾"的标准
     * 收官，该出手时就出手，不再罚反奖。 */
    if (isFree && myHand.length > 5 && p.cards.length <= 2
        && p.cards.every(c => isJoker(c) || rankOf(c) === lv)) {
      /* fix41-C（2026-11-23，用户截图"为什么出小王一张而不是对A，然后对小王"）：
       * 双王在手时单领一张王=把天王炸拆了——压一切的牌打散成两个大单张，
       * "硬牌链"的收益不再成立。重罚让位给对A/整组；真要走双王就整组走。 */
      const splitSaturn = p.cards.some(c => isJoker(c)) && myHand.filter(isJoker).length >= 2;
      const restHardRatio = rest.length
        ? rest.filter(c => hardCards.has(c)).length / rest.length : 0;
      /* 门槛 after>=3（fix27 校准）：只剩 2 手时整组同花顺/炸弹自己领出去更省
       * （test-v10 实例：同花顺+级牌+小王，先领小王不如整组同花顺一次走 5 张）。 */
      if (splitSaturn) {
        /* fix134（2026-12-30，用户图2"应该出10而不是q，先清小牌啊"）：中盘
         * （对手都还深 ≥10 张）单领大王把天王炸打散，还要赔上"对手必须烧
         * 大牌才能压小单"的顺风局——旧 −220 会被"safe+手数减少"的短期账盖过
         * （实局 5→4 且大王没人接得住 → 照样出头）。对手 ≥10 张时加档到
         * 与 bigLead 同级 −320：小牌开路让对手烧大牌，双王留到关键时整组走。 */
        const midDeep = liveOppMin() >= 10;
        add('saturnSplit', midDeep ? -320 : -220);
        why.push(midDeep
          ? '双王是天王炸——中盘单领一张王，把压一切的牌打散成两张大单张，对手都还深根本轮不到它收官；先清小单张让对手烧大牌压，双王留到关键时整组走（小牌开路、大牌收官）'
          : '双王是天王炸——单领一张等于把压一切的牌打散了；先走对A这类普通牌，双王留着一起收官');
        facts.push({ k: 'saturnSplit', n: midDeep ? 320 : 220 });
      } else if (myHand.length <= 12 && after >= 3 && after <= 3 && restHardRatio >= 0.5) {
        add('hardChainLead', 190);
        why.push('残局硬牌链：这张必赢的大牌先领出去，后面的同花顺/炸弹跟着收尾——该出手时就出手');
        facts.push({ k: 'hardChainLead' });
      } else {
        add('bigLead', -320);
        why.push('王和级牌是抢回牌权用的，不能拿来开路');
        facts.push({ k: 'bigLead', n: p.cards.length });
      }
    }    // 逢人配是战略资源：普通牌型（顺子/对子/单张）别拿癞子凑——留给炸弹/同花顺（2026-11-11）
    // "明明能出大王压住，却建议用红桃级牌去补顺子"就是缺了这条
    const wildN2 = p.cards.filter(c => isWildCard(c, lv)).length;
    if (TIER(p) === 0 && wildN2) {
      /* fix58-9（2026-12-01，用户截图"级牌2是可以有打有收的"——跟单A 手握
       * 级牌单张+JJJ癞子准炸，引擎把级牌单张罚成 -596 推了同花顺）：级牌
       * 单张跟桌面大牌（≥Q）是它的本职用法——刚够压就是正着（fix55-C），
       * 不许按"当普通牌打掉"罚死。 */
      const lastOrd0 = (!isFree && last) ? orderOfRank(last.trio ?? last.rank ?? 0, lv) : 0;
      /* fix59-2e（2026-12-01）：img8"级牌有打有收"（S6 手牌10张，跟单A）
       * 与 img11"别拆同花顺"（手牌22张中盘，出级牌=抽走 ♥10JQK+2♥ 补顺的
       * 料、手数7→10）按手牌深度分界：残局(≤16张)级牌单张刚够压=本职用法；
       * 中盘拆了成品顺/手数涨≥2 就不算 duty，让它沉到"不要"。 */
      const dutyTearsStructure = myHand.length > 16
        && (facts.some(f => f.k === 'softSplit' && f.kind === 'tonghua')
          || facts.some(f => f.k === 'up' && f.after - f.before >= 2));
      const lvSingleDuty = !dutyTearsStructure && p.t === 'single' && wildN2 === 1 && p.cards.length === 1
        && lastOrd0 >= 12 && ordOf(p.cards[0], lv) > lastOrd0;
      if (lvSingleDuty) {
        /* 本职用法不罚，只提醒别浪费。
         * duty:1 标记供 fix55-A 豁免——级牌单张的"亏手账"是拆癞子同花顺的
         * 虚账（结构账），不是真亏：级牌跟大牌"有打有收"是本职（img8）。 */
        why.push(`级牌单张跟这手正合适（刚够压）——不需要动用炸弹/同花顺`);
        facts.push({ k: 'wildSave', duty: 1 });
      } else if (p.t === 'single' || p.t === 'pair') {
        /* fix60-A（2026-12-02，用户 img5"逢人配作为单牌来用太可惜了，留着组牌"）：
         * 「单张」「对子」才是把配炸弹的本钱当普通牌打掉——这两类保留重罚。
         * 用户要的"99+逢人配带对3""逢人配出999"走的是下面 triple/trio2 的
         * 整组路线，不受本条影响。 */
        add('misc', -(500));
        keep = false;
        why.push('逢人配不能当普通单张/对子打掉——它是配炸弹、同花顺的本钱');
        facts.push({ k: 'wildSave' });
      } else if (['triple', 'trio2', 'shunzi', 'liandui', 'gangban'].includes(p.t) && gain >= 0) {
        /* fix60-A2（img1/img7）：逢人配凑三张/三带二/顺子/连对/钢板是正当组牌——
         * 用户明确要"99+逢人配带对3""可以用逢人配出999，拿到牌权可能性大"。
         * 这类是"整组走"：一次多走好几张、或能压住拿牌权，癞子的价值已经兑现，
         * 不再按"当普通牌打掉"罚死。只在手数吃亏（gain<0，走它反而拆结构）
         * 时才落回下面的轻罚。 */
        add('misc', -(12));
        why.push('这张逢人配用来凑整组（三张/三带二/顺子）——是正当组牌，把散牌并成一手');
        facts.push({ k: 'wildSave', combo: 1 });
      } else if (myHand.length > 4) {
        add('misc', -(30));
        why.push('这张逢人配用来补牌型可以，但要记住它本来是配炸弹/同花顺的');
        facts.push({ k: 'wildSave' });
      } else {
        add('misc', -(12));
        facts.push({ k: 'wildSave' });
      }
    }
    // 长套优先走
    if (['shunzi', 'liandui', 'gangban', 'tonghua'].includes(p.t)) add('misc', 6);
    /* fix61-C4（2026-12-02，img4"不存在两个同花顺，逢人配都是按大的算，算同花顺→Q"）：
     * 癞子凑的同花顺，顶牌越大越值钱——把癞子往小里用（→3 结尾）的候选要让位
     * 给顶大牌的（→Q 结尾）。这样"两条癞子同花顺"里只有按大算的那条浮上来。 */
    if (p.t === 'tonghua' && wildN2) {
      const thTop = Math.max(...p.cards.map(c => ordOf(c, lv)));
      add('misc', (thTop - 10) * 3);
      if (thTop < 13) {
        add('misc', -(40));
        why.push('这条癞子同花顺顶牌偏小——逢人配要按大的算（配成顶大牌的那条），小顶条的组法浪费癞子');
        facts.push({ k: 'wildTonghuaSmall' });
      }
    }
    /* fix61-C5（2026-12-02，img15"可以考虑出钢板，钢板这种组牌其他家也有的概率比较低"）：
     * 钢板（两张三连）是全场最罕见的型——外面钢板互压的概率极低，领出钢板
     * 几乎必拿牌权，优先整组走。 */
    if (p.t === 'gangban') {
      add('misc', 14);
      why.push('钢板是全场最罕见的型——别的家很难正好压住，整组走大概率直接拿牌权');
      facts.push({ k: 'gangbanRare' });
    }
    /* fix91（2026-12-13，用户"这里应该考虑出 556677；单牌J不小有机会走，
     * 但三连对大家都不见得有，不见得好走"）：三连对与钢板同理——外面要
     * 正好凑出更大的三连对才能压，罕见型领出大概率直接拿牌权；而"不小"
     * 的单张（J 以上）留着后面跟牌走更省。 */
    if (p.t === 'liandui') {
      add('misc', 10);
      why.push('三连对是少见的型——别的家很难正好有更大的三连对，整组走大概率拿牌权；不大的单张留着后面跟牌更省');
      facts.push({ k: 'lianduiRare' });
    }

    /* fix58-9b（2026-12-01，S6 实测"跟单A 推了同花顺→7（s=179）而级牌单张
     * 被罚 -596"）：跟单张时，桌上就是一手单牌——有普通单张能压住（手数
     * 不差）就轮不到炸/同花顺上：它们是压过一切炸弹的终结资产，烧在一张
     * 单牌上只换一次牌权。对手快走完（≤4张）的拦牌权场景不受此限。 */
    if (!isFree && last && last.t === 'single' && TIER(p) > 0 && liveOppMin() > 4) {
      const lastOrd1 = orderOfRank(last.trio ?? last.rank ?? 0, lv);
      /* fix58-9c（2026-12-01，S6 复测）：压得住的"便宜跟牌"包括级牌单张——
       * 级牌（癞子）单张跟单张是"有打有收"的正着（用户 img8："级牌2是可以
       * 有打有收的"），不按烧牌算。不设手数账门槛：问题本来就不是效率——
       * 只要存在普通单张/级牌单张能压住，烧同花顺/炸弹换一次牌权就是亏
       * （级牌单张的 after 账因拆结构虚高，拿它当门槛会漏掉同花顺）。 */
      const plainBeater = top.find(q => q !== p && q.t === 'single'
        && !q.cards.some(c => isJoker(c))
        && ordOf(q.cards[0], lv) > lastOrd1);
      if (plainBeater) {
        add('misc', -(300));
        why.push(`桌上就是一张单牌，单${rn(rankOf(plainBeater.cards[0]), lv)}就压得住——${comboText(p, lv)}是压过一切炸弹的终结资产，留到对手开炸/收官冲游时再用`);
        facts.push({ k: 'keepBigForEnd' });
      }
    }

    /* 进度分（2026-11-16，图15"应出三个4带对2而不是对9"）：手数收益一样时，
     * 一次多带走几张也是实打实的进度——剩牌越少，被卡的风险越小、离上游越近。
     * 单张 0 分、对子 +10、三张 +20、三带二/顺子/炸弹 +30~40。
     * 硬牌乱用另有 hardLeadEarly/keepBomb 罚分管着，这里只奖励"走得多"。 */
    if (isFree && !isBoom(p)) {
      /* 2026-11-17（用户："开局应打最小单牌2或对3，而不是三连对7-9"）：
       * 开局（手上还大半副牌）领出先用小单张/小对子探路清散张——成把的
       * 组合留给有牌权时整着走。多张组合的进度分封顶压到 24、另扣 18；
       * 中后期不变（那时候一次走 5~6 张就是实打实的进度）。 */
      add('misc', Math.min((p.cards.length - 1) * 14, early ? 24 : 60));
      /* 2026-11-18（fix27，用户"三个2带对4 当然要走牌多好"）：开局扣分只豁免
       * "小三带二"（三个2带对4 这类纯小牌三带二——开局清小料正该用它，user 实测）。
       * 连对/顺子等组合维持原口径（用户 2026-11-17："开局应打最小单2/对3，
       * 而不是三连对 7-9"）。含 J 以上/癞子/王的组合照旧要留。 */
      const hasValuable = p.cards.some(c => isJoker(c) || isWildCard(c, lv) || ordOf(c, lv) >= 11);
      const smallTrio2 = p.t === 'trio2' && !hasValuable;
      /* bigTrio2Clear（fix28）例外：三个2/级牌带小对是"这手几乎必走"的强开局，
       * 不适用"成把的好牌留着"的开局扣分——2/级牌根本留不住。 */
      if (early && p.cards.length >= 3 && !smallTrio2 && !facts.some(f => f.k === 'bigTrio2Clear')) {
        add('misc', -(18));
        why.push('开局先用小单张/小对子探路清散张——成把的组合留着等有牌权时整着走');
        facts.push({ k: 'earlyComboHold' });
      }
    }

    /* 2026-11-16（图7：提示三个9带对7，而不是三个9带对K）：带牌优先选
     * "不拆自己组"的对子——对子点数手上凑过三张（777）时，带走两张剩一张
     * 孤 7，三张就废了；手上有现成散对（KK）时整组带走，什么都没拆。
     * 一键组牌思路：三带二的带牌是"顺便清牌"，不是"拆东墙补西墙"。 */
    if (p.t === 'trio2' && TIER(p) === 0 && p.pair) {
      const pc = myHand.filter(c => !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === p.pair).length;
      /* fix47-B（2026-11-26，用户"三个A带对3是不是更合适-反正另一张3一定会
       * 放在同花顺"）：这个点数若有牌压在天然同花顺里（natRunUsage），
       * 剩下的散张凑不成三张——"拆三张"的罚分不成立；散张正好两张时
       * 带出去是白捡的清牌，反而加小分。 */
      /* fix78：natRunUsage 只认【天然】同花顺；♥级牌配出来的同花顺里那张
       * K/9 也是锁死的（图2 的 K♠、图1 的 9♠ 都在 9♠10♠J♠K♠+♥5 里）。
       * 旧版把"锁在同花顺里的那张"当成能凑三张的散牌，凭空判出
       * "带对K/对9会拆三张" −24 —— 与 fix64 的准炸幻账同类。 */
      const lockedCnt78 = (guard.groups || [])
        .filter(g => ['tonghua', 'saturn', 'bomb'].includes(g.kind))
        .reduce((n, g) => n + (g.cards || []).filter(c => !isJoker(c) && !isWildCard(c, lv)
          && rankOf(c) === p.pair).length, 0);
      const freeCnt = pc - Math.max(natRunUsage(myHand, lv).get(p.pair) || 0, lockedCnt78);
      if (pc >= 3 && freeCnt >= 3) {
        add('misc', -(24));
        why.push(`带对${rn(p.pair, lv)}会把手上三个${rn(p.pair, lv)}拆散——换成带现成的散对更好，三张还能凑炸/钢板`);
        facts.push({ k: 'pairFromTrio', rank: p.pair });
      } else if (pc >= 2 && freeCnt === 2) {
        add('misc', 6);
        why.push(`对${rn(p.pair, lv)}是白捡的——这个点数有一张压在同花顺里，剩下的两张正好凑对带出去清掉`);
        facts.push({ k: 'kickerFree', rank: p.pair });
      }
      /* fix36（2026-11-22，用户"三个A带对5比带对级牌2合适"）：带牌不该用级牌对——
       * 级牌要留着压牌/配炸，是抢牌权的本钱；手上有别的小对时带级牌对是倒贴。
       * （带牌的本意是"顺便清牌"，清掉的是最难走的小对，不是最值钱的级牌。） */
      if (p.pair === lv) {
        const altPair = [...rankNatCnt.entries()].some(([r2, n2]) => r2 !== lv && n2 >= 2);
        if (altPair) {
          add('misc', -(40));
          why.push(`带对${rn(p.pair, lv)}太奢侈——级牌要留着压牌/配炸，带现成的小对更省`);
          facts.push({ k: 'lvPairKicker', pair: p.pair });
        }
      }
    }

    // 残局修正：按"对手剩几张"套残局表（领出才硬封杀；压牌是抢牌权，只做轻提示）
    const eg = endgameAdjust(p, {
      oppLeft: liveOppMin(),
      partnerLeft: partner ? partner.left : 99,
      partnerStrongShape: partner ? partner.strongShape : null,
      isFree, myLeft: myHand.length,
      seen, myHand, level: lv,
    });
    if (eg.delta) {
      add('misc', eg.hard ? -260 : eg.delta);
      if (eg.why.length) why.push(eg.why[0]);
      if (eg.hard && eg.why.length) facts.push({ k: 'endgameRule', why: eg.why[0], n: liveOppMin() });
      /* fix119：残局表"逢五出双/逢六出三"的正向加分也要记账——原先只记
       * endgameRule 硬封杀，真正按口诀出对子/三张时 story 反而看不见这条技巧。 */
      if (isFree && eg.delta > 0 && (liveOppMin() === 5 || liveOppMin() === 6)
          && ((liveOppMin() === 5 && p.t === 'pair') || (liveOppMin() === 6 && p.t === 'triple'))) {
        facts.push({ k: 'endgamePrefer', n: liveOppMin(), t: p.t });
      }
    }

    /* ===== fix67（2026-12-06，8 条截图反馈：控制张当普通牌 / 拆成品换牌权 / 文案不实）===== */
    /* A 级牌塞顺子/连对/钢板（img1）：级牌比 A 还大，单张/对子就是一次稳牌权；
     *   塞进顺子只当普通 2 用，还把剩下的单牌变得更小更难走。有不含级牌的
     *   同型候选、手数不更差时直接否决。 */
    if (['shunzi', 'liandui', 'gangban'].includes(p.t) && myHand.length > 6 && !winsNow) {
      const lvIn = p.cards.filter(c => rankOf(c) === lv && !isWildCard(c, lv) && !isJoker(c));
      if (lvIn.length) {
        /* fix68（报告 §8.3 编码审计）：王的 rankOf 同样是 15，与级牌同槽——
         * 原来这里没排王，含王的同型候选被误当成"含级牌"跳过，导致该出的
         * 不含级牌替代没被认出来，级牌顺子被冤枉放行。 */
        const altNoLv = top.some(q => q !== p && q.t === p.t
          && !q.cards.some(c => !isJoker(c) && rankOf(c) === lv)
          && (afterCache.get(q) ?? 99) <= after);
        if (altNoLv) {
          add('misc', -(200)); keep = false;
          why.push(`别把级牌塞进顺子——级牌比 A 还大，单张/对子出去就是一次稳牌权；当普通牌用掉，剩下的散单更小更难走。同样手数有一手不含级牌的${p.t === 'shunzi' ? '顺子' : p.t === 'liandui' ? '连对' : '钢板'}，出那个`);
          facts.push({ k: 'levelInRun', t: p.t });
        }
      }
    }
    /* B 拆大对出单（img5）：留对 K 比剩单 K 有价值——对子能压对子、也能整组走；
     *   拆开手数还没减就是净亏。 */
    /* fix106（2026-12-22，图9/10/11 用户"大小王都出完了，5 是最大的级牌，
     * 应该拿 5 获得牌权，再打 6 再用 5 压，再出最后的对 8"）：王出完后级牌
     * 单张是全场最大的单张（只有炸能压），拆对/拆三带二把它拿出来跟小单＝
     * 必拿一次牌权，剩下的小单跟着走——这是"拿级牌收牌权"的正当路线，
     * 不能当成"拆结构"罚死（原来 keepBigPair -180 + keep=false 直接否决）。 */
    /* fix137（2027-01-01，用户"这里a很大，可以考虑出a啊，可能拿到牌权而且还有炸弹收"）：
     * 封顶单张不止级牌——王和级牌都出完后，A 也是外面压不住的封顶单张（nb=0）。
     * fix106 的"拿封顶单张收牌权"豁免只认 rankOf===lv，A 被 keepBigPair -180
     * 直接否掉（6 张 KKKK+AA 跟单8 → 全部 keep=false → 误劝"不要"）。统一口径
     * topSingleCtrl：非王单张、TIER 0、unseenBeaterCount===0、点数≥A（A 或级牌）。 */
    const topSingleCtrl = p.t === 'single' && !isJoker(p.cards[0]) && TIER(p) === 0
      && ordOf(p.cards[0], lv) >= 14
      && unseenBeaterCount(p, myHand, seen, lv) === 0;
    const lvTopSingle = topSingleCtrl && rankOf(p.cards[0]) === lv;
    const aceTopSingle = topSingleCtrl && !lvTopSingle;
    /* fix136（2026-12-31，用户图2"明明还有AK可以打，为什么打2不合理"）：
     * 王出完后级牌单张确实是全场最大单张（fix106），但"最大"不等于"该现在烧"：
     * 跟单张时手里还有更便宜的自然牌（K/A/Q…）能压住、出完手数不比出级牌差，
     * 且还在中前盘（手牌>12张、对家还在场上）——没必要把唯一封顶的级牌当普通
     * 跟牌用掉，级牌留着后面稳拿牌权，这手先用小的够压。
     * 残局（手牌≤12）/对家已走完（只剩我一个）仍走 fix106 的"+50 封顶拿权"。 */
    const cheaperSingle = topSingleCtrl && !isFree && last?.t === 'single'
      && myHand.length > 12 && (counts?.[partnerSeat] ?? 0) > 0
      ? plays.some(q => q !== p && q.t === 'single' && TIER(q) === 0
          && !q.cards.some(c => isJoker(c) || isWildCard(c, lv) || rankOf(c) === lv)
          && orderOfRank(q.rank ?? rankOf(q.cards[0]), lv) > orderOfRank(last.rank ?? 0, lv)
          && (afterCache.get(q) ?? 99) <= after)
      : false;
    if (topSingleCtrl && !isFree) {
      const rTop = rankOf(p.cards[0]);
      if (cheaperSingle) {
        add('misc', -(60));
        why.push(`虽然${rn(rTop, lv)}是全场最大单张，但手里还有更便宜的牌能压住这一手——${rn(rTop, lv)}留着后面稳拿牌权，这手先用小的够压`);
        facts.push({ k: 'lvWaste', rank: rTop });
      } else {
        add('misc', 50);
        if (lvTopSingle) {
          why.push(`王已经出完了，${rn(lv, lv)}是眼下最大的单张——拿它压这一手直接把牌权拿到手，小单张跟着走，比守着整组划算`);
          facts.push({ k: 'levelSingleTopControl', rank: lv });
        } else {
          why.push(`王和级牌都出完了，${rn(rTop, lv)}是眼下外面压不住的单张（0 张能压）——拿它压这一手直接拿到牌权，出完还剩 ${after} 手（手上的炸跟着收），比守着对子划算`);
          facts.push({ k: 'topSingleControl', rank: rTop });
        }
      }
    }
    /* fix54-C 豁免：拆对王出一张王上去没人接得住＝必拿牌权，不算"拆大对"。 */
    /* fix91（2026-12-13，用户"这里拆双K没必要，手数没减，拿不到牌权，
     * 还不如等对子"）：门槛从"手数没减（after≥before）"收紧到"只赚 1 手"——
     * 一对 K/A 本身就是一手稳牌权（压对子、整组走都行），拆成单张换回来的
     * 一手多半被反压（nb≥1）就不成立。赚 2 手以上才值得拆大对。 */
    if (p.t === 'single' && st.kind === 'pair' && !winsNow && !lvTopSingle && !aceTopSingle
        && (st.group || []).length >= 2 && !(st.group || []).some(isJoker)
        && orderOfRank(rankOf(st.group[0]), lv) >= 13
        && after + 1 >= before && liveOppMin() > 5) {
      add('misc', -(180)); keep = false;
      why.push(`这张单${rn(rankOf(st.group[0]), lv)}是从现成对子里拆出来的——出完手数只从 ${before} 压到 ${after}，对子拆开只剩一张单牌；对${rn(rankOf(st.group[0]), lv)}留着能压对子、也能整组走，比单张值钱，这手先不拆`);
      facts.push({ k: 'keepBigPair', rank: rankOf(st.group[0]) });
    }
    /* C 手数不降反升还拆结构（img7）：有手数不涨的合法方案时，不为"先拿牌权"
     *   拆顺子凑三带二——多走一手就是多一道坎。 */
    /* fix59-2e 豁免：级牌单张刚够压大牌（wildSave duty:1）的"亏手"是拆癞子
     * 结构的虚账，级牌有打有收是本职，不许被本条拦掉（probe-v59 S3）。 */
    if (gainRaw < 0 && !winsNow && liveOppMin() > 5 && (st.penalty || brk)
        && paybackEff === null
        && !facts.some(f => f.k === 'wildSave' && f.duty)
        && !facts.some(f => f.k === 'jokerPairBreakSafe')) {
      const better = top.some(q => q !== p && (afterCache.get(q) ?? 99) <= before);
      if (better) {
        add('misc', -(180)); keep = false;
        why.push(`这手拆完手数从 ${before} 涨到 ${after}——为凑一手三带二去拆现成顺子，多走一道坎；有手数不涨的出法，先出那个，顺子留着整组走`);
        facts.push({ k: 'noHandsUp', before, after });
      }
    }
    /* D 拆级牌炸（img6）：三张级牌 + 逢人配就是能压死全场的炸，抽它对/单去跟牌
     *   是烧终结资产；要拿牌权直接用准炸（AAA + 配）一次压住。 */
    /* 王的 rankOf 也是 15（JOKER_ID 的牌 id 落在 rank15 槽位），必须排除，
     * 否则"手握双王跟单A"会被误判成拆级牌炸（probe-v23 ⑦）。 */
    if ((p.t === 'pair' || p.t === 'single') && myHand.length > 12 && !winsNow
        && liveOppMin() > 5 && p.cards.some(c => rankOf(c) === lv && !isJoker(c))) {
      const lvNat = myHand.filter(c => rankOf(c) === lv && !isJoker(c)).length;
      if (lvNat >= 4) {
        add('keepLevelBomb', -200); keep = false;
        why.push(`别拆级牌炸去跟一手${p.t === 'pair' ? '对子' : '单张'}——四张级牌本身就是能压死全场的炸，抽出来只剩散牌；真要拿牌权，直接出三张 A 加逢人配的准炸，一次压住`);
        facts.push({ k: 'keepLevelBomb' });
      }
    }
    /* E 手里握着多张绝对最大单牌时（img4：2 和 A 都是最大单牌），小对拆成
     *   两张单牌走——被压都能用大单收回，单张路线把两次牌权都兑现。 */
    if (isFree && p.t === 'single' && myHand.length <= 6
        && st.kind === 'pair' && (st.group || []).length >= 2
        && orderOfRank(rankOf(st.group[0]), lv) <= 8) {
      let topN = 0;
      try {
        for (const c of myHand) {
          if (p.cards.includes(c) || isJoker(c)) continue;
          if (unseenBeaterCount({ t: 'single', rank: rankOf(c), cards: [c] }, myHand, seen, lv) === 0) topN++;
        }
      } catch { topN = 0; }
      if (topN >= 2) {
        add('misc', 70);
        why.push(`把小对拆成单张打——外面最大的单牌你手里握着 ${topN} 张，单张出去被压也能收回来，两次牌权都能兑现；对子整着走反而把两次压成一次`);
        facts.push({ k: 'splitSmallPair', n: topN });
      }
    }
    /* F 控制张单 A（img3）：这是眼下最大的单牌，理由要讲"外面压不住"，
     *   而不是"清散张/拆结构"。 */
    if (p.t === 'single' && p.cards.length === 1 && !isJoker(p.cards[0])
        && ordOf(p.cards[0], lv) >= 14
        && unseenBeaterCount(p, myHand, seen, lv) === 0
        && !facts.some(f => f.k === 'topSingleControl')) {
      facts.push({ k: 'topSingleControl', rank: rankOf(p.cards[0]) });
    }
    const accounted = parts.reduce((t, x) => t + x.d, 0);
    return { p, s, why, facts, gain, brk, rest, keep, after, bigN, split,
      handsDelta, payback, restIsHard,
      parts, restScore: +(s - accounted).toFixed(3) };
  });
  scored.sort((a, b) => b.s - a.s);
  /* ══ fix119（2026-12-26，用户"技巧页的所有技巧感觉并没有都被实现或者出现在提示中"）══
   * 9 局 284 个决策点全量抽样：37 条技巧里 20 条 rule 在提示 story 中 0 出现。
   * 逐条审计后根因有三类：① 只有解释文案没有事实（如对子先行、顶上家、卡下家、
   * 最小够压对子、红配做大炸、AK 防守拆对、弱牌拆炸）；② 事实条件写死/写错
   * 永远进不来（枪打第一顺用 'straight' 判 'shunzi'、残局口诀只覆盖 ≤3 张）；
   * ③ 事实有但被前两条手数账挤掉引用名额（readVoid/probe/paybackBigPair）。
   * 这里在候选打分之后补"事实账"（不改分数，不改变任何既有出牌决策），
   * explain.js 负责翻译成一句理由并挂 📖 引用；test/probe-v119.mjs 逐条固化。 */
  {
    const oppNear = liveOppNear();
    const oppN = liveOppMin();
    const lastPairOrd = (!isFree && last && last.t === 'pair' && lastPlayer !== partnerSeat)
      ? ordOf(last.rank ?? last.cards?.[0] ?? 0, lv) : null;
    let nextSeatAlive = null;
    for (let k = 1; k <= 3; k++) { const s2 = (mySeat + k) % 4; if ((counts[s2] ?? 0) > 0) { nextSeatAlive = s2; break; } }
    /* 跟小对时所有"够压的对子候选"按比较序排——用来判哪只是最小够压 */
    const pairCands = lastPairOrd != null && lastPairOrd <= 10
      ? scored.filter(x => x.keep && x.p.t === 'pair'
          && orderOfRank(x.p.rank ?? rankOf(x.p.cards[0]), lv) > lastPairOrd
          && !x.p.cards.some(c => isJoker(c) || isWildCard(c, lv)))
        .sort((a, b) => orderOfRank(a.p.rank ?? rankOf(a.p.cards[0]), lv)
          - orderOfRank(b.p.rank ?? rankOf(b.p.cards[0]), lv))
      : [];
    const minPairCand = pairCands[0] || null;
    for (const x of scored) {
      const p = x.p, fx = x.facts || (x.facts = []);
      const has = (k2) => fx.some(f => f.k === k2);
      const put = (o) => { if (!has(o.k)) fx.push(o); };
      const t = p.t;
      /* ① 情况不明，对子先行：开局领小对子（≤9、不拆结构）探路 */
      if (isFree && early && t === 'pair' && !x.brk
          && !p.cards.some(c => isJoker(c) || isWildCard(c, lv))
          && orderOfRank(p.rank ?? rankOf(p.cards[0]), lv) <= 9) {
        put({ k: 'pairProbe', rank: p.rank ?? rankOf(p.cards[0]) });
      }
      /* ② 有鬼打一张，无鬼打一夯 */
      if (isFree && early && t === 'single' && !p.cards.some(c => isJoker(c))
          && myHand.some(c => isJoker(c))) {
        put({ k: 'jokerSingleLead', rank: rankOf(p.cards[0]) });
      }
      if (isFree && early && t === 'trio2' && !myHand.some(c => isJoker(c))) {
        put({ k: 'noJokerTrio2Lead', trio: p.trio, pair: p.pair });
      }
      /* ③ 枪打第一顺：对手领顺子，手里有炸就该拦 */
      if (!isFree && last && last.t === 'shunzi' && lastPlayer !== partnerSeat
          && (t === 'bomb' || t === 'tonghua' || t === 'saturn')) {
        put({ k: 'gunFirst' });
      }
      /* ④ 顶上家：上家（轮到我之前那个活人位）领的牌，这手压上去 */
      if (!isFree && last && lastPlayer !== partnerSeat && lastPlayer !== mySeat
          && (lastPlayer + 1) % 4 === mySeat) {
        put({ k: 'topBlock', seat: lastPlayer });
      }
      /* ⑤ 卡下家：领出且下家不是对家，下家接不住这一型/读牌空门 */
      if (isFree && nextSeatAlive != null && nextSeatAlive !== partnerSeat
          && TIER(p) === 0
          && (cannotBeat(nextSeatAlive, p) || unseenBeaterCount(p, myHand, seen, lv) === 0)) {
        put({ k: 'guard', who: seatCn(nextSeatAlive) });
      }
      /* ⑥ 谁打谁收，有打必有收：这手出完还留着能收牌权的牌 */
      if (has('recapture') || has('recapturePair')) put({ k: 'playRecapture' });
      /* ⑦ 红配做大炸：炸弹/同花顺里有逢人配补牌 */
      if ((t === 'bomb' || t === 'tonghua') && p.cards.some(c => isWildCard(c, lv))) {
        put({ k: 'wildBomb', t });
      }
      /* ⑧ 跟小对用最小够压：桌上是小对（≤10），这手正是最小够压，且还有更大对备选 */
      if (minPairCand === x && pairCands.length >= 2 && lastPairOrd != null && lastPairOrd <= 10) {
        const big = pairCands[pairCands.length - 1];
        put({ k: 'minPairBeat', rank: last.rank, pick: p.rank ?? rankOf(p.cards[0]),
          alt: big?.p?.rank ?? rankOf(big.p.cards[0]) });
      }
      /* ⑨ 防守阶段拆对A/对K：手上有天然对A/K，这手只抽了其中一张出去
       * fix148：对家 ≤2 张想走时不生成——此时正着是领最小单张喂他接牌权冲游，
       * "别出对子、出单张断对手路线"的叙事与送行方向相反，会拼出矛盾文案。
       * fix134（用户图1"又说选a又说不选"）：手上是三张A（准炸坯子）时这条
       * "单张比对A好用"的贴士与"拆三张组不回去"的反对理由同框打架——
       * 只对"恰好两张"的对子生成，三张及以上归拆炸/准炸叙事管。 */
      if (roles && roles.mine !== 'lead' && p.cards.length && !isJoker(p.cards[0])
          && (counts[partnerSeat] ?? 27) > 2) {
        for (const r2 of [14, 13]) {
          const n2 = rankNatCnt.get(r2) || 0;
          const used2 = p.cards.filter(c => !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === r2).length;
          /* 恰好对子 → 贴士成立；三张及以上 → 只在两种情况下成立：
           * ① 抽出的单张压得住（外面没有能压它的，或这手出完就走完）；
           * ② 手里没有癞子——三张组不成炸，拆一张不产生"准炸没了"的反对
           * 叙事，贴士与"剩下的对A自己是一手"口径一致。三张+癞子且单张
           * 被压的组合由 quasiTearBeatable 硬拦，不再生成这条唱反调的贴士。 */
          const tearSafe = unseenBeaterCount(p, myHand, seen, lv) === 0
            || p.cards.length === myHand.length;   // 等价 winsNow（此作用域无 rest）
          const noWildInHand = !myHand.some(c => isWildCard(c, lv));
          if ((n2 === 2 || (n2 >= 3 && (tearSafe || noWildInHand))) && used2 === 1) { put({ k: 'akSplitDefense', rank: r2 }); break; }
        }
      }
      /* ⑩ 弱牌防守型拆炸弹兜底 / 别拆同花顺去配小炸弹 */
      if (x.split && x.split.kind === 'bomb' && roles && roles.mine === 'support'
          && (x.handsDelta ?? 0) <= 1) {
        put({ k: 'weakBombSplit' });
      }
      if (x.brk && /同花顺/.test(x.brk) && t === 'bomb') {
        put({ k: 'tonghuaSmallBomb' });
      }
      /* ⑪ 残局口诀：对手剩 4~10 张时把这手的应对计划记成事实 */
      if (oppNear && oppNear.seat !== partnerSeat && oppN >= 4 && oppN <= 10) {
        if (oppN === 4 && TIER(p) === 0) put({ k: 'endFour', n: oppN });
        else if (oppN === 5) {
          put({ k: 'endFive', n: oppN });
          if (t === 'pair') put({ k: 'endFivePair', n: oppN });
        } else if (oppN === 6) {
          put({ k: 'endSix', n: oppN });
          if (t === 'triple' || t === 'trio2') put({ k: 'endSixTriple', n: oppN });
        } else if (oppN === 7 || oppN === 8) put({ k: 'endSevenEight', n: oppN });
        else if ((oppN === 9 && t === 'single') || (oppN === 10 && t === 'pair')) {
          put({ k: 'endNineTen', n: oppN });
        }
      }
    }
  }
  /* fix108：N 步前瞻——不只算"当下手数少了几手"，按最佳组牌把出完这手之后的
   * 牌往后推演 3 步，看后续是否顺、是否被迫提前开硬牌/丢牌权、最佳组牌是否被
   * 破坏。两个纪律：
   *   ① 对所有 keep 候选一视同仁——只算前 N 名会让第 N+1 名因"没被扣分"翻盘；
   *   ② 相对归一化（最优候选归零）——前瞻只按长期质量差做相对比较，不整体下移
   *      绝对分数基准，否则文案层的分差阈值与备选槽位会漂移（probe-v70/v78）。
   * 每笔加减同步入账（决策证书），不往 why 注入句子（620 字文案管道）。 */
  const laPool = scored.filter(y => y.keep);
  const laVals = new Map();
  for (const x of laPool) {
    try {
      laVals.set(x, lookahead(myHand, x.p, lv, {
        depth: 3, beam: 4, budget: 4, oppMin: liveOppMin(), seen,
      }));
    } catch { laVals.set(x, null); }
  }
  const laBest = Math.max(0, ...[...laVals.values()].map(l => l?.score ?? 0));
  for (const x of laPool) {
    const la = laVals.get(x);
    if (!la) continue;
    const d = (la.score ?? 0) - laBest;
    if (!d) continue;
    x.s += d;
    (x.parts || (x.parts = [])).push({ k: 'lookahead', d });
    x.restScore = +(x.s - x.parts.reduce((t, y) => t + y.d, 0)).toFixed(3);
    x.facts.push({ k: 'lookahead', score: d, steps: la.steps,
      tornHard: la.tornHard, planGap: la.planGap });
  }
  scored.sort((a, b) => b.s - a.s);
  /* fix140：牌权赛跑推演——出完这手后我离走完还差几次牌权（gapAfter）、
   * 外面还有几张能压（beaters）、谁先走完（ahead）。
   * 纪律与 lookahead 一致：全部 keep 候选一视同仁、相对归一化只做小幅加减
   * （不整体下移绝对分基准），每笔入账保证决策证书恒等。
   * 只在中残局（≤14 张）启用：>14 张时 handsOf 走 estimateHands 估算、
   * 分组误差大（probe-v54/v78 实测会被误伤），残局才是精确推演的战场。 */
  if (myHand.length <= 14) {
    let fcBefore = null;
    try { fcBefore = raceState(myHand, lv, { seen, oppMin: liveOppMin() }); } catch { fcBefore = null; }
    const fcVals = new Map();
    for (const x of laPool) {
      try {
        fcVals.set(x, forecastPlay(myHand, x.p, lv, {
          seen, oppMin: liveOppMin(), before: fcBefore,
        }));
      } catch { fcVals.set(x, null); }
    }
    const gaps = [...fcVals.values()].filter(Boolean).map(f => f.gapAfter);
    const minGap = gaps.length ? Math.min(...gaps) : 0;
    for (const x of laPool) {
      const f = fcVals.get(x);
      if (!f) continue;
      const d = -Math.max(0, f.gapAfter - minGap) * 3;   // 只罚落后于最优缺口的候选（gap 越大越落后）
      if (d) {
        x.s += d;
        (x.parts || (x.parts = [])).push({ k: 'forecast', d });
        x.restScore = +(x.s - x.parts.reduce((t, y) => t + y.d, 0)).toFixed(3);
      }
      /* 每个候选都带一条推演事实：不论走 best / 喂对家窗口 / relax 哪条分支，
       * 玩家看到的都不只是「少一手」，而是「出完这手还差几次牌权、外面几张能压」。 */
      if (!(x.facts || []).some(q => q.k === 'forecast')) {
        x.facts.push({ k: 'forecast', gap: f.gapAfter, delta: f.delta, beaters: f.beaters, bombsOut: f.bombsOut, ahead: f.ahead });
      }
    }
    scored.sort((a, b) => b.s - a.s);
  }
  /* ===== fix73（2026-12-08）结构不变量：把"拆/烧硬资产"从软罚分升级成硬否决 =====
   * 用户三张截图 + 一句"不断测 bug 修规则无穷无尽，没法收敛"：
   *   img1 拆 5 张炸出单 A、还在拆同花顺；img2 抽癞子出单张、同花顺散了手数大增；
   *   img3 残局空放同花顺、剩两张小牌没法跑；img4 刚开局就烧 6 张炸（手里最大的）。
   * 共同根因：这类成本是"资产级"的，但一直按分值参与竞争——每出现一个新局面，
   * 只要别的加分项凑够分就能把它顶上来，所以规则越补越多、永远补不完。
   * 收敛做法：三条**不变量**（命中即 keep=false，任何加分都翻不了案）：
   *   G1 开局/中盘不烧"手上最大那门炸"（小炸开路、大炸留收官）；
   *   G2 不为一手单张/对子/三张去拆真炸（≥4 张天然）或同花顺；
   *   G3 残局（≤8 张）不空放炸/同花顺——炸只买一次牌权，剩 ≥2 手就买不回。 */
  {
    const oppN73 = liveOppMin();
    /* "大炸"的口径（口诀"小炸及时用，大炸留收官"）：同花顺/天王/≥5 张炸，
     * 以及 4 张但点数 ≥Q 的炸。小炸（4 张、点数 <Q）才是开路用的。 */
    const isBigBomb = (x) => {
      const t = x.p.t;
      if (t === 'tonghua' || t === 'saturn') return true;
      if (t !== 'bomb') return false;
      const len = (x.p.cards || []).length;
      if (len >= 5) return true;
      return orderOfRank(x.p.rank ?? 0, lv) >= 12;
    };
    /* 后处理阶段的加减同样入账——否则证书对不上总分（残差会变成假数）。 */
    const bump = (x, k, d) => {
      x.s += d;
      (x.parts || (x.parts = [])).push({ k, d });
      x.restScore = +(x.s - x.parts.reduce((t, y) => t + y.d, 0)).toFixed(3);
    };
    for (const x of scored) {
      const hasF = (k) => (x.facts || []).some(f => f.k === k);
      /* G1：开局/中盘烧大炸（img4：26 张、还剩 8 手，直接甩 6 张炸）。
       * 豁免：反制对手的炸/同花顺、打完就剩一手、对手已到危险线（≤6 张）。 */
      if (isBigBomb(x) && oppN73 > 6 && x.after >= 3
          && !hasF('bombCounter') && x.p.cards.length < myHand.length
          && !allHardRest(myHand, lv)) {
        bump(x, 'bigBombEarly', -220); x.keep = false;
        x.facts.push({ k: 'bigBombEarly', hands: x.after, oppN: oppN73,
          what: x.p.t === 'tonghua' ? '同花顺' : `${x.p.cards.length} 张炸` });
        x.why.push(`这是你手上的大炸——现在开只换一次牌权，打完还剩 ${x.after} 手，对手最少的还有 ${oppN73} 张：小炸开路、大炸留收官`);
      }
      /* G2：为一手单张/对子/三张去拆真炸或同花顺（img1/img2）。
       * 只认"天然成品"（4 张及以上同点）与同花顺/天王；三张+配的准炸仍是
       * 软罚分——它拆了还有别的路，不属于"一次性资产"。 */
      /* 只到单张/对子——三张（含"三张+配"整组走）是用户明确认可的正着
       * （fix60 img7"逢人配出999"），不在不变量范围。 */
      if ((x.p.t === 'single' || x.p.t === 'pair')
          && x.split && x.after >= 2 && oppN73 > 6 && !hasF('bombCounter')) {
        const k2 = x.split.kind;
        const tot = x.split.total ?? 4;
        const nat = x.split.cntNat ?? tot;
        if (k2 === 'tonghua' || k2 === 'saturn' || (k2 === 'bomb' && nat >= 4)) {
          bump(x, 'assetTear', -205); x.keep = false;
          const what = k2 === 'tonghua' ? '同花顺'
            : k2 === 'saturn' ? '四大天王' : `${tot} 张${rn(nat >= 4 ? (x.split.r ?? 0) : 0, lv)}炸`;
          const tCn = x.p.t === 'single' ? '单张' : x.p.t === 'pair' ? '对子' : '三张';
          x.facts.push({ k: 'assetTear', what, t: x.p.t, after: x.after, rest: x.rest.length });
          x.why.push(`为一个${tCn}去拆${k2 === 'bomb' ? `${tot} 张炸` : what}——它本身就是一次必拿的牌权，拆开只剩散牌，这一手不值`);
        }
      }
      /* G3：残局空放硬组（img3）。炸/同花顺只买一次牌权——打完还剩 ≥2 手，
       * 剩下的牌各自都要牌权才走得完，等于把唯一资产白扔。
       * 例外：剩下的牌里有王/级牌/癞子这类"自己能拿回牌权"的封顶牌——
       * 那 2 手能自己接上，不算空炸（test-v10：同花顺 + ♠A + 大王）。 */
      if ((x.p.t === 'bomb' || x.p.t === 'tonghua') && myHand.length <= 8
          && x.after >= 2 && oppN73 > 3 && !hasF('bombCounter')
          && !(x.rest || []).some(c => isJoker(c) || isWildCard(c, lv) || rankOf(c) === lv)) {
        bump(x, 'emptyBombEnd', -190); x.keep = false;
        x.facts.push({ k: 'emptyBombEnd', after: x.after, rest: x.rest.length,
          what: x.p.t === 'tonghua' ? '同花顺' : '炸' });
        x.why.push(`残局先空放${x.p.t === 'tonghua' ? '同花顺' : '炸'}不划算——剩下的 ${x.rest.length} 张还要 ${x.after} 手才走得完，而这一炸只买回一次牌权；先走小的，硬组留着压回来/收官`);
      }
      /* G6（fix76，img2"多花 5 手还推荐啊，拆了同花顺和顺子太不值得了…和手数
       * 思维严重冲突啊"）：手数**真实**增量 ≥3 手——一律不许出。
       * 旧版把亏手方向也封顶成 1 档（-12 分），"多花 5 手"和"多花 1 手"同分，
       * 炸的"炸完接着走"加分一顶就翻案，提示还能写出"多花 5 手…这手仍推荐它"。
       * 现在按真实账否决（test-invariants 的 I5 是这条的随机对局守卫）。
       * 豁免：打完上岸（cards 用满）、对手只剩 1~2 张（必须顶）、反制对手
       * 开的炸/同花顺、三带二整组走且剩硬对能收回牌权（img1 认可的正着）。
       * 「对手只剩 4 张」这类模糊危险线不豁免——它至少要两三次牌权才走得完，
       * 拿 4~5 手结构去换一次牌权仍然是亏（img2 就是 4 张对手 + 多花 5 手）。 */
      const hardTorn = x.split && (x.split.kind === 'tonghua' || x.split.kind === 'saturn'
        || (x.split.kind === 'bomb' && (x.split.cntNat ?? x.split.total ?? 4) >= 4));
      if (x.handsDelta >= 3 && !hasF('bombCounter')
          && !(x.payback !== null && x.p.t === 'trio2')
          && x.p.cards.length < myHand.length && oppN73 > 2) {
        bump(x, 'handsBlowup', -240); x.keep = false;
        const what = hardTorn
          ? (x.split.kind === 'tonghua' ? '同花顺'
            : x.split.kind === 'saturn' ? '四大天王' : `${x.split.total ?? 4} 张炸`)
          : (x.brk || '');
        x.facts.push({ k: 'handsBlowup', before, after: x.after, delta: x.handsDelta, what });
        x.why.push(`这一手手数从 ${before} 涨到 ${x.after}（多花 ${x.handsDelta} 手）${what ? `、还要拆${what}` : ''}——换来的只是一次牌权，手数是实亏，不划算`);
      }
      /* G5：唯一能压的合法一手，且手数不亏——空过等于白送牌权。
       * fix73 修好 minHands（♣3 的 id 为 0 导致整手退回粗估）之后，
       * "跟了也不省手数"的牌会掉成负分，连唯一合法跟牌都会被劝"不要"
       * （probe-v58 S4 三个7）。这种局面出它是对的：牌权是白得的，
       * 剩下的对K自己也能走。 */
      if (!isFree && top.length === 1 && !x.split && !x.bombRisk
          && x.after <= before && x.p.cards.length < myHand.length) {
        bump(x, 'onlyFollow', 45);
        x.facts.push({ k: 'onlyFollow', after: x.after });
        x.why.push(`这是唯一压得住的一手，而且出完手数不涨（${before}→${x.after}）——不出就是白送牌权`);
      }
      /* G4（img3"流两张小单牌后面怎么跑啊"）：硬组出完只剩 1 手时，把"最后一手
       * 不用牌权"这件事讲清楚——玩家怕的是剩两张小牌没得跑，其实牌权在手上、
       * 下一手直接走完。 */
      if ((x.p.t === 'bomb' || x.p.t === 'tonghua') && x.after === 1
          && x.rest.length >= 1 && x.rest.length <= 5 && !hasF('closeOut')) {
        const rs = x.rest;
        const allSame = rs.every(c => !isJoker(c) && rankOf(c) === rankOf(rs[0]));
        const name = rs.length === 1 ? `单${rn(rankOf(rs[0]), lv)}`
          : allSame ? `对${rn(rankOf(rs[0]), lv)}` : `这 ${rs.length} 张`;
        x.facts.push({ k: 'closeOut', left: rs.length, name });
      }
      /* G7（fix78，用户图2"就该出555kk最大的三带二啊，别家炸了再用同花顺收"）：
       * 桌上只是普通牌、有普通同型跟法压得住而且手数不差时，同花顺不参与
       * "抢这一次牌权"的竞争——它是压过一切普通炸的终结资产，该留到对手
       * 开炸反压或收官冲游时再用。反制（桌上是炸）、对手≤6 张、打完就剩
       * 一手这几种真需要它的时机照样放行。 */
      if (!isFree && x.p.t === 'tonghua' && last && TIER(last) === 0
          && oppN73 > 6 && x.after >= 2 && !hasF('bombCounter')
          && scored.some(y => y !== x && y.keep && !isBigBomb(y)
            && y.p.cards.length < myHand.length && y.after <= x.after)) {
        bump(x, 'tonghuaKeepForCounter', -220); x.keep = false;
        x.facts.push({ k: 'tonghuaKeepForCounter', after: x.after, oppN: oppN73 });
        x.why.push(`桌上只是普通一手，普通牌压得住、打完手数也不差（${x.after} 手）——同花顺留着，等对手开炸反压或收官冲游时再用，那时一出手就是头游节奏`);
      }
      /* G8（fix78，图3"就该走三带二，然后剩同花顺随时头游"）：都是打完只剩
       * 一手时，先走"可能被压的"，把压不住的硬牌留最后——这样就算这一手
       * 被反压，也能靠硬牌抢回牌权收官；反过来先烧硬牌，剩的普通一手被
       * 卡住就没有下一轮了。只收普通候选里确有硬牌殿后的情形。 */
      if (isBigBomb(x) && x.after === 1 && !x.restIsHard && oppN73 > 6
          && scored.some(y => y !== x && y.keep && !isBigBomb(y)
            && y.after === 1 && y.restIsHard && y.p.cards.length < myHand.length)) {
        bump(x, 'hardFinisherFirst', -220); x.keep = false;
        x.facts.push({ k: 'hardFinisherFirst', after: x.after,
          what: x.p.t === 'tonghua' ? '同花顺' : '炸' });
        x.why.push('出完都只剩一手——先走能被压的那手，把压不住的硬牌留最后收官；反过来先烧硬牌，剩下那手被压住就没有下一轮了');
      }
      /* G9（fix113，2026-12-24，用户图7"明明底下组牌是和红桃7，推荐的又给
       * 方块7——没必要吧，就按底下的组牌走就好了"）：自由领出时，存在"整组
       * 走底部现成顺子/连对/钢板/对子/三张"的候选，而另一个【同点数组合】
       * 只把组里的实体牌（或逢人配顶替）换来换去、手数又没更省，这个换牌
       * 候选一律剪枝，并把底部整组那手抬上来。
       * 只认 natSig 相同：点数骨架不同（如三个3带对Q vs 底部三个9带对Q）
       * 是两条不同的出牌路线，不能一刀切剪掉（probe-v80 S1）。 */
    }
      if (isFree) {
        const g9Whole = scored.filter(y => y.keep && ['shunzi', 'liandui', 'gangban', 'pair', 'triple', 'trio2'].includes(y.p.t)
          && (guard.groups || []).some(g => g.kind === y.p.t && g.cards.length === y.p.cards.length
            && g.cards.every(c => y.p.cards.includes(c))));
        for (const w of g9Whole) {
          const grp = (guard.groups || []).find(g => g.kind === w.p.t && g.cards.length === w.p.cards.length
            && g.cards.every(c => w.p.cards.includes(c)));
          const grpSig = natSig(grp.cards);
          for (const x of scored) {
            if (x === w || !x.keep || x.p.t !== w.p.t || x.after < w.after) continue;
            if (natSig(x.p.cards) !== grpSig) continue;
            const overlap = x.p.cards.filter(c => grp.cards.includes(c)).length;
            if (overlap > 0 && overlap < grp.cards.length) {
              bump(x, 'groupNotAligned', -160); x.keep = false;
              x.facts.push({ k: 'groupNotAligned', kind: grp.kind });
              x.why.push(`底部组牌里这手${grp.label || grp.kind}是现成整组，另出同型一手只抽走它 ${overlap} 张、手数还一样（${x.after} 手）——按底部组牌整走，别把实体牌换来换去`);
              if (!(w.facts || []).some(f => f.k === 'groupAligned')) {
                bump(w, 'misc', 12);
                w.facts.push({ k: 'groupAligned' });
              }
            }
          }
        }
      }
      /* fix116（2026-12-26，用户图1/图3"保险的打法还是先打2留下两个炸弹，
       * 用同花顺收"）：自由领出时，最优先候选若把炸弹级资产（同花顺/炸/
       * 天王）当开场炮，而手里存在必赢的级牌单张（unseenBeaterCount===0：
       * 外面没王、也没有更大的级牌，领出去必拿牌权）且领它手数不吃亏
       * （after 不比炸弹级资产那一手多），就先走级牌单——炸弹级资产留作
       * 收尾（同花顺收），📖《大斧部督官》：终极资产不乱狙、不当开场炮。
       * 炸完即走（after=0）或领炸能省手数（after 更少）的情形不拦，
       * G1/G5/头游冲线另有其账。 */
      if (isFree) {
        /* 必赢级牌候选：单张或对子（全由级牌组成、不含王），外面无王也无更大的
         * 级牌时领出去必拿牌权；同手数优先更省的那手，再优先单张（花得少）。 */
        const lvOpenCands = scored.filter(y => y.keep && TIER(y.p) === 0
          && (y.p.t === 'single' || y.p.t === 'pair')
          && y.p.cards.every(c => !isJoker(c) && rankOf(c) === lv)
          && unseenBeaterCount(y.p, myHand, seen, lv) === 0)
          .sort((a, b) => a.after - b.after || a.p.cards.length - b.p.cards.length);
        const lvOpen = lvOpenCands[0];
        if (lvOpen) {
          let bumped = false;
          for (const x of scored) {
            if (!x.keep || x === lvOpen || TIER(x.p) <= 0) continue;
            if (x.after === 0 || x.after < lvOpen.after) continue;
            bump(x, 'assetNotOpener', -170); x.keep = false;
            x.facts.push({ k: 'assetNotOpener', after: x.after });
            x.why.push(`手里有必赢的级牌${lvOpen.p.t === 'single' ? `单${rn(lv, lv)}` : `对${rn(lv, lv)}`}（外面没王也没更大的级牌，领它白拿一次牌权），先用它开场，${x.p.t === 'tonghua' ? '同花顺' : '炸弹'}留作后手收账——别把压过一切碎牌的终极资产当开场炮乱狙`);
            if (!bumped) {
              bumped = true;
              bump(lvOpen, 'misc', 14);
              lvOpen.facts.push({ k: 'lvSingleOpensCollect' });
              lvOpen.why.push(`先打必赢的级牌${lvOpen.p.t === 'single' ? `单${rn(lv, lv)}` : `对${rn(lv, lv)}`}拿牌权，炸弹级资产（同花顺/炸）留在后面收账，手数不吃亏（${lvOpen.after} 手）`);
            }
          }
        }
      }
      /* fix117（2026-12-26，用户图3"为什么不出J，左手ai当时出的7，是为了确保拿到牌权吗"）：
       * 对手领小单（≤J），对家只剩 ≤5 张且还在场，我若拿全场最大单牌（王出完后的
       * 级牌单/王单）压住，下家对手与对家都接不住——等于亲手把对家这一轮的窗口
       * 封死，与同屏"第一优先级是把牌权喂给他"自相矛盾。左手出 7 是甩小牌/给对家
       * 递窗口，不是抢牌权；有最小够压、不拆结构的普通单张时，出它把级牌留后面收。 */
      if (!isFree && last && last.t === 'single' && lastPlayer !== partnerSeat
          && liveOppMin() > 2 && myHand.length > 2) {
        const pLeft = counts[partnerSeat] ?? (partner?.left ?? 27);
        const lastOrd = orderOfRank(last.rank ?? rankOf(last.cards?.[0] ?? 0), lv);
        if (pLeft > 0 && pLeft <= 5 && lastOrd <= 11) {
          const cheap = scored.filter(y => y.keep && y.p.t === 'single'
            && !isJoker(y.p.cards[0]) && !isWildCard(y.p.cards[0], lv)
            && rankOf(y.p.cards[0]) !== lv
            && orderOfRank(rankOf(y.p.cards[0]), lv) > lastOrd
            && orderOfRank(rankOf(y.p.cards[0]), lv) < 16
            && !(y.split && !y.split.soft))
            .sort((a, b) => orderOfRank(rankOf(a.p.cards[0]), lv)
              - orderOfRank(rankOf(b.p.cards[0]), lv))[0];
          if (cheap) {
            for (const x of scored) {
              if (!x.keep || x.p.t !== 'single' || x.p.cards.length !== 1) continue;
              const c = x.p.cards[0];
              if (!isJoker(c) && rankOf(c) !== lv) continue;
              if (unseenBeaterCount(x.p, myHand, seen, lv) > 0) continue;
              bump(x, 'partnerWindowBlock', -160); x.keep = false;
              x.facts.push({ k: 'partnerWindowBlock', n: pLeft });
              x.why.push(`对家只剩 ${pLeft} 张，这一手出${isJoker(c) ? '王' : '级牌'}把牌权顶死，下家对手和对家都接不住——等于替对手封了对家的窗口；出单${rn(rankOf(cheap.p.cards[0]), lv)}最小够压，级牌留着后面收牌权`);
            }
            if (!cheap.facts.some(f => f.k === 'partnerWindowKeep')) {
              bump(cheap, 'misc', 14);
              cheap.facts.push({ k: 'partnerWindowKeep', n: pLeft });
              cheap.why.push(`对家只剩 ${pLeft} 张，对手领的小单是给对家递窗口——出单${rn(rankOf(cheap.p.cards[0]), lv)}最小够压，把全场最大的级牌/王留着后面收，不挡对家`);
            }
          }
        }
      }
  }
  /* fix66-B（2026-12-06，img2"这里出 qqqjj 而不是 qqqaa 是不是更稳，aa 留着万一
   * 要拆牌更大"）：带牌只是凑数——带牌被压的风险为零，压不压得住全看三头。同三头
   * 里带一对 A/级牌出去，等于把手里最硬的"对子牌权"当凑数牌用掉；换带小对最多
   * 多走一手，但留下的 A 对后面能压对子、拆成单张也更大。只在"没人到危险线
   * （对手 >8 张）+ 出完还剩 ≥2 手"时生效——收官/救火时手数优先。 */
  if (!isFree) {
    const byTrio = new Map();
    for (const x of scored) {
      if (!x.keep || x.p?.t !== 'trio2' || x.p.pair == null) continue;
      if (!byTrio.has(x.p.trio)) byTrio.set(x.p.trio, []);
      byTrio.get(x.p.trio).push(x);
    }
    for (const [, list] of byTrio) {
      if (list.length < 2) continue;
      const bigs = list.filter(x => orderOfRank(x.p.pair, lv) >= 14
        && !x.facts.some(f => f.k === 'kickerFree'));
      if (!bigs.length) continue;
      const small = list.filter(x => orderOfRank(x.p.pair, lv) < 14
          && !(x.split && !x.split.soft))
        .sort((a, b) => orderOfRank(a.p.pair, lv) - orderOfRank(b.p.pair, lv))[0];
      if (!small || (small.after ?? 99) < 2) continue;
      if (liveOppMin() <= 8) continue;      // 有人到危险线：抢进度优先
      for (const b of bigs) {
        if (b === small) continue;
        if (b.after > small.after + 1) continue;   // 带大对快两手以上：手数优先
        b.keep = false;
        const dH = Math.max(0, (small.after ?? 0) - (b.after ?? 0));
        b.why.push(`带对${rn(b.p.pair, lv)}是拿大对当凑数牌——对${rn(b.p.pair, lv)}留着，后面压对子、拆单张都是牌权本钱；换带对${rn(small.p.pair, lv)}${dH > 0 ? `只多走 ${dH} 手` : '手数一样'}，更稳`);
        b.facts.push({ k: 'kickerKeepBig', pair: b.p.pair, alt: small.p.pair, dHands: dH });
        /* 选中那一手也要能回答"为什么不是带对A"——把备选账挂在 small 上 */
        if (!small.facts.some(f => f.k === 'kickerAltBig')) {
          small.facts.push({ k: 'kickerAltBig', pair: b.p.pair, alt: small.p.pair, dHands: dH });
        }
      }
    }
  }

  /* fix44-C（2026-11-24，用户截图"为什么是kkk88而不是kkk33，后者出了更小的
   * 对3不是更好吗"）：跟三带二时带牌只是凑数——压不压得住全看三头，带牌
   * 被压的风险是零。所以同三头的候选里带牌越小越好：对3 能带就不带对8，
   * 对8 留在手里后面更值钱。同三头只保留带牌最小的（且手数不吃亏），
   * 其余让位。 */
  if (!isFree) {
    const trio2s = scored.filter(x => x.keep && x.p?.t === 'trio2');
    const bestPair = new Map();
    for (const x of trio2s) {
      const key = x.p.trio;
      const cur = bestPair.get(key);
      if (!cur || orderOfRank(x.p.pair ?? 99, lv) < orderOfRank(cur.p.pair ?? 99, lv)) bestPair.set(key, x);
    }
    for (const x of trio2s) {
      const b2 = bestPair.get(x.p.trio);
      if (b2 !== x && (b2.after ?? 99) <= (x.after ?? 99)) {
        x.keep = false;
        x.why.push(`带牌越小越好——带对${rn(b2.p.pair, lv)}一样压得住，对${rn(x.p.pair, lv)}留在手里后面更值钱`);
        x.facts.push({ k: 'kickerBig', pair: b2.p.pair });
        /* fix66-B：选中的那一手也要能回答"为什么不是带对A" */
        if (b2.p.pair != null && !b2.facts.some(f => f.k === 'kickerAltBig')) {
          b2.facts.push({ k: 'kickerAltBig', pair: x.p.pair, alt: b2.p.pair, dHands: 0 });
        }
      }
    }
  }
  /* fix136（2026-12-31，用户图4"应该走三个10带对3，留对Q还大些后面可能跑，留对3跑不了了"）：
   * 三带二的带牌只是凑数——压不压得住全看三头。领出时同样适用 fix44-C 的
   * "带小对、留大对"：同三头里带牌越小越好（手数不吃亏的前提下），把大对子
   * 留着后面压对子/整组跑牌，小对子顺手清掉。旧版 fix44-C 只管跟牌，
   * 领出时 10带对Q 277 分压过 10带对3 175 分，把能跑的对Q当凑数牌烧了。 */
  if (isFree) {
    /* 只比"带牌完整、不拆别的组"的三带二候选：拿另一个三张里的两张当带牌
     * （pairFromTrio/structHit）不是正经带牌路线，不能拿它把好候选挤掉
     * （probe-v71 S5a / probe-v80 回归教训）。 */
    const trio2s = scored.filter(x => x.keep && x.p?.t === 'trio2' && x.p.pair != null
      && !x.brk && !(x.facts || []).some(f => ['structHit', 'pairFromTrio', 'up', 'assetTear'].includes(f.k)));
    const bestPair = new Map();
    for (const x of trio2s) {
      const key = x.p.trio;
      const cur = bestPair.get(key);
      if (!cur || orderOfRank(x.p.pair, lv) < orderOfRank(cur.p.pair, lv)) bestPair.set(key, x);
    }
    for (const x of trio2s) {
      const b2 = bestPair.get(x.p.trio);
      if (b2 !== x && (b2.after ?? 99) <= (x.after ?? 99)) {
        x.keep = false;
        x.why.push(`带对${rn(x.p.pair, lv)}是拿大对当凑数牌——对${rn(x.p.pair, lv)}留着后面压对子/整组跑牌更值钱；换带对${rn(b2.p.pair, lv)}手数一样，更稳`);
        x.facts.push({ k: 'kickerKeepBig', pair: x.p.pair, alt: b2.p.pair, dHands: 0 });
        if (!b2.facts.some(f => f.k === 'kickerAltBig')) {
          b2.facts.push({ k: 'kickerAltBig', pair: x.p.pair, alt: b2.p.pair, dHands: 0 });
        }
      }
    }
  }
  let usable = scored.filter(x => x.keep);
  /* fix67-B（img2"建议出单3，那另一个选择该是对5啊"）：同点不同花的重复候选
   * 挤在备选第 2 位时，"另一个选择"就成了同一手牌——必须去掉，让备选真正
   * 给出另一条路线（不同牌型/不同点）。 */
  {
    const key = (x) => `${x.p.t}:${[...x.p.cards].map(c => rankOf(c)).sort((a, b) => a - b).join(',')}`;
    const seenKey2 = new Set();
    usable = usable.filter(x => {
      const k = key(x);
      if (seenKey2.has(k)) return false;
      seenKey2.add(k);
      return true;
    });
  }
  __dbg.last = { scored, usable, guard, top, isFree, before };   // 诊断用（test/probe-*.mjs）
  __dbg.remainTopLabel = remainTopLabel;   // fix41-B：重组标签供测试验证

  /* ── 人话推理（v0.13）：把"决策依据"整理成一条能读懂的想法链 ──
   * facts 是打分时同步收进来的结构化事实，explain.js 负责翻译；
   * 提示条、回放"AI 判断"都读 story，保证说的都是真算过的。 */
  let bombsQuasi = 0;   // fix50-A：三张+癞子的准炸门数（真炸之外单列，供文案交代口径）
  let bombsDraft = 0;   // fix70：配被同花顺占住、暂时凑不成的准炸坯子门数
  let bombsDraftRanks = [];
  /* fix91（2026-12-13）：这里原来是第二套炸弹实现（自己数同花顺/4张炸/准炸），
   * 与 tactics.countBombs、handPower、explain 三处各算一套——用户两张截图
   * "这里没有3个炸弹只有一个同花顺"/"这里有两个炸弹啊"就是口径漂移的产物。
   * 现在全项目只有 tactics.bombLedger 一处算账，这里直接取账本。 */
  const myBombs = bombLedger(myHand, lv);
  const bombsLeft = myBombs.playable;
  bombsQuasi = myBombs.quasi;
  bombsDraft = myBombs.draft;
  bombsDraftRanks = myBombs.draftRanks;
  const deadList = deadRanks(seen, myHand);
  const deadText = deadList.length
    ? `${deadList.slice(0, 4).map(r => rn(r, lv)).join('、')} 已经出完，这几门不用再防`
    : '';
  /* 记牌推理链（v0.16）：王/级牌在外面还剩几张——提示里直接讲出来，
   * "还剩几张王/王已经出完/级牌比 A/K 都大"这种推理要让玩家看得见。
   * fix32（2026-11-21，用户"怎么算的不对-和记牌器对不上"）：旧写法把 seen
   * （按牌 id 索引的计数数组）当牌对象数组 .filter(isJoker)——谓词收到的是
   * 计数值不是牌 id，已出牌永远扣不掉。改为与记牌器同一口径：
   * 外面还剩 = 总数 − 已出(seen) − 我手里（沿用 coach/tracker.js 的 outsideCount）。 */
  const mineJokersBig = myHand.filter(c => isJoker(c) && suitOf(c) === 5).length;
  const mineJokersSmall = myHand.filter(c => isJoker(c) && suitOf(c) === 4).length;
  const jokersOut = Math.max(0,
    outsideCount(seen, 17, lv, mineJokersSmall) + outsideCount(seen, 18, lv, mineJokersBig));
  const levelOut = Math.max(0, outsideCount(seen, lv, lv,
    myHand.filter(c => !isJoker(c) && rankOf(c) === lv).length));
  /* fix45-C（2026-11-25，用户"提示的推理过程看不出算牌过程，特别是要考虑
   * 剩牌和猜各家的牌"）：①行补 A 的计数；再补一条"猜牌"——K/A/2 里几乎
   * 没露面的门（≥6 张在外面），多半攥在对手手里没走，防它们成把/成炸。
   * 这是纯记牌推断（外面剩 = 总数 − 已出 − 我手里），不是读心。 */
  const acesOut = Math.max(0, outsideCount(seen, 14, lv,
    myHand.filter(c => !isJoker(c) && rankOf(c) === 14).length));
  /* fix49-B（2026-11-26，用户"猜牌为啥只猜了K"）：只列 K/A/2 且门槛 ≥6 张
   * 太严——中后期大部分门都在 4~5 张"半隐身"状态，猜牌清单只报一两个点数
   * 看不出算牌过程。改为 10~2 全扫、外面 ≥4 张就算"基本没露面"，最多报 5 门
   * （级牌单列在①行，不重复）。 */
  const hiddenRanks = [10, 11, 12, 13, 14, 15].filter(r => r !== lv && (() => {
    const mine = myHand.filter(c => !isJoker(c) && rankOf(c) === r).length;
    const outSeen = seen.reduce((n, cnt, c) => n + (cnt && !isJoker(c) && rankOf(c) === r ? 1 : 0), 0);
    return 8 - mine - outSeen >= 4;
  })()).slice(0, 5);
  const guessText = hiddenRanks.length
    ? `${hiddenRanks.map(r => rn(r, lv)).join('、')} 基本没露面，多半攥在对手手里，防成把/配炸`
    : '';
  /* fix69-D（2026-12-06，用户 img1/img7"如果对家没出大王，就得记住对家很可能
   * 手上没有大王"）：记牌不只记"外面还剩几张"，还要记"谁没出过"——对家至今
   * 没打出大王，那他手上大概率没有（有早该用来抢权/护游了），这是猜对家手牌
   * 的直接依据。用 partnerPlays 的真实出牌判断，不臆测。 */
  let partnerBigOut = false;
  try {
    partnerBigOut = (log?.partnerPlays ? log.partnerPlays(partnerSeat) : []).some(p =>
      (p.combo && (p.combo.rank === 18 || (p.combo.cards || []).some(c => isJoker(c) && suitOf(c) === 5)))
      || (p.cards || []).some(c => isJoker(c) && suitOf(c) === 5));
  } catch { partnerBigOut = false; }
  /* fix68（报告 §8.2 反事实解释）：把一次决策的两条路线按同一套口径记账——
   * 手数、控制张（王/级牌/A）、外面能压几张、是否喂对家、综合打分。
   * 只对主决策传，window/让牌分支不铺这张账（那些分支已有专门叙事）。 */
  const ledgerOf = (x) => x && x.p ? {
    s: x.s,
    after: x.after,
    ctrl: x.p.cards.filter(c => isJoker(c) || rankOf(c) === lv || rankOf(c) === 14).length,
    team: (x.facts || []).some(f => ['partnerFeedPlan', 'feedPartner', 'teamDouble', 'yieldPartner'].includes(f.k)),
  } : null;
  const narrate = (o) => {
    const near = liveOppNear();
    /* v100 图3（用户"另一个选择明明是444555，为什么不出"）：自由出牌时另一个
     * 整组（钢板/三连对/三带二）和选中手数一样却被按住，story 只讲"拆它不行"、
     * 不讲"整组出为什么不行"，玩家以为引擎没算过。挑一个同手数、不拆结构、
     * 被残局/控张规则压住（endgameRule/oppMust）的整组候选带过去出账。 */
    const altWholeKeep = (o.combo && isFree && TIER(o.combo) === 0) ? (() => {
      const self = scored.find(q => q.p === o.combo);
      const selfAfter = self ? self.after : undefined;
      const w = scored.find(x => x.p !== o.combo && !x.brk
        && ['gangban', 'liandui', 'trio2'].includes(x.p.t)
        && Number.isFinite(selfAfter) && x.after === selfAfter
        && (x.facts || []).some(f => ['endgameRule', 'oppMust', 'bombStopBig'].includes(f.k)));
      return w ? { name: comboText(w.p, lv), after: w.after,
        why: (w.facts || []).find(f => ['endgameRule', 'oppMust', 'bombStopBig'].includes(f.k)).why || '' } : null;
    })() : null;
    /* fix60-C（img4）：跟对子/三张时，手上有一个"能压却没推荐"的对子候选，
     * 把这条路线讲出来——用户要看 AI 算过对Q、并说明为什么留着后面抢牌权。
     * 只挑被 keep=false 或被压低分、且不拆硬牌（同花顺/炸弹）的普通对子。 */
    let altPairKeep = null;
    /* fix88：三张的真实牌型名是 triple，旧假名 trio 已删（真实牌局从不匹配）。 */
    if (!o.combo && last && (last.t === 'pair' || last.t === 'triple')) {
      const wantT = last.t;
      /* 优先找"能压却因拆结构/守不住被否"的对子——即使它占着同花顺的牌，
       * 也要把"为什么不出"讲出来（img4 用户就是要听对Q为什么留着）。 */
      /* v100 图2（用户"该解释为什么不出对K"）：旧版 scored.find 取第一个符合的，
       * 结果讲的是"对J拆三连对"，而玩家真正要问的是"最大的对K为什么不出"。
       * 两手同型都压得住时，玩家点名的必然是最大的那门——按点数降序挑，
       * 让理由落在对K上（对K拆同花顺/炸弹的账最贵，也最该交代）。 */
      const pairCands = scored.filter(x => x.p.t === wantT && TIER(x.p) === 0
        && !x.p.cards.some(c => isWildCard(c, lv) || isJoker(c))
        && orderOfRank(x.p.rank ?? 0, lv) > orderOfRank(last.rank ?? 0, lv))
        .sort((a, b) => orderOfRank(b.p.rank ?? 0, lv) - orderOfRank(a.p.rank ?? 0, lv));
      altPairKeep = pairCands.find(x => (x.facts || []).some(f =>
        ['keepTonghua', 'structHit', 'cantHoldPair', 'up', 'softSplit', 'keepBomb', 'assetTear'].includes(f.k)))
        || pairCands[0] || null;
    }
    /* fix45-B（2026-11-25，用户"没解释为什么没出单牌5，单5有打有收-大王"）：
     * 领出非单张、而手里有一个"大王兜底的小单张"候选时，把这个备选讲出来
     * ——单5被压了下一手大王收回，有打有收，这是正当的备选路线。
     * 只挑"不拆结构（brk 空）且手数不吃亏（after ≤ 选中这手）"的——从顺子/
     * 同花顺里抽出来的单3不算（那是拆结构的代价，不是有打有收）。 */
    const altSingle = (o.combo && o.combo.t !== 'single' && isFree)
      ? usable.find(x => x.p && x.p.t === 'single' && !x.brk
          && (x.after ?? 99) <= (o.after ?? 0)
          && (x.facts || []).some(f => f.k === 'recapture')
          && !x.p.cards.some(c => o.combo.cards.includes(c)))
      : null;
    /* fix72-B（2026-12-07，img1"还有一个选择是单牌9，为什么不出单牌9没解释"
     * / img2"不理解为什么不出K"）：备选只讲 runnerUp 一条，玩家心里想到的
     * 第二张单牌永远没人回答。挑一条"单张"候选单列——手数账 + 外面几张压
     * 得住，把"为什么不拆它"讲在明处。 */
    const altAsk = (o.combo && isFree)
      ? (() => {
        const ok = (x) => {
          if (!x.p || x.p.t !== 'single' || !x.keep) return false;
          const c0 = x.p.cards[0];
          if (isJoker(c0) || isWildCard(c0, lv)) return false;
          if ((o.combo.cards || []).some(c => x.p.cards.includes(c))) return false;
          if (altSingle && x === altSingle) return false;
          /* 首选本身是单张时，只在"首选是封顶（级牌/王）、这条更小"时才讲——
           * 否则就成了"7 和 8 谁先出"的噪音。
           * fix77：但**拆结构的单张不是噪音**（本局首选是孤张 3，玩家仍要问
           * "为什么不先走 6"——因为 6 抽出来会把连对 6→8 拆掉，这层代价他看不见），
           * 所以这条噪音闸只对"真散张"生效。 */
          if (o.combo.t === 'single' && !x.brk) {
            const oc = o.combo.cards[0];
            if (isJoker(oc)) return false;
            const oOrd = orderOfRank(rankOf(oc), lv);
            if (oOrd < 14) return false;
            if (orderOfRank(rankOf(c0), lv) >= oOrd) return false;
          }
          return true;
        };
        /* fix77（2026-12-09，用户"要解释的应该是为什么不出单张6，拆对5根本不用考虑"）：
         * 备选单张要挑**玩家真会问的那张**，按"看着像孤张的程度"分三档：
         *   ① 抽出来拆的是三张 / 顺子 / 连对 / 钢板——牌面看就是一张单牌，
         *      玩家最先想到"为什么不用它探路"，必须回答（本局是单6，拆连对 6→8）；
         *   ② 拆对子但手数不涨——代价小，值得交代；
         *   ③ 不拆组、和首选分差 80 以内——同类比较。
         * 拆对子**还涨手数**的（"拆一张5，多花一手，10 手 vs 8 手"）是纯亏货，
         * 玩家自己都说不考虑，占一句解释只会挤掉真正的账。 */
        /* 被 structKeep 点名"留给整组"的那门，已经在别处讲过了，这里不再重复。 */
        const keptRank = structKeepNote ? structKeepNote.rank : null;
        const pool = scored.filter(x => ok(x) && rankOf(x.p.cards[0]) !== keptRank);
        /* 那门牌一共有几张（癞子/王不算）——4 张就是炸弹坯，抽一张出来打，
         * 等于把炸拆了去当单张，玩家自己都不会考虑。 */
        const cntOfRank = (r) => myHand.filter(c => !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === r).length;
        const rkOf = (x) => rankOf(x.p.cards[0]);
        /* 次优（runnerUp）可能也用着同一门牌，那不影响"这张该不该先走"的讨论，
         * 只把它排到后面——玩家问的是这门牌，不是"谁拿了它"。 */
        const sharesRunner = (x) => !!(o.runnerUp && (o.runnerUp.cards || []).some(c => x.p.cards.includes(c)));
        const lane1 = pool.filter(x => x.brk && cntOfRank(rkOf(x)) <= 3 && !/^对/.test(x.brk));
        const lane2 = pool.filter(x => /^对/.test(x.brk || '') && (x.handsDelta ?? 0) <= 0);
        const lane3 = pool.filter(x => !x.brk && ((scored[0]?.s ?? 0) - x.s) <= 80);
        const pick = lane1.find(x => !sharesRunner(x)) || lane1[0]
          || lane2.find(x => !sharesRunner(x)) || lane2[0]
          || lane3.find(x => !sharesRunner(x)) || lane3[0];
        return pick || null;
      })()
      : null;
    /* fix72-C（img1 续）：引擎压根不生成"拆三张出单张"这种候选（999 只能整组
     * 走），玩家还是会问"为什么不出单9"。这里按同一口径补一条：拆三张不减
     * 手数（三张变对子照样占一手），小单张外面一大把压得住。
     * fix77：这条优先级提到 altAsk 之前——"三张拆一张"是玩家眼里最像单张的
     * 形态（v72 S1c 的 9 就是这类）；同时排除 4 张同点（那是炸弹坯，抽一张
     * 出来打就是拆炸，玩家不会考虑，见 img"拆对5根本不用考虑"）。 */
    const altTrioAsk = (o.combo && isFree && o.combo.t !== 'single')
      ? (() => {
        const usedRanks = new Set((o.combo.cards || []).filter(c => !isJoker(c)).map(rankOf));
        const cnt = new Map();
        for (const c of myHand) {
          if (isJoker(c) || isWildCard(c, lv)) continue;
          const r = rankOf(c);
          if (usedRanks.has(r)) continue;
          cnt.set(r, (cnt.get(r) || 0) + 1);
        }
        /* 恰好三张才算"拆三张"：4 张同点是炸弹坯，抽一张出来打就是拆炸，
         * 玩家自己都说不考虑（fix77）。 */
        const keptRank = structKeepNote ? structKeepNote.rank : null;
        const trios = [...cnt.entries()].filter(([r, k]) => k === 3 && r !== keptRank)
          .filter(([r]) => orderOfRank(r, lv) <= 12)
          .sort((a, b) => orderOfRank(a[0], lv) - orderOfRank(b[0], lv));
        if (!trios.length) return null;
        const r0 = trios[0][0];
        const c0 = myHand.find(c => !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === r0);
        return {
          rank: r0, rankOrd: orderOfRank(r0, lv), after: before, trio: true,
          nb: unseenBeaterCount({ t: 'single', rank: r0, cards: [c0] }, myHand, seen, lv),
          recapName: '', brk: '', split: true,
          /* fix77：带上真实牌面——explain 要判断"备选单张"和"另一个选择"是不是在讲
           * 同一组牌（是则只留能直接回答玩家的那条，见 explain.js altLine 前置闸）。 */
          cards: [c0],
        };
      })()
      : null;
    /* fix45-D（2026-11-25，用户"没解释为什么没出9999炸弹"）：手里有炸弹候选、
     * 但选的不是炸弹时，把"为什么没开炸"讲出来——炸弹自己的打分理由（如
     * "普通牌型同样能剩一手，炸弹留作后手殿后更稳"），或者炸弹和选中这手
     * 的手数账（开炸不省手数就不值）。 */
    const altBomb = (o.combo && TIER(o.combo) < 1)
      ? scored.find(x => TIER(x.p) >= 1 && !x.p.cards.some(c => (o.combo.cards || []).includes(c)))
      : null;
    /* fix99（图2）：pass 路径也要交代"手上的炸为什么没动"——旧代码 altBomb 只在
     * 选中普通牌（o.combo 非炸）时才找，劝"不要"时炸弹的账一个字没有；玩家手里
     * 2 个炸（4张7、三张J+配），读到的却是"不能出"，自然以为引擎没算过。
     * 这里按分数挑最值得考虑的那门炸（scored 里已经打过分），把它的罚分事实
     * 带给 explain（explain.js 负责出人话，不在这里拼句子）。 */
    const altBombPass = (!o.combo && lastPlayer !== partnerSeat) ? (() => {
      const bc = scored.filter(x => TIER(x.p) >= 1);
      if (!bc.length) return null;
      /* fix114：payback 收窄后，带"拆同花顺/手数暴涨"账的那门炸可能分数下滑，
       * 让另一门只有"大炸留收官"的炸顶上，于是故事线把真正的代价藏了起来。
       * 劝不要时要把代价最重、最值得玩家看清的那门炸摆到台面上。 */
      const detailScore = (x) => (x.s || 0)
        + ((x.facts || []).some(f => f.k === 'keepTonghua') ? 1000 : 0)
        + ((x.facts || []).some(f => f.k === 'handsBlowup') ? 500 : 0);
      const b = bc.slice().sort((a, b2) => detailScore(b2) - detailScore(a))[0];
      return { name: comboText(b.p, lv), after: b.after,
        facts: (b.facts || []).filter(f => ['keepTonghua', 'bigBombEarly', 'keepBomb',
          'bombRisk', 'handsBlowup', 'assetTear'].includes(f.k)) };
    })() : null;
    /* fix48-B（2026-11-26）：同花顺被"开局省弹药"规则留下时，无论最后选中的
     * 是炸弹还是"不要"，都要把这个决定交代出来——同花顺是最贵的资产，
     * "为什么不用它"不能只字不提。
     * fix49-C（2026-11-26，用户"同花顺→10我没有动——当然不值得用炸弹，
     * 这个没必要说吧"）：但只在它真是悬念时说——① 最终建议是炸弹/同花顺
     * /"不要"（同花顺确实是被按住的最大资产）；② 或对手已有人接近走完
     * （省弹药是关键决策）。选中普通牌型、对手还都一大把时，同花顺本来就
     * 不该出，说它"没动"是废话，还挤掉真正的算牌账。 */
    /* fix64-A（2026-12-05，用户截图"这里是不要抢对家的牌权，对家都是大王了"）：
     * 对家领牌、最终 pass 时，归因就一条——不该压对家（配合优先）。
     * 此时再铺"同花顺→K我没有动"的账是噪音：玩家要的不是"同花顺该不该出"，
     * 而是"为什么这一手不要"，答案就是"对家大王领牌，不该抢他的牌权"。
     * 出牌时仍保留同花顺账（那时同花顺确实是悬念）。 */
    const altKeepTonghua = !(lastPlayer === partnerSeat && !o.combo)
      && (!o.combo || TIER(o.combo) >= 1 || liveOppMin() <= 12)
      ? scored.find(x => (x.facts || []).some(f => f.k === 'tonghuaKeepEarly')
          && !(o.combo && (o.combo.cards || []).some(c => x.p.cards.includes(c))))
      : null;
    const ex = explainDecision({
      lv, mode: o.combo ? 'play' : 'pass', free: isFree,
      myLeft: myHand.length, handsBefore: before, handsAfter: o.after ?? 0,
      roleMine: roles ? roles.mine : null, power: myPower ? myPower.score : null,
      /* v100 图5："单牌不少，牌力满分不至于吧"——把满分档的构成账带过去：
       * 手数/炸/强牌/散张，让"100 分"能被复核，不是一个拍脑袋的数字。 */
      powerParts: myPower ? { hands: myPower.hands, bombs: myPower.playableBombs,
        bigs: myPower.bigs, singles: myPower.singles, loose: myPower.loose,
        caps: myPower.caps } : null,
      opps: [1, 2, 3].map(s2 => ({ seat: s2, left: counts[s2] ?? 27 })),
      partnerLeft: partner ? partner.left : 0,
      chosen: o.combo || null, runnerUp: o.runnerUp || null, runnerUpWhy: o.runnerUpWhy || '',
      altAfter: o.altAfter, altBrk: o.altBrk, altBig: o.altBig, bigUsed: o.bigUsed,
      brk: o.brk,   // fix28：选中这手自己拆没拆结构——altLine 的"拆结构"理由要用
      /* fix52-B：领出选中真散张、而更小的结构牌（三个3 的 3）被留下时，
       * 把"3 留给 333"这个决定讲出来——只在它真是悬念时说（领出、散张、
       * 且留下的比选中的更小）。 */
      structKeep: (isFree && early && o.combo && o.combo.t === 'single'
        && structKeepNote && rankOf(o.combo.cards[0]) > structKeepNote.rank)
        ? structKeepNote : null,
      altSingle: altSingle
        ? { rank: rankOf(altSingle.p.cards[0]), after: altSingle.after }
        : null,
      /* fix142：首选不是单张时，玩家最容易问的就是"为什么不先走手上最小的散单"
       * （用户截图：出了单9，问为什么不出最小的单8）。把最小的真散张单张、
       * 外面几张能压、以及同手的死准炸散张（三个9凑不成准炸）一起带给解释层。 */
      looseAsk: (() => {
        if (!(isFree && early && o.combo && o.combo.t === 'pair')) return null;
        if (!guard.loose || !guard.loose.size) return null;
        const cands2 = [...guard.loose].filter(c => !isJoker(c) && !isWildCard(c, lv)
          && !(o.combo.cards || []).includes(c));
        if (!cands2.length) return null;
        cands2.sort((a, b) => ordOf(a, lv) - ordOf(b, lv));
        const mc = cands2[0];
        const rMin = rankOf(mc);
        const xm = usable.find(x => x.p && x.p.t === 'single' && x.p.cards[0] === mc)
          || scored.find(x => x.p && x.p.t === 'single' && x.p.cards[0] === mc) || null;
        let dead = 0;
        if (wildCnt > 0 && (guard.hard || []).some(g => ['tonghua', 'saturn', 'bomb'].includes(g.kind)
            && g.cards.some(c => isWildCard(c, lv)))) {
          for (const c of cands2) {
            const rr = rankOf(c);
            if ((rankNatCnt.get(rr) || 0) !== 3) continue;
            const inStruct = (guard.groups || []).some(g => g.kind !== 'single'
              && g.cards.some(x => !isJoker(x) && !isWildCard(x, lv) && rankOf(x) === rr));
            if (inStruct) { dead = rr; break; }
          }
        }
        /* 首选这手是否含全场最小牌（3）——决定"为什么先走它"这句话怎么说 */
        const minOrdAll = Math.min(...myHand.filter(c => !isJoker(c) && !isWildCard(c, lv))
          .map(c => ordOf(c, lv)), 99);
        const chosenHasMin = (o.combo.cards || []).some(c => !isJoker(c) && !isWildCard(c, lv)
          && ordOf(c, lv) === minOrdAll);
        return {
          rank: rMin,
          after: xm ? xm.after : (o.after ?? 0),
          nb: unseenBeaterCount({ t: 'single', cards: [mc], rank: rMin }, myHand, seen, lv),
          dead: dead && dead !== rMin ? dead : 0,
          chosenHasMin,
        };
      })(),
      /* fix72-B/C：玩家会追问的第二张单牌——账由 explain 渲染（手数 + 被压张数） */
      altAsk: (altAsk || altTrioAsk)
        ? (() => {
          if (altTrioAsk) return altTrioAsk;
          const c0 = altAsk.p.cards[0];
          /* 手里还能"收"它的最大单张（首选之外的）——被压了靠它接回来 */
          const big = myHand.filter(c => !(o.combo.cards || []).includes(c))
            .map(c => ({ c, o: isJoker(c) ? 20 : orderOfRank(rankOf(c), lv) }))
            .sort((a, b) => b.o - a.o)[0];
          const bigName = big ? (isJoker(big.c) ? '王' : rankOf(big.c) === lv ? '级牌' : rn(rankOf(big.c), lv)) : '';
          /* fix82（2026-12-10，用户"应该解释为什么不出单牌6……拆了667788就会多出
           * 一个对子，而对子已经不少不好走了"）：备选单张如果拆的是连对/顺子这类
           * 整组，玩家看不见的代价有两笔——① 拆完多出一门对子（手里对子本来就多，
           * 多一门更难走）；② 那门如果是三张 + 癞子，拆一张就把准炸也拆了。
           * 两笔都按拆前/拆后的真实牌面算，写进账里，不许用"不划算"这种形容词。 */
          const cntPairs = (cards) => {
            const m = new Map();
            for (const c of cards) {
              if (isJoker(c) || isWildCard(c, lv)) continue;
              const r = rankOf(c);
              m.set(r, (m.get(r) || 0) + 1);
            }
            let n = 0;
            for (const v of m.values()) if (v >= 2) n++;
            return n;
          };
          const restAsk = myHand.filter(c => !altAsk.p.cards.includes(c));
          const wildN = myHand.filter(c => isWildCard(c, lv)).length;
          const r0 = rankOf(c0);
          const trioBefore = myHand.filter(c => !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === r0).length;
          return {
            rank: r0, rankOrd: orderOfRank(r0, lv),
            after: altAsk.after, brk: altAsk.brk || '',
            split: !!(altAsk.split || altAsk.brk),
            nb: unseenBeaterCount(altAsk.p, myHand, seen, lv),
            recapName: big && big.o > orderOfRank(r0, lv) ? bigName : '',
            /* fix77：见 altTrioAsk 同名注释 */
            cards: [c0],
            pairsBefore: cntPairs(myHand), pairsAfter: cntPairs(restAsk),
            trioBefore, wildN,
            trioBombLost: trioBefore === 3 && wildN > 0,
          };
        })()
        : null,
      altBomb: altBomb
        ? { name: comboText(altBomb.p, lv), after: altBomb.after,
            facts: (altBomb.facts || []).filter(f => f.k !== 'up') }
        : null,
      /* fix99（图2）：劝"不要"时手里能压的炸——名字/手数/罚分事实一起带过去 */
      altBombPass: altBombPass
        ? { name: altBombPass.name, after: altBombPass.after, facts: altBombPass.facts }
        : null,
      altKeepTonghua: altKeepTonghua
        ? { name: comboText(altKeepTonghua.p, lv),
            facts: (altKeepTonghua.facts || []).filter(f => f.k === 'tonghuaKeepEarly') }
        : null,
      /* fix60-C（img4）：跟对子时明明有更大的对子却建议不要，要把"为什么不出
       * 对Q"讲出来——对子小牌多、这一轮不大、留着后面抢牌权合适。 */
      altPairKeep: altPairKeep
        ? { name: comboText(altPairKeep.p, lv), rank: rankOf(altPairKeep.p.cards[0]),
            brk: altPairKeep.brk || '', after: altPairKeep.after,
            facts: (altPairKeep.facts || []).map(f => ({ ...f })) }
        : null,
      /* v100 图3：另一个同手数整组为什么不出（如 444555 钢板 vs 顺子10-A） */
      altWholeKeep: altWholeKeep,
      /* fix119：被否决候选里的技巧证据（不会进 o.facts），交给文案层补一行 */
      bombFeedTemptation: !!(lastWonBomb && isFree && o.combo
        && scored.some(x => x.p !== o.combo
          && (x.facts || []).some(f => f.k === 'bombThenFeed'))),
      tonghuaBombRejected: !!o.combo && scored.some(x => x.p !== o.combo
        && x.p.t === 'bomb' && x.brk && /同花顺/.test(x.brk)),
      /* fix119：残局口诀"逢五出双/逢六出三"被手数账/硬资产否决时，把这笔取舍
       * 讲出来——否则口诀只在被否决候选里，story 永远看不到《逢五出双》。 */
      endgameHeuristicConflict: (() => {
        if (!o.combo) return null;
        const x = scored.filter(q => q.keep === false
          && (q.facts || []).some(f => f.k === 'endgamePrefer') && (q.brk || q.handsDelta > 0))
          .sort((a, b) => b.s - a.s)[0];
        if (!x) return null;
        const f = x.facts.find(q => q.k === 'endgamePrefer');
        return { n: f.n, brk: x.brk || '整组' };
      })(),
      /* fix73：账本行不再依赖各分支自己传（早开局/让牌等分支漏传就整行消失，
       * probe-v68 C1 就是这么丢的）——这里统一从 scored 里按选中牌面反查。 */
      ledger: o.ledger || (() => {
        if (!o.combo || !o.combo.cards) return null;
        const cx = scored.find(q => q.p && q.p.cards && q.p.cards.length === o.combo.cards.length
          && q.p.cards.every(c => o.combo.cards.includes(c)));
        return cx ? ledgerOf(cx) : null;
      })(),
      altLedger: o.altLedger || (() => {
        if (!o.combo || !o.combo.cards) return null;
        const cx = scored.find(q => q.p && q.p.cards && q.p.cards.length === o.combo.cards.length
          && q.p.cards.every(c => o.combo.cards.includes(c)));
        const ax = usable.find(q => q.p && q.p !== (cx ? cx.p : null));
        return ax ? ledgerOf(ax) : null;
      })(),
      facts: o.facts || [], beaterCount: o.beaterCount, lastT: last ? last.t : null,
      /* fix50-B/D：altLine 的"更稳"要说数——①选中/备选各自外面还剩几门能压
       * （fix50-D 对子按"对"口径）；②出完手里还有什么能收（有打有收）。 */
      nbChosen: o.combo ? unseenBeaterCount(o.combo, myHand, seen, lv) : 0,
      nbRunnerUp: o.runnerUp ? unseenBeaterCount(o.runnerUp, myHand, seen, lv) : null,
      recapAfter: o.combo ? recapAsset(myHand.filter(c => !o.combo.cards.includes(c)), lv) : null,
      quasiBombs: bombsQuasi,
      quasiDraft: bombsDraft, quasiDraftRanks: bombsDraftRanks,   // fix70：配被占的准炸坯子
      deadText, bombsLeft, bombLedger: myBombs, jokersOut, levelOut, acesOut, guessText, partnerBigOut,
      partnerTributeBig,   // v100：贡牌明示，对家手里确定有的大牌（"被压了他能收"的账）
      /* fix53：外面的王出完而我手里还有王时，①行要点明"手里这张是最后一张" */
      mineJokers: myHand.filter(isJoker).length,
      headline: o.headline || '', passHeadline: o.passHeadline || '', passNext: o.passNext,
      nearSeat: near.seat,
    });
    return { story: ex.lines, headline: o.headline || headlineOf({
      lv, mode: o.combo ? 'play' : 'pass', chosen: o.combo || null, facts: o.facts || [],
      beaterCount: o.beaterCount, passHeadline: o.passHeadline, free: isFree,
      brk: o.brk,   // fix40-B：标题要带"要拆X"提示，兜底调用同样要带上
    }) || '' };
  };

  if (!usable.length) {
    /* fix112：唯一能压的都要拆炸弹/同花顺时，先看压的是不是对家——对家领出
     * 硬牌（尤其是大王，全场最大单牌）根本不该压，文案必须先把这条最直接的
     * 原因讲出来，不能笼统报"能压的都要拆炸弹"。硬规则与 ④ 压搭档检查同口径。 */
    if (!isFree && lastPlayer === partnerSeat && isPartnerHardPlay(last, lv)) {
      const nP = narrate({ combo: null, facts: [{ k: 'yieldPartner' }],
        passHeadline: '对家这手是硬牌，别压' });
      const whyP = whyNotBeatPartner(last, lv);
      return pack({ combo: null, pass: true, window: null, yield: null, roles, myPower,
        headline: nP.headline, text: whyP, story: nP.story, reasons: [whyP],
        altText: '你能压，但压的是自己人最硬的牌——让这手过去' });
    }
    const allSplit = scored.every(x => x.split);
    /* 全被"硬牌红线"挡掉的极端手牌（比如手上的小牌全在同花顺里）：
     * 宁可挑一手"只动一点结构"的普通牌，也不能反过来去领一张炸弹/同花顺。 */
    const relax = scored.find(x => x.split && TIER(x.p) === 0);
    if (relax && isFree) {
      const n0 = narrate({ combo: relax.p, after: relax.after, facts: relax.facts,
        headline: '能出的牌都要动一点结构，挑代价最小的一手' });
      return pack({ combo: relax.p, pass: false, window: null, yield: null, roles, myPower,
        text: `手上能直接出的牌都动了一点结构——挑代价最小的${fmt(relax.p, lv)}`,
        story: n0.story, reasons: [relax.why[relax.why.length - 1] || '只能这么出'], altText: '' });
    }
    if (isFree) {                       // 领出不能过：手上只剩炸弹/全都要拆硬牌，只能打出去
      const b0 = scored[0];
      const head = allSplit ? '每一手都要拆炸弹或同花顺，只能挑代价最小的' : '手上只剩炸弹，没有别的牌可打';
      const n0 = narrate({ combo: b0.p, after: b0.after, facts: b0.facts, headline: head });
      return pack({ combo: b0.p, pass: false, window: null, yield: null, roles, myPower,
        text: allSplit ? `手上每一手都要动炸弹——只能出${fmt(b0.p, lv)}，这是代价最小的一手`
          : `手上只剩炸弹了，出${fmt(b0.p, lv)}——没有别的牌可打`,
        story: n0.story, reasons: [head], altText: '' });
    }
    /* fix29：区分"每一手都在拆炸"与"部分拆炸+动癞子"——后者不能再笼统说
     * "只有炸弹压得住"（对A/对10/对K 这些跟法其实都压得住，只是都要拆资产）。 */
    const anySplit = scored.some(x => x.split);
    /* fix59-3（img1）：被否掉的是"拆真炸凑三带二"时，把这条账讲具体——
     * 炸弹拆了还未必拿得到牌权（外面更大三头没露面）。 */
    const riskyTrio2 = scored.find(x => x.facts.some(f => f.k === 'trio2RiskyBomb'));
    /* fix66-A：全被否掉时，如果最高分的候选是"大炸换牌权只够走一手"，
     * 就把它那条账顶上来（不能写死 keepBomb，否则用户看不到同花顺为什么不该烧）。 */
    const lastBP = scored.find(x => (x.facts || []).some(f => f.k === 'lastBombPower'));
    /* fix63-E3：全被否掉时也要点名"最省的跟法为什么不出"——fix63-E 把
     * 拆连对的单Q设 keep=false 后，这条路径成了新常态，不能把算牌账吞掉。
     * fix105（img2）：旧版只找 ≤2 张的普通跟法——桌面三张时普通跟法是三个9
     * （3 张），账一个字不提；下限放宽到任意张数的普通牌，再没有就空着。 */
    const cfSort = (a, b) => (a.p.cards.length - b.p.cards.length)
      || ((a.p.rank ?? a.p.trio ?? 0) - (b.p.rank ?? b.p.trio ?? 0)) || (a.after - b.after);
    let cfAll = scored.filter(x => TIER(x.p) === 0 && x.p.cards.length <= 2).sort(cfSort);
    if (!cfAll.length) cfAll = scored.filter(x => TIER(x.p) === 0).sort(cfSort);
    /* fix105（img1/img2）：最省的普通跟法也是"拆结构、出完手数没减/反涨"
     * （图1 拆顺子10 出对J，9→13 手；图2 拆炸弹9 出三个9，手数 8 没减）——
     * 单独点名这一种，不能笼统说"拆哪个都亏"或"拆炸跟一手可接受"。
     * 注意：split 字段只记硬资产（炸/同花顺），拆顺子/钢板记在 brk 上，别用错。 */
    const splitNoGain = !riskyTrio2 && cfAll[0] && cfAll[0].brk
      && (cfAll[0].handsDelta ?? 0) >= 0 ? cfAll[0] : null;
    const sngGain = splitNoGain ? (splitNoGain.handsDelta ?? 0) : 0;
    /* fix105（img3）：桌面三带二的三头跟我手里的天然三张同点（例：右手AI 出
     * JJJ+1010，其中一张是逢人配算进三头成 J）——三带二只比三头，同点压不住，
     * 必须明确讲出这条规则，别只让玩家看到"拆炸凑三带二"。 */
    const sameTrio = !isFree && last && last.t === 'trio2' && last.trio != null
      && myHand.filter(c => !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === last.trio).length >= 3;
    const samePrefix = sameTrio
      ? `桌上三头是${rn(last.trio, lv)}（逢人配算进了三头），你手里的三个${rn(last.trio, lv)}同点压不住；`
      : '';
    const head = riskyTrio2
      ? `${sameTrio ? `三个${rn(last.trio, lv)}同点压不住，` : ''}拆炸弹凑三带二还未必拿得到牌权，这手先不要`
      : splitNoGain ? `这手先不要——出${fmt(splitNoGain.p, lv)}能压，但要拆${splitNoGain.brk}、手数${sngGain > 0 ? `反而涨到 ${splitNoGain.after}` : '没减'}`
      : allSplit ? '能压的都得拆炸弹，这手先不要'
      : anySplit ? '能压的都要拆炸弹/准炸弹，这手先不要'
      : '这手先不要，炸弹还有更要紧的用处';
    const allFacts = [lastBP
      ? (lastBP.facts.find(f => f.k === 'lastBombPower'))
      /* fix149：兜底 keepBomb 带上真炸候选的出完手数，解释层不再出现「几 手」模糊账 */
      : { k: 'keepBomb', after: (scored.find(x => TIER(x.p) > 0) || scored[0])?.after ?? before },
      ...(riskyTrio2 ? [{ k: 'trio2RiskyBomb', trio: riskyTrio2.p.trio, pair: riskyTrio2.p.pair }] : []),
      ...(sameTrio ? [{ k: 'sameTrioBlocked', rank: last.trio }] : [])];
    if (cfAll.length) {
      const c0 = cfAll[0];
      const cost = [];
      if (c0.brk) cost.push(`它要把手上的${c0.brk}拆开`);
      if ((c0.handsDelta ?? 0) > 0) cost.push(`出完手数从 ${before} 涨到 ${c0.after}（多 ${c0.handsDelta} 手）`);
      else if (c0.brk && (c0.handsDelta ?? 0) === 0) cost.push(`手数还是 ${before} 手没减`);
      allFacts.push({ k: 'cheapFollow',
        text: `最省的跟法是${fmt(c0.p, lv)}${cost.length ? `——${cost.join('，')}，只换一次牌权，不值` : `——${c0.why[c0.why.length - 1] || '不占便宜'}`}` });
    }
    /* fix105（img2）：拆真炸、手数没减时，外面还有几门更大的三头/对子能反压要报数；
     * img1 的"最省跟法"是对J（普通对子），不能说成"更大的三头"。 */
    const biggerTrioOut = splitNoGain ? (() => {
      const t0 = splitNoGain.p.t;
      const trioLike = t0 === 'trio2' || t0 === 'triple';
      const base = orderOfRank(rankVal(splitNoGain.p, lv), lv);
      let n = 0;
      for (let r = 3; r <= 15; r++) {
        if (orderOfRank(r, lv) <= base) continue;
        try { if (outsideNatOf(r) >= (trioLike ? 3 : 2)) n++; } catch { /* 记牌缺失不计 */ }
      }
      return n;
    })() : 0;
    const splitNoGainKind = splitNoGain && (splitNoGain.p.t === 'trio2' || splitNoGain.p.t === 'triple')
      ? '三头' : '对子';
    const biggerOutText = biggerTrioOut > 0
      ? `，外面还有 ${biggerTrioOut} 门更大的${splitNoGainKind}能接` : `，被压了也收不回来`;
    /* fix99 S10：有炸可压的 pass 必须交代"炸为什么没动"——新 splitNoGain 文案
     * 只讲拆顺子/同花顺的账，会把"炸弹先忍"那句顶掉；这里按手上真有炸补一句。 */
    const hasBoomOut = legalPlays(myHand, last, lv).some(x => TIER(x) > 0);
    const boomHoldText = hasBoomOut ? '手上的炸先忍——开炸只换一次牌权，留着收官或挡人更值' : '';
    const n0 = narrate({ combo: null, facts: allFacts, passHeadline: head });
    return pack({ combo: null, pass: true, window: null, yield: null, roles, myPower,
      headline: n0.headline,
      text: riskyTrio2 ? `${samePrefix}出${fmt(riskyTrio2.p, lv)}要拆四张炸，而且外面 K/A 的三头都没露面——被更大的三带二压住，炸弹就白拆了。炸弹留着自己开才是稳拿牌权：这手不要，长期收益更好。但这不是死的：等对手快走完、或你需要抢回牌权的关键手，该开就开`
        : splitNoGain ? `${samePrefix}出${fmt(splitNoGain.p, lv)}能压，但要拆手上的${splitNoGain.brk}——${sngGain > 0 ? `出完手数从 ${before} 涨到 ${splitNoGain.after}（多 ${sngGain} 手）` : `出完手数还是 ${before} 手（没减）`}，${splitNoGain.brk}却没了${biggerOutText}：拆${splitNoGain.brk}换不到牌权，不值，先过，等换个牌型${boomHoldText ? `。${boomHoldText}` : ''}`
        : allSplit ? `${samePrefix}这一手能压的牌都要拆炸弹/同花顺——不值，先过，等换个牌型`
        : anySplit ? `${samePrefix}这一手能压的跟法都要拆炸弹/准炸弹，有的还要动癞子——拆哪个都亏，先过，等换个牌型。但这不是死的：等对手快走完、或你需要抢回牌权的关键手，该开就开`
        : `${samePrefix}这手只有炸弹/同花顺压得住，眼下开它只是换一次牌权，通常不划算——先过。但这不是死的：等对手快走完、或你需要抢回牌权的关键手，该开就开`,
      story: n0.story, reasons: [head],
      altText: riskyTrio2 ? `${sameTrio ? `三个${rn(last.trio, lv)}同点压不住；` : ''}真要压只能${fmt(riskyTrio2.p, lv)}——拆炸还未必拿得到牌权，不值`
        : splitNoGain ? `真要压只能${fmt(splitNoGain.p, lv)}——拆${splitNoGain.brk}、手数${sngGain > 0 ? `还从 ${before} 涨到 ${splitNoGain.after}` : '没减'}，不值`
        : allSplit ? '硬拆一组炸弹换一次牌权，收不回来'
        : anySplit ? '硬要压只能拆炸弹/准炸弹（或动癞子凑对），不值'
        : '真要压只能用炸弹，代价太大' });
  }
  const best = usable[0];

  // ②' 大牌跟牌红线（2026-11-17，用户截图"王都没出，拆2炸弹夺狗屁牌权"）：
  //    能压对手这手的候选是王/级牌单张，而外面还有 ≥2 张没见的大牌能反压
  //    ——这一手大概率被压住：牌权照样丢，还白烧一张命根子。宁可不髟，
  //    等换个牌型再用它抢牌权。
  //    例外：对手快走完（≤4 张，口诀"五要管，六必治"）必须顶住；
  //    出完这手就上岸（winsNow）无脑出。
  if (!isFree && best.rest?.length > 0 && best.p.t === 'single'
      && best.p.cards.some(c => isJoker(c) || rankOf(c) === lv)
      /* fix36（2026-11-22）：阈值 ≥2 → ≥1——级牌单张的 beater 只有王，
       * 外面剩 1 个王也必被压（用户"外面还有1个王，为什么要出2没意义"）。 */
      && ((best.facts.find(f => f.k === 'unsafe') || {}).n ?? 0) >= 1
      && liveOppMin() > 4
      /* 2026-11-17 保护豁免：手里还握着更大的牌（王/级牌）时，这手被反压
       * 下一手也抢得回来——不该劝"不要"（用户截图：握双王该出级牌2顶 A）。 */
      && !protectedByHand(best.rest, best.p, lv)
      /* fix58-9e（2026-12-01，img8 复测）：级牌单张刚够压是本职用法（wildSave
       * duty 标记）——拿级牌顶大牌、逼对手动王，本来就是赚的交换（用户
       * "级牌2是可以有打有收的"），不按"白烧"劝不要。 */
      && !best.facts.some(f => f.k === 'wildSave' && f.duty)
      /* fix49-I（2026-11-27，用户截图"我 5 张：9999炸+级牌K，跟单5——这里
       * 毫不犹豫该出K啊，炸弹收尾"）：出完这手只剩一手且是整炸/同花顺
       * （after===1 且 rest 全硬）时，K 被压了下一手炸弹照样收回牌权收官
       * ——这正是"级牌开路、炸弹收尾"的标准残局打法，不许劝"不要"。 */
      && !(best.after === 1 && allHardRest(best.rest, lv))
      && !forceJokerWorth(best.p)) {
    const nbR = (best.facts.find(f => f.k === 'unsafe') || {}).n ?? 0;
    const n0 = narrate({ combo: null, facts: [{ k: 'bigRisky', n: nbR }],
      passHeadline: '这手先不要——大牌跟上去也会被压' });
    return pack({ combo: null, pass: true, window: null, yield: null, roles, myPower,
      text: `这手先不要——能压它的只有王/级牌，可外面还有 ${nbR} 张大牌没露面，跟上去多半被压住，还白烧一张抢牌权的本钱。等换个牌型再出手`,
      story: n0.story,
      reasons: [`外面还有 ${nbR} 张大牌能压${fmt(best.p, lv)}——跟上去多半被压住，不如不要`],
      altText: `真要压只能${fmt(best.p, lv)}，但外面大牌还多，压了也守不住牌权` });
  }

  // ② 喂牌窗口：接上面预先算好的 window
  //    助攻：差距 25 分内、代价 ≤1 手就喂；主攻：必须零代价（不为自己增加任何一手）才喂
  //    2026-11-17（用户配合原则）：手上全是硬牌（头游基本稳）的主攻也按助攻口径
  //    喂——帮对家拿二游（双上）比自己抢先冲更值。
  const winSoonHand = allHardRest(myHand, lv);
  if (window) {
    const wRule = scored.find(x => x.p === window.play);
    /* fix106（图8"对家只剩3张，我走小三张222帮他跑"）：对家剩 ≤3 张、
     * 打完就走完时，喂牌优先级高于自己少走一手——一个三张递过去他直接
     * 上游，值远超自己多花的那一手。放宽 cost 门槛，让这类窗口真正生效。 */
    const partnerFinish = partner && partner.left > 0 && partner.left <= 3;
    const gap = (roles.mine === 'lead' && !winSoonHand && !partnerFinish) ? 10 : 25;
    const maxCost = (roles.mine === 'lead' && !winSoonHand && !partnerFinish) ? 0 : 1;
    if (wRule && (best.s - wRule.s <= gap) && window.cost <= maxCost) {
      window.why = wRule.why.length ? wRule.why : window.reason;
      const nw = narrate({
        combo: window.play, after: wRule.after, facts: [...(wRule.facts || []), { k: 'feedPartner', n: partner.left, t: typeCn(window.play.t) }],
        runnerUp: best.p, runnerUpWhy: best.why[0] || '',
        altAfter: best.after, altBrk: best.brk, altBig: best.bigN, bigUsed: wRule.bigN,
        headline: `送对家一手（他剩 ${partner.left} 张）`,
      });
      return pack({
        combo: window.play, pass: false, window, yield: null, roles, myPower,
        text: `出${fmt(window.play, lv)}——${window.reason[0] || '搭档接得住'}`,
        story: nw.story,
        reasons: window.reason,
        altText: `不喂的话最优是${fmt(best.p, lv)}：${best.why[0] || '自己走得更顺'}`,
      });
    }
    window = null; // 窗口不够好，不用
  }

  // ④ 残局封杀：候选全被残局表禁掉（如对手剩 1 张、你手上只有单张能压）
  //    宁可不要，也别把牌权交出去送他走——过完之后轮到别人，你还能换个牌型。
  //    例外：对手只剩 1~2 张时不存在"宁可不要"——能压必须顶住，否则他接牌权直接走完。
  const oppMinNow = liveOppMin();
  /* 2026-11-18（fix27，用户实测"跟对5 推荐对10——拆了三10带对5，手数不降反增，
   * 而且对10 拿不到什么牌权"）：跟牌拆了结构、手数还不见好、外面又有 ≥3 张
   * 更大的同类能反压——这一手三头不占，建议不要，等换个牌型。
   * （对手快走完 ≤4 张时不适用：那时候顶住比什么都重要。） */
  /* 2026-11-18（fix27）：跟牌拆结构三头不占 → 建议不要。
   * 口径教训（强度回归实测）：对子的 nb 计数系统性高估（对子打分本就
   * 只对单张可信），阈值放到 ≥5 且限对子，避免"把能赢的跟牌劝成过牌"。
   * 强度基准（test-ai-strength 头对头）是这道规则的最终裁判。 */
  /* 2026-11-21（fix31，用户截图"跟三个4 建议拆顺子出三个8——不要损失不大"）：
   * 规则扩展到三张：跟三个4 手握三个8（拆顺子）gain=0、外面一堆更大的三头
   * 能反压——跟它只是白拆自己的结构，过牌几乎零损失。三张与对子同理：
   * 拆结构 + 手数不降 + 压不住 = 三头不占。（triple 没有 unsafe fact——
   * nb 现场用 unseenBeaterCount 补算。） */
  /* fix44-A（2026-11-24，用户截图"跟单8 出9 拆了三个9……没有单张不要就好了"）：
   * 规则再扩展到单张：跟单的最小候选是从对/三张里拆出来的
   * （pairBreakRisky fact），手数还不占便宜、外面 ≥2 门更大的单张能反压
   * ——同样是三头不占，建议不要。 */
  /* fix44-A（2026-11-24，用户截图"跟单8 出9 拆了三个9……没有单张不要就好了"）：
   * 规则扩展到单张：跟单的最小候选是从三张里拆出来的（pairBreakRisky + trio
   * 标记——收窄版只对"拆三张且亏手"才越过保护豁免），手数还不占便宜、
   * 外面 ≥2 门更大的单张能反压——同样是三头不占，建议不要。 */
  /* fix73：唯一合法的一手、且手数不亏时不算"三头不占"——空过是白送牌权
   * （probe-v58 S4：跟三个6 只有三个7 能压，777KK 拆出来的对K 自己走得掉）。 */
  if (!isFree && oppMinNow > 4 && best.gain <= 0
      && !best.facts.some(f => f.k === 'onlyFollow')
      && ((best.p.t === 'pair' || best.p.t === 'triple') && best.facts.some(f => f.k === 'structHit')
        || (best.p.t === 'single' && best.facts.some(f => f.k === 'pairBreakRisky' && (f.trio || best.gain < 0))))
    /* fix47-A（2026-11-26，用户"拆jjj是为了清牌不值"）：跟对拆三张、拆完
     * 亏手（孤牌更难走）或靠拆它才省一手（散牌重组的便宜，孤J还是留下来了
     * ——probe-v47 S2）时都不占，对手都还深（>5 张）不紧急。
     * fix49-G（2026-11-27，用户截图"为什么不出对j"）收窄：拆完手数不涨
     * （剩下的牌各有去处，gain=0）是便宜夺权，照常出，不许劝不要。 */
    || (!isFree && oppMinNow > 5 && (best.gain < 0 || best.gain === 1)
      && best.p.t === 'pair' && best.facts.some(f => f.k === 'pairFromTrioFollow'))
    /* fix49-A（2026-11-26，用户截图"手数 11 涨到 16 等于自己拆自己的牌——
     * 说实话这一手是亏的…却仍推荐它——简直胡说八道，压它的牌多了，
     * 放过去损失根本就不大，要敢于不要"）：跟牌"自认亏手"直接劝不要——
     * 手数涨 ≥3（up fact 里有真实账目）+ 拆了结构 + 桌上这手不大（≤K）
     * + 对手都还深（>6 张）。放过去只丢一次小牌权，等换个牌型账是净赚的。
     * fix51-K 收窄 2→3：小桌面拆炸跟三带二（涨 2 手）是用户认可的选择
     * （"可以考虑出KKK啊"），涨 5 手的纯亏手仍然拦。 */
    || (!isFree && oppMinNow > 6 && best.brk
      && best.facts.some(f => f.k === 'up' && f.after - f.before >= 3)
      && last && Math.max(...last.cards.map(c => ordOf(c, lv))) <= 13)
    /* fix55-A（2026-11-30，用户截图"手数从 7 涨到 11 还推荐——不可理喻，
    * 这个 bug 一直没修复，必须重视"）：跟牌亏手 ≥2 手的硬红线——up fact
    * 有实账、对手都还深（>4 张）、桌面是普通牌型（非炸/同花顺/天王）、
    * 不是出完上岸、也不是 fix51-K 认可的小桌面拆炸（bombBreakSmall）——
    * 一律劝不要。用户点名的死穴："为了获得所谓牌权牺牲很大代价——手数
    * 大增、拆了结构，而且没考虑左右手AI是不是有更大的牌可以压自己，
    * 真有必要压可以出炸弹或同花顺啊"。就算这一手暂时最大，别家还有
    * 炸/同花顺能反压；放过去只丢一次牌权，亏 4 手是净亏。 */
    || (!isFree && oppMinNow > 4
      && best.facts.some(f => f.k === 'up' && f.after - f.before >= 2)
      /* fix58-9d：级牌单张跟大牌（wildSave duty）不在此列——"亏手"是拆癞子
       * 结构的虚账，级牌有打有收是本职用法（用户 img8："级牌2是可以有打有收的"） */
      && !best.facts.some(f => f.k === 'wildSave' && f.duty)
      && !best.facts.some(f => f.k === 'finish' || f.k === 'bombBreakSmall')
      && last && ['bomb', 'saturn', 'tonghua'].indexOf(last.t) < 0)
    /* fix57-I（2026-12-01，用户截图"这里拆了对7走一张单牌7没什么意义吧"）：
     * 跟的是小单张（≤10）、对手都还深（>8）、手上没有不拆结构的单张能压
     * ——拆对/拆三张去跟一张小单，被反压了牌权照样丢、结构还回不来。
     * 不为压而压：这种手建议不要，等换个牌型。 */
    || (!isFree && oppMinNow > 8 && best.gain <= 0
      && best.p.t === 'single' && !!best.brk
      && last && last.t === 'single' && orderOfRank(last.rank ?? 0, lv) <= 10
      /* fix106（图9/10/11 用户"拿 5 获得牌权，再打 6 再用 5 压"）：王出完后
       * 级牌单张是全场最大单牌，拆结构拿它压小单是稳牌权——不是"为压而压"。 */
      && !best.facts.some(f => f.k === 'levelSingleTopControl' || f.k === 'topSingleControl')
      /* 王/级牌散张不算"代价更小的替代"——拿它跟小单是白烧（bigRisky 自有账） */
      && !top.some(q => q !== best.p && q.t === 'single' && (costCls.get(q) || 0) === 0
        && !q.cards.some(c => isJoker(c) || rankOf(c) === lv)))) {
    const nbF = best.facts.find(f => f.k === 'unsafe');
    const pbF = best.facts.find(f => f.k === 'pairBreakRisky');
    /* pair 沿用 unsafe fact（单张/对子的 nb 口径精确）；triple 的"反压"是
     * "外面还能组出更大的三头"——按点数数：某点数未见 ≥3 张即可能成三头。
     * （unseenBeaterCount 的 bigger 只数级牌+王，对三头完全不适用。）
     * fix44-A：单张走 pairBreakRisky 时按"外面每张更大的单牌"精确数——
     * unseenBeaterCount 对小单张只数级牌/王，会漏掉 K/A/2 这些天热的反压。 */
    let nbS;
    if (nbF) nbS = nbF.n;
    else if (best.p.t === 'single' && pbF) {
      const baseOrd = orderOfRank(rankVal(best.p, lv), lv);
      nbS = 0;
      for (let rr = 3; rr <= 15; rr++) {
        if (orderOfRank(rr, lv) <= baseOrd) continue;
        if (outsideNatOf(rr) >= 1) nbS++;
      }
      if (baseOrd < 18 && outsideCount(seen, 18, lv, myHand.filter(c => isJoker(c) && suitOf(c) === 5).length) >= 1) nbS++;
      if (baseOrd < 17 && outsideCount(seen, 17, lv, myHand.filter(c => isJoker(c) && suitOf(c) === 4).length) >= 1) nbS++;
    } else {
      const baseOrd = orderOfRank(best.p.rank, lv);
      nbS = 0;
      for (let rr = 3; rr <= 15; rr++) {
        const o = orderOfRank(rr, lv);
        if (o <= baseOrd) continue;
        const mine = myHand.filter(c => !isJoker(c) && !isWildCard(c, lv) && rankOf(c) === rr).length;
        const out = seen.reduce((acc, cnt, c) => acc + (cnt && !isJoker(c) && rankOf(c) === rr ? 1 : 0), 0);
        if (Math.max(0, 8 - mine - out) >= 3) nbS++;
      }
    }
    /* fix50-C（2026-11-27，用户截图"这里为什么不考虑出Q-没拆什么结构"）：
     * 劝"不要"时要把最省的跟法点名——不然玩家看到的候选里没有它，
     * 就成了"没考虑"。从 keep-able 的普通跟法里挑手数最少（同手数挑张数
     * 最少）的，把它的打分理由原文亮出来——它为什么不值，让玩家自己看。 */
    const cfCands = scored.filter(x => TIER(x.p) === 0 && x.p !== best.p)
      .sort((a, b) => (a.p.cards.length - b.p.cards.length)
        || ((a.p.rank ?? 0) - (b.p.rank ?? 0)) || (a.after - b.after));
    /* fix50-C：最省跟法要进 story（提示区编号行），不能只躺在 pack.text 里。
     * 它自己的拆结构账（brk）也要带上——"为什么不考虑出对6"的完整回答
     * = "要拆顺子 + 外面还有几门能压它"。 */
    const cfTxt = (cf) => {
      const brkBit = cf.brk ? `它要把手上的${cf.brk}拆开` : '';
      const whyBit = cf.why[cf.why.length - 1] || '不占便宜';
      return `最省的跟法是${fmt(cf.p, lv)}${brkBit ? `——${brkBit}` : ''}${brkBit && whyBit ? '；' : ''}${brkBit ? whyBit : `——${whyBit}`}`;
    };
    const cheapFact = cfCands.length ? [{ k: 'cheapFollow', text: cfTxt(cfCands[0]) }] : [];
    const cheapNote = cfCands.length ? ` ${cfTxt(cfCands[0])}` : '';
    /* fix57-G（2026-12-01，用户截图"哪里拆了结构啊，就是最佳组牌啊"）：pass
     * 标题按事实说话——最省跟法真的拆结构才说"拆结构去压不划算"；它本来就是
     * 现成散对/散张时说"可打可不打"，别把没拆的手安上拆结构的罪名。 */
    const bestBreaks = !!(best.brk
      || best.facts.some(f => f.k === 'structHit' || f.k === 'pairBreakRisky' || f.k === 'pairFromTrioFollow'));
    /* fix106（图6 用户"这里不是压不过左手AI，而是不要去压对家AI"）：对家领牌时
     * 归因必须是"不该压对家"（配合），不能张冠李戴成"压不过某家 AI"——
     * 后一种读起来像想压但实力不够，与事实相反（明明能拆555拿对5压）。 */
    const passSeatFact = lastPlayer === partnerSeat
      ? { k: 'yieldPartner' }
      : { k: 'thirdSeat', seat: liveOppNear().seat };
    const n0 = narrate({ combo: null, facts: [passSeatFact, ...cheapFact],
      passHeadline: bestBreaks ? '这手先不要——拆结构去压不划算' : '这手可打可不打——压了多半守不住，先不要' });
    /* fix47-A：拆的是什么要说清楚——pairFromTrioFollow 时 brk 没填，
     * 从 fact 里把"三个X"补出来，别让文案只剩一个笼统的"结构"。 */
    const ptf = best.facts.find(f => f.k === 'pairFromTrioFollow');
    const brkTxt = best.brk || (ptf ? `三个${rn(ptf.rank, lv)}` : '结构');
    /* fix49-A：亏手要报实数——up fact 里存着 before/after 真账 */
    const upF3 = best.facts.find(f => f.k === 'up');
    const lossTxt = upF3 && upF3.after > upF3.before
      ? `出完手数还要从 ${upF3.before} 涨到 ${upF3.after}`
      : '出完手数一点没少';
    /* fix50-B（2026-11-27，用户截图"怎么算的没给出来"）：反压的账要说门数——
     * 顺子 10~A 是最大顺子、三带二点数到顶时，同型反压本来就少，此时劝
     * "不要"的理由不是"被压"，是"亏手+放过去损失很小"，文案要分开说。 */
    const pressTxt = nbS >= 2
      ? `外面还有 ${nbS} 个更大的同类能反压——三头都不占`
      : '这手就算拿住也多半守不住下一轮';
    const brkBit = bestBreaks && brkTxt !== '结构' ? `但它要把手上的${brkTxt}拆开、` : '';
    return pack({ combo: null, pass: true, window: null, yield: null, roles, myPower,
      headline: n0.headline,
      text: `能压这手的是${fmt(best.p, lv)}，${brkBit}${lossTxt}，${pressTxt}。桌上这手不大，放过去只丢一次小牌权——这种手要敢于不要，等换个牌型。${cheapNote}`,
      story: n0.story,
      reasons: ['拆结构 + 手数不降 + 放过去损失很小——这手不占'],
      altText: `硬要压只能拆${brkTxt}出${fmt(best.p, lv)}，不值` });
  }
  /* fix90（2026-12-13）：**压对家硬牌是硬规则，必须排在所有"软账"早退之前**。
   * 旧顺序是 ②「best.s < -120 → 这手不能出」在 ④ 之前，于是"对家领大顺子、
   * 我只有一手能压、压了还涨手数"这种局面走进 ②，理由取的是候选自己的最后一句
   * 加分理由（G5「这是唯一压得住的一手…不出就是白送牌权」）——**推荐"不要"，
   * 理由却在劝你出**，玩家看到的就是自相矛盾。硬规则先判，软账只负责剩下的人。 */
  if (!isFree && lastPlayer === partnerSeat && liveOppMin() > 4
      && isPartnerHardPlay(last, lv) && best.s < 400) {
    const n0 = narrate({ combo: null, facts: [{ k: 'yieldPartner' }], passHeadline: '对家这手是他的硬牌，别压' });
    return pack({ combo: null, pass: true, window: null, yield: null, roles, myPower,
      text: whyNotBeatPartner(last, lv),
      story: n0.story,
      reasons: [whyNotBeatPartner(last, lv)],
      altText: `你能压，但压的是自己人最硬的牌——让这手过去` });
  }
  if (!isFree && best.s < -120 && oppMinNow > 2) {
    /* fix63-E3：重罚候选被"这手不能出"早退通道接住时，最省跟法的叙事
     * 不能丢——玩家仍要看到"为什么不选那张最小的"（probe-v50 S3）。 */
    const cfE = scored.filter(x => TIER(x.p) === 0 && x.p !== best.p && x.p.cards.length <= 2)
      .sort((a, b) => (a.p.cards.length - b.p.cards.length)
        || ((a.p.rank ?? 0) - (b.p.rank ?? 0)) || (a.after - b.after));
    const earlyFacts = [{ k: 'thirdSeat', seat: liveOppNear().seat }];
    if (cfE.length) {
      const c0 = cfE[0];
      earlyFacts.push({ k: 'cheapFollow',
        text: `最省的跟法是${fmt(c0.p, lv)}${c0.brk ? `——它要把手上的${c0.brk}拆开` : `——${c0.why[c0.why.length - 1] || '不占便宜'}`}` });
    }
    const n0 = narrate({ combo: null, facts: earlyFacts, passHeadline: '这手先不要，等换个牌型' });
    /* fix90：候选的"最后一句理由"可能是**加分**理由（G5 onlyFollow：「这是唯一
     * 压得住的一手…不出就是白送牌权」）——拿它当"不要"的理由就是自己打自己。
     * 劝不要只认出牌方向的负面陈述；一条都没剩下时给一句真话兜底，不硬凑。 */
    /* fix99（图2）：同类残留——末句是 gangbanRare/paybackBigPair 这类**加分句**
     * （本局："钢板是全场最罕见的型……整组走大概率直接拿牌权"），拼进早退文案
     * 就成了"这手不能出——因为出它很好"。fix90 只滤了两句；这里把整类加分语气
     * 滤掉，只剩罚分/中性句可用。 */
    const GAIN_WHY = /账划算|赚得回来|拿回牌权|大概率直接拿牌权|大概率拿牌权|最罕见|一手牌走得掉|好棋|能自己拿回/;
    const negWhy = best.why.filter(w => !/唯一压得住|白送牌权/.test(w) && !GAIN_WHY.test(w));
    const passWhy = negWhy.length ? negWhy[negWhy.length - 1].replace(/^这一手/, '')
      : '这手出了也守不住下一轮，压了等于把牌权再送回去';
    return pack({ combo: null, pass: true, window: null, yield: null, roles, myPower,
      text: `这手不能出——${passWhy}。宁可不要，等下一轮换个牌型`,
      story: n0.story,
      reasons: [passWhy],
      altText: `勉强能出${fmt(best.p, lv)}，但这手是给对手递刀` });
  }

  // ③ 搭档快走完时，能过就过，给他留位置
  //    （主攻时只在搭档剩 1~2 张才让——那时候让位就是赢，否则自己走完更重要）
  const partnerGap = roles.mine === 'lead' ? 2 : 3;
  const pLeft135 = counts[partnerSeat] ?? (partner?.left ?? 27);
  /* fix135（2026-12-31，用户"把对8拆了打没价值也拿不到牌权，不要让对家走就好了"）：
   * 对家剩 ≤2 张、我拆现成整组（对子/顺子/三张等）去跟单张，而这张单张外面还有
   * 牌能压（unseenBeaterCount>0）——等于白拆整组换一次不占优的牌权，还挡在对家
   * 前面，无论软账分数多高都让位给对家。仅两种例外：出完这手自己直接走完，或
   * 对手 ≤4 张必须抢牌权拦人。 */
  const wasteBreakFollow = !isFree && lastPlayer !== partnerSeat
    && pLeft135 > 0 && pLeft135 <= 2
    && !!(best.brk || (best.facts || []).some(f =>
      ['structHit', 'pairBreakRisky', 'pairFromTrioFollow', 'assetTear'].includes(f.k)))
    && best.p.t === 'single' && best.p.cards.length === 1
    && unseenBeaterCount(best.p, myHand, seen, lv) > 0
    && best.p.cards.length !== myHand.length
    && liveOppMin() > 4;
  if (!isFree && lastPlayer !== partnerSeat && pLeft135 > 0
      && pLeft135 <= partnerGap && (best.s < 15 || wasteBreakFollow)) {
    const wasteReason = wasteBreakFollow
      ? `对家只剩 ${pLeft135} 张，出${fmt(best.p, lv)}要拆掉手上的${best.brk || '整组'}、外面还有 ${unseenBeaterCount(best.p, myHand, seen, lv)} 张单牌能压它——白拆整组拿不到牌权，还挡在对家前面，让对家顺着走更值`
      : '';
    const n0 = narrate({ combo: null,
      facts: [{ k: 'yieldPartner', ...(wasteReason ? { reason: wasteReason } : {}) }],
      passHeadline: `让对家上手（他剩 ${pLeft135} 张）` });
    return pack({ combo: null, pass: true, window: null, yield: null, roles, myPower,
      text: wasteReason || `搭档只剩 ${pLeft135} 张，这手没有非出不可的理由，过——把位置留给他上手`,
      story: n0.story,
      reasons: [wasteReason || '搭档快走完了', '省下的牌留给后面挡对手'],
      altText: `勉强能出${fmt(best.p, lv)}，但会拆整组又挡搭档` });
  }

  // ④ 压搭档的检查
  if (!isFree && lastPlayer === partnerSeat) {
    /* fix58-C（2026-12-01，用户截图"右手AI只剩三张，如果右手AI出对A，那么
     * 就该把222拆了，用对2抢牌权"）：对手濒临走完（≤4张）时，"慎接对家牌"
     * 整体翻转——这一手抢到牌权就是拦人，对家已走完更没有"挡自家路"一说；
     * 下去再让，对手压了这一手就可能直接跑。 */
    const oppRush = liveOppMin() <= 4;
    if (!oppRush) {
      /* fix58-11（2026-12-01，用户截图"定位助攻了为什么这手压对家啊"）：
       * 对家领的牌不缺这一手——用王/炸/同花顺这类终结资产压对家＝把最贵的
       * 资源打在自家牌权上。对手还深（>4张）时一律不干，让牌权留在对家手里。 */
      const endAsset = ['bomb', 'tonghua', 'saturn'].includes(best.p.t)
        || (best.p.t === 'single' && best.p.cards.some(c => isJoker(c)));
      if (endAsset && (counts[partnerSeat] ?? 27) > 0) {
        const nE = narrate({ combo: null, facts: [{ k: 'yieldPartner' }],
          passHeadline: "对家的牌不用烧王/炸去压" });
        return pack({ combo: null, pass: true, window: null, yield: null, roles, myPower,
          text: '对家的牌权本来就是他家的——王/炸/同花顺这类终结资产留着压对手、收官用，不烧在自己人身上',
          story: nE.story,
          reasons: ['不烧王/炸压对家：终结资产留给对手'],
          altText: `你能压，但没必要动用王/炸——让这手过去` });
      }
    }
    const y = shouldYield({
      myHand, myPlay: { cards: best.p.cards, breaks: best.brk }, partner, mem,
      lastCombo: last, seatOfLast: lastPlayer, partnerSeat, mySeat,
      myRole: roles.mine,
      oppMinLeft: liveOppMin(),   // fix58-C：对手濒临走完时让牌逻辑翻转
    });
    /* fix131（2026-12-29，用户"打J没必要啊，你自己也矛盾了，拆了钢板，
     * 让对家继续走单牌就好啊"）：对家只剩 ≤3 张正在推进、我方压牌又要拆
     * 钢板/三连对/同花顺/炸这类整组资产时，soft 让牌不能被 best.s >= 30 的
     * 软账顶掉——拆整组去抢对家的牌权本来就不是账能抵消的。仅两种例外：
     * 出完这手自己直接走完（winsNow），或对手 ≤4 张必须抢牌权拦人。 */
    const partnerRush = partner && partner.aboutToWin && (partner.left ?? 99) <= 3;
    const wholeBreak = /钢板|三连对|同花顺|炸|天王/.test(best.brk || '')
      || (best.facts || []).some(f => f.k === 'keepLiandui' || f.k === 'keepTonghua' || f.k === 'assetTear');
    const winsNow4 = best.p.cards.length === myHand.length;
    if (y.yield && (best.s < 30
        || (partnerRush && wholeBreak && !winsNow4 && liveOppMin() > 4))) {
      const passable = myHand.length && true;
      const n0 = narrate({ combo: null, facts: [{ k: 'yieldPartner' }], passHeadline: '对家的牌不压，牌权留给他' });
      return pack({ combo: null, pass: passable, window: null, yield: y, roles, myPower,
        text: y.text, story: n0.story, reasons: [y.text],
        altText: passable ? '' : `必须出${fmt(best.p, lv)}` });
    }
  }

  const reasons = best.why.slice(0, 3);
  if (!reasons.length) reasons.push('这手走完我手上的牌还整，后面好收');
  const nb = isFree ? 0 : unseenBeaterCount(best.p, myHand, seen, lv);
  const nBest = narrate({
    combo: best.p, after: best.after, facts: best.facts, beaterCount: nb,
    runnerUp: usable[1] ? usable[1].p : null, runnerUpWhy: usable[1] ? (usable[1].why[0] || '') : '',
    altAfter: usable[1] ? usable[1].after : undefined,
    altBrk: usable[1] ? usable[1].brk : undefined,
    altBig: usable[1] ? usable[1].bigN : undefined,
    ledger: ledgerOf(best),
    altLedger: ledgerOf(usable[1]),
    bigUsed: best.bigN,
    brk: best.brk,   // fix28：选中这手自己也拆了结构时，备选的"拆结构"理由不能再说
  });
  return pack({
    combo: best.p, pass: false, window: null, yield: null, roles, myPower,
    text: `出${fmt(best.p, lv)}——${reasons.join('；')}`,
    story: nBest.story,
    headline: nBest.headline,
    beaterCount: nb,
    reasons,
    altText: usable[1] ? `另一个选择是${fmt(usable[1].p, lv)}：${usable[1].why[0] || '差别不大，两种都能打'}` : '',
    alternatives: usable.slice(1, 3).map(x => ({ combo: x.p, why: x.why[0] || '' })),
  });
}

/** 对手剩 n 张时的一句话指令（来自残局表，1~10 张） */
function ruleText(n) {
  const r = endgameRule(n);
  if (!r) return '出大牌压死，别给小牌让他顺走';
  return r.why;
}

export { recapAsset };   // fix57-D：test/probe-v57.mjs 验证"炸弹口径"
