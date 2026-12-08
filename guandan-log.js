/**
 * guandan-log.js —— 对局日志：为"搭档体感分"提供证据
 * 只记录"能复现一次决策"的最小信息；对局中零计算，不卡帧
 */
export function createMatchLog(mySeat, level) {
  const plays = [];     // 所有出牌 {seat, cards, combo, t, voluntary, yielded, fedPartner, stolePartnerWin, missedYield}
  const passes = [];    // {seat, lastKey}
  let finished = [];

  const key = (combo) => combo ? `${combo.t}:${combo.cards.join(',')}` : null;

  return {
    mySeat, level,
    get finishedArr() { return finished; },
    /* ── V2 兼容层：让 js/match-log.js 的 ScoreTracker 也能吃旧日志 ── */
    get events() {
      return [
        ...plays.map((p, i) => ({ handNo: i + 1, kind: 'play', ...p })),
        ...passes.map((p, i) => ({ handNo: i + 1, kind: 'pass', ...p })),
      ];
    },
    feedTo(scorer) {
      for (const p of plays) {
        if (p.stolePartnerWin) scorer.record({ kind: 'steal', handNo: plays.indexOf(p) + 1 });
        if (p.fedPartner) scorer.record({ kind: 'feed', ok: true, plain: '搭档接住了你递的牌', handNo: plays.indexOf(p) + 1 });
        if (p.yielded) scorer.record({ kind: 'yield', ok: true, plain: '把牌权留给了搭档', handNo: plays.indexOf(p) + 1 });
        if (p.missedYield) scorer.record({ kind: 'yield', ok: false, plain: '该让没让，抢了搭档的牌权', handNo: plays.indexOf(p) + 1 });
      }
      return scorer;
    },
    yield() {},
    feed() {},
    steal() {},
    assist() {},
    partnerHighlight() {},

    /** 出一手。flags 由教学层判定后传入 */
    play({ seat, cards, combo, voluntary = false, flags = {} }) {
      const rec = {
        seat, cards: [...cards], combo,
        t: combo?.t || null,
        rank: combo ? (combo.rank ?? combo.high ?? combo.trio ?? null) : null,
        voluntary,                     // 是否主动上手（非被迫跟）
        breaks: flags.breaks || null,  // 这手拆了什么结构（复盘"我的水平"要用）
        yielded: !!flags.yielded,              // 能压而没压，把牌权留给搭档
        fedPartner: !!flags.fedPartner,        // 这手是给搭档递的窗口
        stolePartnerWin: !!flags.stolePartnerWin, // 压了搭档最后的牌，抢走头游
        missedYield: !!flags.missedYield,      // 本可让牌却压了
        missedFeed: !!flags.missedFeed,
        headNo: null,
      };
      plays.push(rec);
      return rec;
    },
    pass({ seat, last }) { passes.push({ seat, last: key(last) }); },
    setFinished(f) { finished = [...f]; },

    finishRank(seat) { const i = finished.indexOf(seat); return i < 0 ? null : i + 1; },

    /** 我的出牌 */
    myPlays(s = mySeat) { return plays.filter(p => p.seat === s); },
    /** 搭档的出牌 */
    partnerPlays(pSeat = (mySeat + 2) % 4) { return plays.filter(p => p.seat === pSeat); },
    /** 某座位上一手（往前找） */
    lastPlayOf(seat, beforeIdx = plays.length) {
      for (let i = beforeIdx - 1; i >= 0; i--) if (plays[i].seat === seat) return plays[i];
      return null;
    },
    all() { return { plays, passes, finished }; },
  };
}
