/**
 * guandan-review.js —— 对局记录 + 技能触发 + 复盘
 * 在对局过程中埋点，结束后给出"本局你错过的教学点"。
 */
import { minHands, readSignals, memoryLine, rn } from './guandan-teach.js';
import { comboText, rankOf, isJoker, isWildCard } from './guandan-core.js';

export class Review {
  constructor(level, mySeat = 0) { this.level = level; this.mySeat = mySeat; this.snaps = []; this.events = []; this.signals = []; }

  /** 每次出牌后调用：记录手数、张数 */
  onPlay(state, seat, combo) {
    const h = minHands(state.hands[seat], this.level, { budget: 60 });
    this.snaps.push({ seat, t: comboText(combo, this.level), hands: h, count: state.hands[seat].length });
    if (seat === this.mySeat) this.events.push({ kind: 'play', t: comboText(combo, this.level), hands: h });
  }

  /** 我过牌时记录：有没有本该压的情况 */
  onPass(state, reason) {
    const before = minHands(state.hands[this.mySeat], this.level, { budget: 60 });
    this.events.push({ kind: 'pass', t: state.last ? comboText(state.last, this.level) : '—', hands: before, reason });
  }

  /** 每一轮（我出完一手后）扫描一次读牌信号 */
  scanSignals(history) {
    this.signals = readSignals(history, this.level, this.mySeat);
    return this.signals;
  }

  /** 本局复盘：返回 [{skill, text, good}] */
  summarize() {
    const out = [];
    const mine = this.events;
    // 1) 手数是否单调下降：出牌后手数反而升了 = 拆了结构
    for (let i = 1; i < mine.length; i++) {
      if (mine[i].kind === 'play' && mine[i - 1].kind === 'play' && mine[i].hands > mine[i - 1].hands) {
        out.push({ skill: 'hand_count', good: false,
          text: `第 ${i + 1} 手「${mine[i].t}」出完，你的手数从 ${mine[i - 1].hands} 涨到 ${mine[i].hands}——这手拆了结构，下次先问"出完几手能走完"` });
      }
    }
    // 2) 见队友就压
    const mate = (this.mySeat + 2) % 4;
    const pressedMate = this.snaps.filter(s => s.seat === this.mySeat && this.lastLeader === mate);
    // 3) 记牌准确率自测题
    const last = mine[mine.length - 1];
    out.push({ skill: 'memory_big', good: null, text: `自测：本局结束时，外面还剩几张王、几张级牌？（答完点"对答案"）` });
    if (last) out.push({ skill: 'hand_count', good: null, text: `你最后一手是「${last.t}」，当时手数 ${last.hands}` });
    // 4) 读牌信号汇总
    for (const s of this.signals.slice(0, 3)) out.push({ skill: s.skill, good: null, text: s.text });
    return out;
  }
}
