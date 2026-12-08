/**
 * partner-score.js —— 搭档体感分 V2
 * 四项：喂牌 / 让牌 / 抢头游 / 上手。用"成功率 + 拉普拉斯平滑"，小样本不抖。
 * 单一数据源：不在这里重新判断，只吃 guandan-partner.js 的 shouldYield / feedPlan 结论。
 */
const BASE = 70;
export const W = Object.freeze({ feed: 0.25, yield: 0.35, steal: 0.20, assist: 0.20 });

/** (成功 + 1) / (总数 + 2)，还没发生过的项返回 null */
const smooth = (ok, bad) => (ok + bad === 0 ? null : Math.round((100 * (ok + 1)) / (ok + bad + 2)));

export class ScoreTracker {
  constructor() {
    this.n = { feedOk: 0, feedBad: 0, yieldOk: 0, yieldBad: 0, steal: 0, assist: 0 };
    this.timeline = [];
  }

  /** ev: { kind:'feed'|'yield'|'steal'|'assist', ok, plain, handNo } */
  record(ev) {
    switch (ev.kind) {
      case 'feed': ev.ok ? this.n.feedOk++ : this.n.feedBad++; break;
      case 'yield':
        if (!ev.plain) return;                       // 不是搭档的牌 → 不进统计
        ev.ok ? this.n.yieldOk++ : this.n.yieldBad++;
        break;
      case 'steal':  this.n.steal++;  break;
      case 'assist': this.n.assist++; break;
      default: return;
    }
    if (ev.plain) this.timeline.push({ handNo: ev.handNo, ok: ev.ok, plain: ev.plain });
  }

  /** 兼容旧入口：从 matchLog + 引擎算出的判定批量灌入 */
  static fromEngine(log, yields = []) {
    const t = new ScoreTracker();
    for (const y of yields) t.record({ kind: 'yield', ok: y.ok, plain: y.plain, handNo: y.handNo });
    for (const p of log.myPlays(0)) {
      if (p.flags?.stolePartnerWin) t.record({ kind: 'steal', handNo: p.at });
      if (p.flags?.fedPartner)      t.record({ kind: 'feed', ok: true, handNo: p.at });
      if (p.flags?.missedFeed)      t.record({ kind: 'feed', ok: false, handNo: p.at });
      if (p.flags?.assist)          t.record({ kind: 'assist', handNo: p.at });
    }
    return t;
  }

  finish() {
    const feed  = smooth(this.n.feedOk,  this.n.feedBad);
    const yield_ = smooth(this.n.yieldOk, this.n.yieldBad);
    const steal  = this.n.steal  ? Math.max(0, 100 - this.n.steal * 25) : null;
    const assist = this.n.assist ? Math.min(100, BASE + this.n.assist * 10) : null;

    // 只对"发生过"的项加权，未发生的项权重重新归一 → 不会白挨 70 分拖累
    const parts = { feed, yield: yield_, steal, assist };
    let num = 0, den = 0;
    for (const k of Object.keys(W)) {
      if (parts[k] == null) continue;
      num += parts[k] * W[k]; den += W[k];
    }
    const total = den ? Math.round(num / den) : BASE;

    return {
      total, parts, grade: gradeOf(total),
      counts: { ...this.n },
      timeline: this.timeline,
      empty: den === 0,
    };
  }
}

export const GRADES = [
  { min: 88, key: 'great', word: '搭档打得挺爽',
    line: '他这局基本不用替你操心，跟着你的节奏走就行。' },
  { min: 76, key: 'good',  word: '搭档打得挺顺',
    line: '大方向没跑偏，个别几手他可能皱了下眉。' },
  { min: 64, key: 'ok',    word: '搭档打得还行',
    line: '能打，但他有几回得自己找补。' },
  { min: 50, key: 'tired', word: '搭档有点累',
    line: '他没说，但好几次牌权又被他拿回去了。' },
  { min: 0,  key: 'bad',   word: '搭档打得难受',
    line: '这局他基本一个人扛，你出的牌有几手反而添乱。' },
];

export const gradeOf = t => GRADES.find(g => t >= g.min) ?? GRADES[GRADES.length - 1];
