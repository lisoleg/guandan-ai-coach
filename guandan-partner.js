/**
 * guandan-partner.js —— 搭档心法引擎（Give-Your-Partner-the-Win Engine）
 * ====================================================================
 * 定位：不追求 AI 棋力最强，追求"让搭档赢得爽，且不露痕迹"。
 *
 * 三层目标（从低到高）：
 *   L1 有牌权  —— 搭档能连续主导
 *   L2 有高光  —— 搭档用大牌/炸弹收尾，拿到头游
 *   L3 有掌控感 —— 搭档觉得是自己在指挥节奏
 *   L4 不露痕迹 —— 对手看不出在喂，搭档不觉得在让
 *
 * 核心心法：不是"我不打"，而是"把局面推到他不得不出手、一出手就赢的那个点上"。
 *   技术上叫「构造可接窗口」：我出的牌型，正好是他手里最强的那个型。
 *
 * 依赖：guandan-core.js（legalPlays / canBeat / comboRankValue / enumerateCombos ...）
 *       guandan-teach.js（minHands / rn）
 */

import {
  legalPlays, canBeat, comboRankValue, comboText,
  RANK_LOW, RANK_HIGH,
} from './guandan-core.js';
import { minHands, rn as rnRaw } from './guandan-teach.js';
import { isPartnerHardPlay } from './coach/tactics.js';
const rn = (r, lv) => "" + (rnRaw(r, lv) || String(r ?? ""));

/* ══════════════════════════════════════════════════════════════
 * §1  参数：全部可调，真人数据回来后必须重新标定
 * ══════════════════════════════════════════════════════════════ */
export const TUNE = Object.freeze({
  // 角色判定
  TAKE_MIN: 2,            // 近 N 手中主动接牌 ≥ 此值 → 主攻
  WINDOW_LOOKBACK: 4,     // 看搭档最近几手判断画像
  // 体感分权重
  POWER_W: 30,            // 牌权次数得分上限
  HIGHLIGHT_W: 25,        // 高光时刻得分上限
  YIELD_W: 20,            // 正确让牌得分上限
  STEAL_PENALTY: 18,      // 抢搭档头游，每次扣
  OVERFEED_PENALTY: 12,   // 喂得过明显，每次扣
  // 阈值
  ABOUT_TO_WIN: 2,        // 剩余 ≤ 此值视为"快走完了"
  LOW_COST_GAP: 1,        // 手数差 ≤ 此值算"不心疼"
  OBVIOUS_THRESHOLD: 3,   // 连续喂这么多次就太明显了
});

/** 牌型 → 中文（短），用于话术 */
const SHAPE_CN = {
  single: '单张', pair: '对子', triple: '三条', trio2: '三带二',
  shunzi: '顺子', liandui: '连对', gangban: '钢板',
  tonghua: '同花顺', bomb: '炸弹', saturn: '四大天王',
};
export const shapeCn = (t) => SHAPE_CN[t] || '牌';
const comboTextSafe = (c, lv) => {
  if (!c) return "牌";
  if (c.cards && c.cards.length) return comboText(c, lv);
  const r = c.lenRank ?? c.rank ?? c.high ?? c.trio;
  if (r == null) return shapeCn(c.t);
  return c.t === 'bomb' ? `${c.len || ''}张${rn(r, lv)}炸弹` : `${shapeCn(c.t)}${rn(r, lv)}`;
};


/* ══════════════════════════════════════════════════════════════
 * §2  搭档画像：不记他有什么牌，判断他"想干什么"
 * ══════════════════════════════════════════════════════════════ */

/**
 * @param {object} mem  记忆体（普通人的记忆，见下文 createMemory）
 * @param {object} log  对局日志（见 guandan-log.js），需支持 log.partnerPlays()
 * @param {number} partnerSeat
 */
export function readPartner(mem, log, partnerSeat) {
  const recent = log.partnerPlays(partnerSeat).slice(-TUNE.WINDOW_LOOKBACK);

  // "主动接牌"：不是被迫跟（上家出的是自己不得不压），而是自愿上手
  const voluntary = recent.filter(p => p.voluntary);
  const took = voluntary.length;

  // 他惯用的牌型 → 我构造窗口时优先出这个型
  const shapeCount = new Map();
  for (const p of voluntary) {
    const t = p.combo?.t;
    if (t) shapeCount.set(t, (shapeCount.get(t) || 0) + 1);
  }
  let strongShape = 'pair';
  let bestN = 0;
  for (const [t, n] of shapeCount) if (n > bestN) { bestN = n; strongShape = t; }

  // 他出过的大牌上限：用来判断"什么牌他接得住"
  const biggest = voluntary.reduce((mx, p) => {
    const v = comboRankValue(p.combo, mem.level);
    return v > mx.v ? { v, combo: p.combo } : mx;
  }, { v: -1, combo: null });

  const left = mem.countOf(partnerSeat);
  const role = took >= TUNE.TAKE_MIN ? 'lead' : (took === 0 && recent.length >= 2 ? 'support' : 'unknown');

  return {
    seat: partnerSeat,
    role,                                   // lead=主攻 / support=助攻 / unknown
    strongShape,                            // 他惯用的强型
    biggest: biggest.combo,                 // 他出过的最大一手
    biggestValue: biggest.v,
    left,
    wantsPower: role === 'lead' && left > TUNE.ABOUT_TO_WIN,
    aboutToWin: left <= TUNE.ABOUT_TO_WIN && left > 0,
    finished: left === 0,
    sampleSize: recent.length,
    // 置信度：样本太少时不要乱猜，话术要降级
    confidence: recent.length >= 3 ? 'high' : recent.length >= 1 ? 'medium' : 'low',
  };
}

/* ══════════════════════════════════════════════════════════════
 * §3  喂牌决策：三种模式
 * ══════════════════════════════════════════════════════════════ */

/**
 * @returns {{mode:'assist'|'guard'|'normal', rules:string[], why:string}}
 */
export function feedPlan(myHand, partner, mem, lastCombo) {
  if (!partner || partner.confidence === 'low') {
    return { mode: 'normal', rules: [], why: '还没摸清搭档的打法，先按自己的牌正常打' };
  }

  // 他快走完了：我全守，能压也不压，只把对手的牌按死
  if (partner.aboutToWin) {
    return {
      mode: 'guard',
      rules: [
        '他自己能走的一律不压，包括我手上有大牌的时候',
        '只有对手出牌、且我压完他还能接，我才压',
        '绝不领出他接不住的大牌',
      ],
      why: `搭档只剩 ${partner.left} 张，现在的任务是挡住对手，不是抢牌权`,
    };
  }

  // 他是主攻：我挡对手 + 递弹药
  if (partner.role === 'lead') {
    return {
      mode: 'assist',
      rules: [
        `对手出牌我尽量压，压完立刻出${shapeCn(partner.strongShape)}递给他`,
        `主动领出时用${shapeCn(partner.strongShape)}，这是他惯用、接得最舒服的型`,
        '我手里的炸弹先留着，等他快走完时用来挡对手',
      ],
      why: `搭档在主导（近几手主动上手 ${partner.sampleSize} 次里多次），我转助攻更有利`,
    };
  }

  // 他是助攻：我该主攻，但要给他留接手的机会
  return {
    mode: 'normal',
    rules: ['我正常推进，但领出时优先选他也能接的牌型', '他出小牌求接时我立刻上手'],
    why: '搭档在让牌，说明他想让我打，我接过来推进',
  };
}

/* ══════════════════════════════════════════════════════════════
 * §4  构造可接窗口：核心算法
 *     找一手"我出得起、搭档接得住、我还不心疼"的牌
 * ══════════════════════════════════════════════════════════════ */

/**
 * @param {number[]} myHand      我的手牌（数字 ID）
 * @param {object}  partner     readPartner 的结果
 * @param {object}  mem         记忆体
 * @param {object|null} lastCombo 当前需要跟的牌，null = 我领出
 * @param {number[]} myHandFull 我的完整手牌（算拆牌代价用，默认同 myHand）
 * @returns {{play:object, score:number, reason:string[]}|null}
 */
export function buildWindow(myHand, partner, mem, lastCombo, myHandFull = myHand) {
  if (!partner) return null;

  const legal = legalPlays(myHand, lastCombo, mem.level);
  if (!legal.length) return null;

  const before = minHands(myHandFull, mem.level);
  let scored = [];

  for (const play of legal) {
    if (play.t === 'saturn') continue;            // 天王炸不拿来递牌
    const isBoom = play.t === 'bomb' || play.t === 'tonghua' || play.t === 'saturn';
    const rest = removeCards(myHandFull, play.cards);
    const after = minHands(rest, mem.level);
    const cost = after - before;                   // 这手让我多走几手（0=不亏）
    const breaks = detectBreak(myHandFull, play, mem.level);

    let s = 0;
    const why = [];

    // ① 型对上了：他惯用这个型
    if (play.t === partner.strongShape) {
      s += 40;
      why.push(`出的是${shapeCn(play.t)}，搭档惯用这个型，他接得最顺`);
    }

    /* fix106（图8 用户"观察到对家只有3张了，可能刚好是剩下一个3张，我走小
     * 三张222帮他跑"）：搭档只剩 3 张时，他手上最可能就是一手三张（或刚好
     * 压得住的三张/三带二）——我领一手小三张，他直接一手接走。这是"送他
     * 跑"的高概率窗口，不能只按他历史惯用型/出过的大牌算。 */
    if (partner.left <= 3 && (play.t === 'triple' || play.t === 'trio2')) {
      /* 小三张优先：三张点数越小越可能是他压得住的（大三张反而压不住） */
      const trioR = play.t === 'trio2' ? play.trio : play.rank;
      s += 50 - (trioR === mem.level ? 8 : 0);
      why.push(`搭档只剩 ${partner.left} 张——很可能正好是一手三张，出${shapeCn(play.t)}他一手就能接走`);
    }

    // ② 他接得住：我见过他出过更大的同型牌
    if (partner.biggest && canBeat(partner.biggest, play, mem.level)) {
      s += 25;
      why.push(`他出过${comboTextSafe(partner.biggest, mem.level)}，这手他压得住`);
    } else if (partner.strongShape === 'single' && play.t === 'single') {
      s += 10;
      why.push('单张他总有办法接');
    }

    // ③ 我不心疼：不拆东西、不多走手数
    if (cost <= 0) {
      s += 20;
      why.push('这手不拆我自己的牌，走完手数没变多');
    } else if (cost <= TUNE.LOW_COST_GAP) {
      s += 8;
      why.push(`只多走 ${cost} 手，代价能接受`);
    } else {
      s -= cost * 12;
    }

    // ④ 拆东西重罚：递牌把手上的结构拆散，牌力掉得比收益多
    if (breaks) {
      s -= 22;
      why.push(`但要拆掉${breaks}，后面只能当散牌一张张走`);
    }

    // ⑤ 炸弹只在他快走完、且要挡对手时才递
    if (isBoom) {
      // 主动拆炸递牌永远是亏的：搭档快走完时炸弹用来挡对手，不是用来递
      s -= 200;
      why.push('炸弹不是递牌工具，留着挡对手');
    }

    // ⑥ 太小反而不好：他接是接得住，但等于没帮他省手数
    if (lastCombo && play.t === lastCombo.t && cost > 0) {
      s -= 10;
    }

    scored.push({ play, score: s, cost, breaks, why, isBoom });
  }

  // 拆炸的候选直接剔除（不是扣分，是不允许）
  scored = scored.filter(x => !x.isBoom);
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (!best || best.score < 30) return null;      // 没有好窗口，别硬凑

  return {
    play: best.play,
    score: best.score,
    cost: best.cost,
    breaks: best.breaks,
    reason: best.why,
    beatsAllSeen: (() => {          // 我看到的牌里，有没有人出过更大的同型
      let mx = null;
      for (const h of (mem.history || [])) {
        if (sameType(h.combo, best.play) && canBeat(h.combo, best.play, mem.level) && (!mx || canBeat(h.combo, mx, mem.level))) mx = h.combo;
      }
      return !mx;
    })(),
    alternatives: scored.slice(1, 3).map(x => ({ play: x.play, score: x.score, why: x.why })),
  };
}

/* ══════════════════════════════════════════════════════════════
 * §5  让牌：什么时候"能压但不压"
 * ══════════════════════════════════════════════════════════════ */

/**
 * @param {object} ctx
 *   myHand, myPlay(我考虑要出的这一手), partner, mem, lastCombo,
 *   partnerJustPlayed(上一手是不是搭档出的), seatOfLast(上一手谁出的)
 * @returns {{yield:boolean, level:'hard'|'soft'|'none', text:string}}
 */
export function shouldYield(ctx) {
  const { myPlay, partner, mem, lastCombo, seatOfLast, partnerSeat, mySeat } = ctx;
  if (!partner || !lastCombo) return { yield: false, level: 'none', text: '' };

  const isPartnerLead = seatOfLast === partnerSeat;

  // ① 搭档正在主导，我压他 → 最高级别的错
  if (isPartnerLead) {
    if (partner.finished) {
      /* fix58-C（2026-12-01，用户截图"右手AI只剩三张……就该把222拆了用对2
       * 抢牌权"）：对手濒临走完（≤4张）时不让——对家已头游，这一手抢到牌权
       * 就是拦人，让过去对手压了就可能直接跑。 */
      if ((ctx.oppMinLeft ?? 99) <= 4) return { yield: false, level: 'none', text: '' };
      return { yield: true, level: 'hard',
        text: `搭档已经走完了，这手不用管，出我自己的牌` };
    }
    // ①-a 搭档出的是他的硬牌（炸弹 / A以上大牌 / 他主动领出的路线）：
    //     一律不压。压自己人的炸弹和大牌，是把最贵的资源打在自己人身上。
    if (isPartnerHardPlay(lastCombo, mem.level)) {
      return { yield: true, level: 'hard',
        text: `搭档出的是${comboTextSafe(lastCombo, mem.level)}，这是他的硬牌/他的路线——压了就打断自家节奏，这手让过去` };
    }
    // 我压完还接不回来：只在自己要拆结构时才算错——
    // 2026-11-12（用户反馈"不能压对家太绝对了"）：对家出的是小牌（非硬牌）时，
    // 压过去我自己的牌也在推进，"暂时接不回来"不是问题——先把自己的牌走掉才是正经。
    // 只有"拆自己的结构去抢对家的小牌"才不值（结构毁了要花更多手数补回来）。
    const canReturn = canGetBack(ctx.myHand, myPlay, mem);
    if (myPlay.breaks) {
      /* fix105（img2，用户"拆炸弹和同花顺务必要非常小心谨慎-极其有必要才拆"）：
       * 旧文案笼统说"拆自己的结构"，拆真炸/同花顺这种终结资产也只说"不值"——
       * 玩家看不到"手数没减、还拿不到牌权"这笔账。这里按拆的是什么分档讲。 */
      const hard = /炸|同花顺|天王/.test(myPlay.breaks);
      return { yield: true, level: 'soft',
        text: hard
          ? `这手要拆${myPlay.breaks}去压对家的小牌——拆完手数没减、还拿不到牌权，${myPlay.breaks}留着收官或挡人更值，让他继续出`
          : `这手要拆${myPlay.breaks}去压对家的小牌——不值，让他继续出，我按自己的路线走` };
    }
    // ①-b 我是主攻、压完接得回来：该抢就抢（谁快谁打主，不是无条件让）
    /* fix39（2026-11-23，用户"对家的牌权就让对家收"）：对家快走完时，
     * "主攻该抢"必须让位——他剩 1~3 张，这一手本来就是他的收官路线，
     * 我压过去等于把自家的头游/二游让给对方。让位优先于抢牌权。 */
    if (partner.aboutToWin && (partner.left ?? 99) <= 3) {
      return { yield: true, level: 'soft',
        text: `搭档只剩 ${partner.left} 张，这手让给他收官——牌权留在他手里比我抢过来更值` };
    }
    if (ctx.myRole === 'lead' && canReturn) {
      return { yield: false, level: 'none',
        text: `你这把是主攻、压完还能接回来——牌权该抢回来，别为了照顾对家把自己拖慢` };
    }
    return { yield: false, level: 'none', text: '' };
  }

  // ①c 搭档领出、我能压且接得回：只有在"我出完能一轮收尾"时才值得抢
  if (isPartnerLead) {
    const restCnt = mySeat != null ? mem.countOf(mySeat) - myPlay.cards.length : 99;
    if (!myPlay.breaks && restCnt <= 2) {
      return { yield: false, level: 'none', text: '' };
    }
  }

  // ② 对手出牌，我压得住，但压完会把搭档的窗口封死
  if (partner.aboutToWin) {
    const after = comboRankValue(myPlay, mem.level);
    if (partner.biggestValue > after) {
      return { yield: true, level: 'soft',
        text: `我压了是${comboTextSafe(myPlay, mem.level)}，搭档接不住，等于替他把路堵了。让他自己收` };
    }
  }

  // ③ 我压完自己会散
  if (myPlay.breaks && partner.role === 'lead') {
    return { yield: true, level: 'soft',
      text: `这手要拆${myPlay.breaks}，拆完我自己也难走，还抢了搭档的节奏` };
  }

  return { yield: false, level: 'none', text: '' };
}

/** 我出完这手，手里还有没有能接回牌权的大牌 */
function canGetBack(myHand, play, mem) {
  const rest = removeCards(myHand, play.cards);
  const t = play.t;
  return legalPlays(rest, null, mem.level).some(p =>
    (p.t === t || p.t === 'bomb' || p.t === 'tonghua' || p.t === 'saturn') && canBeat(p, play, mem.level));
}
function sameType(a, b) { return a && b && a.t === b.t; }

/* ══════════════════════════════════════════════════════════════
 * §6  搭档体感分：产品最核心的差异化指标
 *     不评价"你打得好不好"，评价"搭档打得爽不爽"
 * ══════════════════════════════════════════════════════════════ */

/**
 * @param {object} log 对局日志
 * @param {number} mySeat
 * @param {number} partnerSeat
 * @param {object} mem 终局记忆体
 */
export function partnerFeelScore(log, mySeat, partnerSeat, mem) {
  const mine = log.myPlays(mySeat);
  const his = log.partnerPlays(partnerSeat);

  // ── 正向：搭档拿到多少次牌权
  let powerCount = 0;
  for (const p of his) if (p.voluntary) powerCount++;
  // 按"搭档主动上手占全场他出手的比例"计分，避免局数长短影响分数
  const powerRatio = his.length ? powerCount / his.length : 0;
  const powerScore = Math.round(TUNE.POWER_W * powerRatio);

  // ── 正向：高光时刻（用大牌/炸弹收尾、一把走完、拿到头游）
  let highlights = [];
  const lastOfHis = his[his.length - 1];
  if (lastOfHis && lastOfHis.cards.length >= 5) {
    highlights.push(`他用${comboTextSafe(lastOfHis.combo, mem.level)}收的尾，这手有面子`);
  }
  const bombUsed = his.filter(p => p.combo?.t === 'bomb' || p.combo?.t === 'tonghua').length;
  if (bombUsed > 0) highlights.push(`全场他用了 ${bombUsed} 次炸弹，节奏在他手里`);
  const rank = log.finishRank ? log.finishRank(partnerSeat) : null;
  if (rank === 1) highlights.push('他拿的头游');
  const highlightScore = Math.min(TUNE.HIGHLIGHT_W,
    (rank === 1 ? 12 : 0) + bombUsed * 6 + (lastOfHis && lastOfHis.cards.length >= 5 ? 7 : 0));

  // ── 正向：我正确让牌的次数
  /* fix129（2026-12-28，全码深扫）：旧版 missedYield 在两个循环里各数一遍——
   * 上面一行先数了一遍，下面一行又数一遍，missedYield 翻倍 → 结算页
   * "该让没让：N 次"虚报两倍、扣分明细同步虚报、yieldScore 分母被撑大。
   * 两个标记在同一循环里各数一次即可。 */
  let yieldCount = 0, missedYield = 0;
  for (const p of mine) { if (p.yielded) yieldCount++; if (p.missedYield) missedYield++; }
  const yieldable = yieldCount + missedYield;
  const yieldScore = Math.round(TUNE.YIELD_W * (yieldable ? yieldCount / yieldable : (yieldCount ? 1 : 0)));

  // ── 负向：我抢了他的头游 / 压了他的牌
  const steals = mine.filter(p => p.stolePartnerWin).length;
  const stealPenalty = steals * TUNE.STEAL_PENALTY;

  // ── 负向：喂得太明显（连续喂同一个型 ≥ 阈值）
  let overfeed = 0, run = 0;
  for (const p of mine) {
    if (p.fedPartner) { run++; if (run >= TUNE.OBVIOUS_THRESHOLD) overfeed++; }
    else run = 0;
  }
  const overfeedPenalty = overfeed * TUNE.OVERFEED_PENALTY;

  const total = Math.max(0, Math.min(100,
    Math.round(powerScore + highlightScore + yieldScore - stealPenalty - overfeedPenalty)));

  // ── 扣分明细：话术里逐条讲，这是教学价值所在
  const deductions = [];
  if (steals > 0) deductions.push({
    text: `有 ${steals} 次你把搭档快走完的牌压了，头游被你抢走`,
    fix: '他剩 1~2 张时，你能压也别压，除非压完他还能接',
  });
  if (overfeed > 0) deductions.push({
    text: `你连续喂了 ${TUNE.OBVIOUS_THRESHOLD} 手以上同一个牌型，对面看出来了`,
    fix: '喂两手就换一次正常出牌，别让对手有规律可循',
  });

  // ── 没做到的机会：本可以让没让
  const missed = missedYield;
  if (missed > 0) deductions.push({
    text: `有 ${missed} 次你本可以不压、让搭档继续主导`,
    fix: '先问一句"打完这手牌权在谁那"，再决定出不出',
  });

  return {
    total,
    grade: total >= 80 ? 'S' : total >= 65 ? 'A' : total >= 45 ? 'B' : 'C',
    breakdown: { powerScore, highlightScore, yieldScore, stealPenalty, overfeedPenalty },
    scoreDetail: `牌权 ${powerScore}/${TUNE.POWER_W}　高光 ${highlightScore}/${TUNE.HIGHLIGHT_W}　让牌 ${yieldScore}/${TUNE.YIELD_W}　抢风头 -${stealPenalty}　喂太明显 -${overfeedPenalty}`,
    stats: { powerCount, bombUsed, yieldCount, steals, missed },
    highlights,
    deductions,
    headline: feelHeadline(total, powerCount, steals, missed),
  };
}

function feelHeadline(total, power, steals, missed) {
  if (steals > 0) return `牌你赢了，但搭档没爽到——你抢了他 ${steals} 次风头。跟领导打，这比输更贵。`;
  if (missed > 0) return `搭档有机会上手，你没给他。他打得憋，是因为牌权一直攥在你手里。`;
  if (total >= 80) return `这局搭档拿了 ${power} 次牌权，节奏是他带的，你只做了该做的。这就是会打配合。`;
  if (power >= 4) return `搭档上手次数够，但他没打成什么大牌。下次试试把局面推到他必须用大牌收尾。`;
  return `你这局打得太"独"了。掼蛋是两个人打，你的任务有一半是让他有牌可出。`;
}

/* ══════════════════════════════════════════════════════════════
 * §7  人话生成器：所有对外文案都走这里
 *     硬规则：说牌名、说后果、说数量，禁止出现术语和数字代码
 * ══════════════════════════════════════════════════════════════ */

/**
 * 出牌建议的完整解释：为什么这么出 + 为什么你那手不好
 * @param {object} a
 *   best(推荐手), mine(用户手), partner, mem, myHand, lastCombo, seatOfLast
 */
export function explainPartnerMove(a) {
  const { best, mine, partner, mem, myHand, lastCombo, seatOfLast } = a;
  const L = mem.level;

  // ── 为什么推荐这手
  const why = [];
  if (best.reason) why.push(...best.reason);
  if (seatOfLast === partner?.seat) {
    why.unshift(`搭档刚出的${shapeCn(lastCombo.t)}${rn(lastCombo.lenRank ?? lastCombo.rank ?? lastCombo.high, L)}，我压了就是抢他的牌权，这手顺着他走`);
  }
  if (best.play && best.play.cards.length === mem.countOf(a.mySeat)) {
    why.length = 0;
    why.push('出完就赢了，别的都不用想');
  }
  if (!why.length) why.push('这手走完我手上的牌还整，后面好收');

  // ── 为什么你那手不好
  let mineCmt;
  if (!mine) {
    mineCmt = { level: 'ok', text: '这手不出是对的，把牌权留给搭档' };
  } else if (sameCards(mine.cards, best.play?.cards || [])) {
    mineCmt = { level: 'good', text: '你出的就是这手，判断对了' };
  } else {
    const cost = (mine.cost ?? 0) - (best.cost ?? 0);
    if (cost === 0) {
      mineCmt = {
        level: 'ok',
        text: `这手也能打，跟推荐的那手差不多。区别是：${tradeoff(mine, best, L)}`,
      };
    } else {
      const lines = [];
      if (mine.breaks) lines.push(`拆了${mine.breaks}，拆完它就没了，后面只能一张张走`);
      if (seatOfLast === partner?.seat) lines.push('压的是搭档的牌，牌权从他手里被你拿走了');
      if (cost >= 1) lines.push(`比最优多走 ${cost} 手，多的这几手就是留给对手的机会`);
      lines.push(`其实${comboTextSafe(best.play, L)}出去${best.beatsAllSeen ? '我看到的牌里没人压得过它' : '搭档有机会顺着接'}，牌权还在我们这边`);
      mineCmt = { level: cost >= 2 ? 'bad' : 'soft', text: lines.join('。') + '。' };
    }
  }

  return {
    bestText: best.play ? comboTextSafe(best.play, L) : '不出，让给搭档',
    why,
    mine: mineCmt,
    // 一句话版本：给"低干扰实时提示"用，手机上就显示这一行
    oneliner: oneLiner(best, mine, partner, mem, seatOfLast, L),
  };
}

function tradeoff(mine, best, L) {
  if (mine.cards?.length === 1 && best.play?.cards.length > 1)
    return '先走单张留整套，还是先把整套走掉，两种思路都成立';
  return `一手偏稳一手偏快，看你想不想赌对面没大牌`;
}

function oneLiner(best, mine, partner, mem, seatOfLast, L) {
  if (seatOfLast === partner?.seat && best.play)
    return `搭档在推进，出${comboTextSafe(best.play, L)}顺着他走，别抢牌权`;
  if (partner?.aboutToWin && best.play)
    return `搭档只剩 ${partner.left} 张，出${comboTextSafe(best.play, L)}让他接，你别急着出大牌`;
  if (best.play && best.reason?.length)
    return `出${comboTextSafe(best.play, L)}：${best.reason[0]}`;
  return '这手让给搭档，他的牌比我值钱';
}

/* ══════════════════════════════════════════════════════════════
 * §8  内部工具
 * ══════════════════════════════════════════════════════════════ */
function removeCards(hand, cards) {
  const out = [...hand];
  for (const c of cards) { const i = out.indexOf(c); if (i >= 0) out.splice(i, 1); }
  return out;
}

function sameCards(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  const sa = [...a].sort((x, y) => x - y), sb = [...b].sort((x, y) => x - y);
  return sa.every((v, i) => v === sb[i]);
}

/** 这手拆掉了什么结构（对子/三条/顺子/炸弹） */
function detectBreak(hand, play, level) {
  const g = new Map();
  for (const c of hand) {
    const r = rankOfSafe(c);
    g.set(r, (g.get(r) || 0) + 1);
  }
  // 只看同点的：出牌后该点数从 ≥2 掉到 <2，就是拆了对/三/炸
  const playedRanks = new Set(play.cards.map(rankOfSafe));
  for (const r of playedRanks) {
    const had = g.get(r) || 0;
    const leftInPlay = play.cards.filter(c => rankOfSafe(c) === r).length;
    const remain = had - leftInPlay;
    if (had >= 4 && remain < 4) return `${had}张${rn(r, level)}的炸弹`;
    if (had === 3 && remain === 0) return `三个${rn(r, level)}`;
    if (had === 2 && remain === 0) return `对${rn(r, level)}`;
  }
  return null;
}

// 本文件不重复实现 rankOf，用 core 的；这里做一层兜底防止 ID 体系不一致
import { rankOf as coreRankOf, isJoker as coreIsJoker, suitOf as coreSuitOf } from './guandan-core.js';
/* 关键：王的 rankOf 会落回 15（大/小王编码在 rank 段之外），直接当 rank 用会
 * ① 让"级牌/2 剩几张"被王污染 ② 让 leftOf(16)/leftOf(17) 永远查不到王 → 恒显 4/4。
 * 这里把王映射到 16（小王）/17（大王），与 leftOf 的 total 口径对齐 */
function rankOfSafe(c) {
  try {
    if (coreIsJoker(c)) return coreSuitOf(c) === 5 ? 17 : 16;
    return coreRankOf(c);
  } catch { return c; }
}

/* ══════════════════════════════════════════════════════════════
 * §9  记忆体：一个"记牌记到位的普通人"能记住的 7 样东西
 *     ——教学的前提：AI 知道的不能比用户多，否则解释无法服人
 * ══════════════════════════════════════════════════════════════ */
export function createMemory(level, mySeat, myHand) {
  const seen = new Map();          // rank → 已见张数（我的手牌 + 别人打出的牌）
  const perSeatCount = [27, 27, 27, 27];
  const dead = new Set();
  const mineIds = new Set(myHand); // 我手里的牌 id：我出这些牌时不能再计一次（防双计）

  for (const c of myHand) seen.set(rankOfSafe(c), (seen.get(rankOfSafe(c)) || 0) + 1);

  return {
    level, mySeat,
    history: [],                     // 公开出牌记录，供"我看到的牌里"判断用

    /** 某点数外面还剩几张（总数 8，王 2） */
    leftOf(rank) {
      const total = (rank === 16 || rank === 17) ? 2 : 8;
      return Math.max(0, total - (seen.get(rank) || 0));
    },
    isDeadRank(rank) { return this.leftOf(rank) === 0; },
    deadRanks() { return [...dead]; },

    /** 某座位还剩几张 */
    countOf(seat) { return perSeatCount[seat]; },
    /** 对手最少剩几张（不含队友） */
    get oppMin() {
      const a = (mySeat + 1) % 4, b = (mySeat + 3) % 4;
      return Math.min(perSeatCount[a], perSeatCount[b]);
    },
    get partnerLeft() { return perSeatCount[(mySeat + 2) % 4]; },

    /** 每出一手就喂进来 */
    play({ seat, cards, combo = null, level: lv = level }) {
      perSeatCount[seat] = Math.max(0, perSeatCount[seat] - cards.length);
      this.history.push({ seat, cards, combo });
      for (const c of cards) {
        const r = rankOfSafe(c);
        if (seat === mySeat) {
          // 我的牌：发牌时已计入 seen。只有进贡收到、不在 mineIds 里的牌才补记
          if (mineIds.has(c)) mineIds.delete(c);
          else seen.set(r, (seen.get(r) || 0) + 1);
        } else {
          seen.set(r, (seen.get(r) || 0) + 1);
        }
        if (this.leftOf(r) === 0) dead.add(r);
      }
    },

    /** 我收到一张牌（进贡/还贡给到我）：它从"外面"进入我手里 */
    receive(card) {
      const r = rankOfSafe(card);
      seen.set(r, (seen.get(r) || 0) + 1);
      mineIds.add(card);
      if (this.leftOf(r) === 0) dead.add(r);
    },
    /** 我给出一张牌（进贡/还贡出去）：它离开我的手，回到"外面" */
    give(card) {
      const r = rankOfSafe(card);
      seen.set(r, Math.max(0, (seen.get(r) || 0) - 1));
      mineIds.delete(card);
      dead.delete(r);
    },

    /** 顶栏那一行：只显示这 7 样 */
    line() {
      const p = (r) => this.leftOf(r);
      const d = this.deadRanks();
      const nm = (r) => (r === 16 ? '小王' : r === 17 ? '大王' : rn(r, level));
      return `王${p(16) + p(17)}/4　级牌${p(level)}/8　A${p(14)}/8　断门${d.length ? d.map(nm).join('、') : '无'}`;
    },
  };
}

export default {
  TUNE, shapeCn, readPartner, feedPlan, buildWindow, shouldYield,
  partnerFeelScore, explainPartnerMove, createMemory,
};
