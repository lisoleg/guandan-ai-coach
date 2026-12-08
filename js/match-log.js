/**
 * match-log.js —— 对局事件记录（教练/体感分的唯一数据源）
 * 事件类型：feed / yield / steal / assist / partner_highlight
 */
import { comboText } from '../guandan-core.js';

export function createMatchLog(mySeat = 0, level = 2) {
  const events = [];
  const push = (e) => events.push({ handNo: events.length + 1, t: Date.now(), ...e });

  return {
    level, mySeat, events,

    /** 人类出牌：{ cards, combo, breaks, stolePartnerWin, fedPartner, assist, windowMiss } */
    play({ cards = [], combo = null, breaks = null, stolePartnerWin = false,
           fedPartner = false, assist = false, windowMiss = false }) {
      push({ kind: 'play', cards, combo, breaks, stolePartnerWin, fedPartner, assist, windowMiss });
    },
    pass() { push({ kind: 'pass' }); },

    /** 配合事件 */
    yield(ev) { push({ kind: 'yield', ...ev }); },
    feed(ok, detail = '') { push({ kind: 'feed', ok, detail }); },
    steal(n = 1) { push({ kind: 'steal', n }); },
    assist() { push({ kind: 'assist' }); },
    partnerHighlight(text) { push({ kind: 'partner_highlight', text }); },

    /** 灌入 ScoreTracker */
    feedTo(scorer) {
      for (const e of events) {
        switch (e.kind) {
          case 'yield':
            if (e.plain) scorer.record({ kind: 'yield', ok: e.ok, plain: e.plain, handNo: e.handNo });
            break;
          case 'feed':  scorer.record({ kind: 'feed', ok: e.ok, plain: e.detail, handNo: e.handNo }); break;
          case 'steal': scorer.record({ kind: 'steal', handNo: e.handNo }); break;
          case 'assist': scorer.record({ kind: 'assist', handNo: e.handNo }); break;
        }
      }
      // 兼容旧字段：play 上的标记
      for (const e of events.filter(x => x.kind === 'play')) {
        if (e.stolePartnerWin) scorer.record({ kind: 'steal', handNo: e.handNo });
        if (e.fedPartner) scorer.record({ kind: 'feed', ok: true, plain: '搭档接住了你递的牌', handNo: e.handNo });
        if (e.assist) scorer.record({ kind: 'assist', handNo: e.handNo });
      }
      return scorer;
    },

    /** 便于调试/复盘 */
    myPlays() { return events.filter(e => e.kind === 'play'); },
    yieldEvents() { return events.filter(e => e.kind === 'yield'); },
    highlights() { return events.filter(e => e.kind === 'partner_highlight').map(e => e.text); },
    comboTextOf(combo) { return combo ? comboText(combo, level) : ''; },
  };
}
