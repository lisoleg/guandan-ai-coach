/**
 * guandan-game.js —— 掼蛋对局主逻辑（1 人类 + 3 AI + 教练）
 * 座位：0=你 1=右手AI 2=对家AI 3=左手AI   出牌顺序 0→1→2→3
 * 本版新增：
 *  - 进贡/还贡/抗贡（规则开关）
 *  - 对局日志 createMatchLog + 搭档体感分
 *  - advise() 接入教练大脑（手数+牌账+喂牌窗口+让牌）
 */
import { makeDeck, legalPlays, canBeat, comboText, isWildCard, rankOf, suitOf, deckOf, isJoker, RANK_NAME, LEVEL_SEQ, levelRank, levelIndexOf, orderOfCard, orderOfRank } from './guandan-core.js';
import { createAI } from './guandan-ai.js';
import { minHands, memoryTip, readSignals, memoryLine, leftOutside, deadRanks, createKnowledge, makeEndgameHook } from './guandan-teach.js';
import { createMatchLog } from './guandan-log.js';
import { readPartner, feedPlan, partnerFeelScore, createMemory } from './guandan-partner.js';
import { advise as brainAdvise } from './coach/brain.js';
import { judgeYieldResult, ROLE } from './js/yield.js';
import { endgameRule } from './coach/tactics.js';
import { brokeWhat } from './coach/hand-view.js';   // fix57-A：复盘拆结构判定与提示同口径
import { cardTracker } from './coach/tracker.js';
import { polishZeroIn } from './coach/zero-text.js';
import { ScoreTracker } from './js/partner-score.js';

export const PHASE = { DEAL: '发牌', TRIBUTE: '进贡', PLAY: '出牌', OVER: '本局结束' };

/* fix65-C（2026-12-06，img6"和AI建议一致啊，为什么说我偏软/偏早"）：
 * 复盘判"是否按 AI 建议出牌"原先只比较对象引用（cards.every(c => hc.includes(c))）。
 * 出牌快照在回放/存档里经 JSON 往返后引用会断开，同牌不同对象 → 误判"没按建议"，
 * 于是 grade 被 _betterPlay 升级成 warn、点评里又并排显示"AI 当时建议出这手"，
 * 自相矛盾。改用牌值（rank+suit+deck）比较，跨序列化稳定。 */
const sameCards = (a, b) => {
  if (!a || !b || a.length !== b.length) return false;
  const key = (c) => `${rankOf(c)}:${suitOf(c)}:${deckOf(c)}`;
  const ks = b.map(key);
  return a.every(c => { const k = key(c), i = ks.indexOf(k); if (i < 0) return false; ks.splice(i, 1); return true; });
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/* fix139（2027-01-01）：对手最少剩几张——已走完（0 张）的对手不是威胁，必须排除。
 * 旧版三处直接 Math.min(hands[1].length, hands[3].length)：一家头游后 oppMin=0，
 * 让牌判定当成"对手快走完了，这手必须压"（must），复盘 _betterPlay 当成
 * "对手快走完，这炸必须开"——已走完的人被反复当成威胁。全部活对手走完给 99。 */
const oppMinOf = (hands) => Math.min(...[hands[1].length, hands[3].length].filter(x => x > 0).concat([99]));

/** 可复现的伪随机（基准测试配对用：两版 AI 打完全相同的牌） */
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export class GuandanGame {
  /** @param opts { level, skill, rules, onEvent, auto } */
  constructor(opts = {}) {
    this.levelIdx = opts.levelIdx ?? levelIndexOf(opts.level ?? 2);   // 级牌序列位（0=打2 … 12=打A）
    this.level = levelRank(this.levelIdx);
    this.baseLevelIdx = this.levelIdx;      // 连局时级牌按 rankProgress 从这里往上推
    this.skill = opts.skill ?? 'master';   // 2026-11-11：缺省就是"高手"，普通/新手需要主动降
    /* 三家 AI 各自可以设水平（左右手 + 对家），缺省都是"普通" */
    this.skills = { 1: this.skill, 2: this.skill, 3: this.skill, ...(opts.skills || {}) };
    if (opts.skills) for (const k of [1, 2, 3]) if (opts.skills[k]) this.skills[k] = opts.skills[k];
    this.rules = { tribute: true, returnMax: 10, resist: 'sum', ...(opts.rules || {}) };
    this.onEvent = opts.onEvent ?? (() => {});
    this.aiFactory = opts.aiFactory || null;   // 基准测试注入用（正常游戏为 null）
    this.aiSeat0 = !!opts.aiSeat0;             // 基准测试：座位 0 也交给 AI（四家全 AI 对战）
    this.seed = opts.seed ?? null;             // 固定牌运（配对实验）；null = 真随机
    /* fix133：中途恢复——传入存档记录（guandan-archive 的 packGame 产物）时，
     * newGame 不随机发牌，改按存档的 deal + steps 复原到被杀那一刻的牌面。
     * 场景：安卓切后台 Activity 被系统回收、WebView 重启，牌局不再丢。 */
    this.resumeRec = opts.resumeRec ?? null;
    this.auto = opts.auto ?? false;          // true = 人类位也自动出（演示/测试用）
    this.humanPace = !!opts.humanPace;       // fix119：接管模式拟人节奏（按牌型 0.65~2.6 秒带抖动）
    this.takeoverMs = opts.takeoverMs ?? null;
    this.history = [];
    this.roundNo = 0;
    this.teamScore = [0, 0];
    this.rankProgress = [0, 0];
    this.knowledge = opts.knowledge ?? createKnowledge();
    this.lastRank = null;
    /* ── 回放系统（复盘用）──
     * initialHands：开局四家手牌快照（上帝视角，只有结算后才允许看）
     * replay      ：逐步时间线，每步带四家手牌快照，回放时无需重演计算
     * tributes    ：进贡/还贡明细（对局中就要公开展示，规则要求"贡牌明示"） */
    this.initialHands = null;
    this.replay = [];
    this.tributes = [];
    this.newGame();
  }

  emit(type, data) { this.onEvent({ type, ...data }); }
  addLog(text) { this.log.push(text); this.emit('log', { text }); }
  handCountOf(seat) { return this.hands[seat].length; }
  /** 一局结束：三家走完，或者"双下"（头游+二游同队）——对手已被按住，剩下两家不用再打完 */
  isOver() {
    if (this.finished.length >= 3) return true;
    return this.finished.length === 2 && this.finished[0] % 2 === this.finished[1] % 2;
  }
  _alive() { return [0, 1, 2, 3].filter(s => this.hands[s].length > 0); }
  _nextAlive(from) { for (let i = 1; i <= 4; i++) { const s = (from + i) % 4; if (this.hands[s].length > 0) return s; } return from; }
  _name(s) { return ['你', '右手AI', '对家AI', '左手AI'][s]; }
  get partnerSeat() { return 2; }
  /** 搭档角色：基于近 4 手主动上手比例 + 双方剩牌数
   *  主动上手占比 ≥ 50% 且牌不比我多 → 主攻；近 4 手一次都没主动接 → 助攻；样本不足 → unknown */
  _partnerRole() {
    const his = this.matchLog.events.filter(e => e.kind === 'play' && e.seat === 2).slice(-4);
    if (!his.length) return ROLE.UNKNOWN;
    const took = his.filter(e => e.voluntary).length;
    const ratio = took / his.length;
    const heFaster = this.hands[2].length <= this.hands[0].length;
    if (ratio >= 0.5 && heFaster) return ROLE.LEAD;
    if (took === 0 && his.length >= 2) return ROLE.SUPPORT;
    return ROLE.UNKNOWN;
  }

  /** 连局：上一局的级牌按我方 rankProgress 推进（打2→打A 封顶），然后重新发牌 */
  nextGame() {
    if (this._matchOver) {              // 整场打完：重新开一场（回到打 2、重新抽签、无进贡）
      this.levelIdx = 0; this.level = levelRank(0);
      this.rankProgress = [0, 0]; this.lastRank = null;
      this.aMiss = 0; this._matchOver = false; this._nextLevelIdx = null;
      return this.newGame();
    }
    if (this._nextLevelIdx != null) {          // _settle 已经算好下一局打几（含打A规则）
      this.levelIdx = this._nextLevelIdx;
      this.level = levelRank(this.levelIdx);
    } else if (this.lastRank) {
      const [a] = this.lastRank;
      this.levelIdx = Math.min(LEVEL_SEQ.length - 1, this.baseLevelIdx + this.rankProgress[a % 2]);
      this.level = levelRank(this.levelIdx);
    }
    this.newGame();
  }

  /** 首出规则（官方）：首副牌抽签，抽中者先出；之后由进贡者先出，抗贡/不进贡时由上局头游先出 */
  _firstTurn(rnd = Math.random) {
    if (!this.lastRank) {
      /* 基准测试（seed 固定）时抽签也要走同一个随机源，否则同一批牌局跑两次结果不同 */
      const seat = Math.floor(rnd() * 4) % 4;
      this.addLog(`🀄 首副牌抽签：由 ${this._name(seat)} 先出`);
      return seat;
    }
    return this.lastRank[0];
  }

  newGame() {
    /* fix133：带存档恢复时走复原路径（发牌 + 逐步重放），不走随机发牌 */
    if (this.resumeRec) { const rec = this.resumeRec; this.resumeRec = null; this._resumeFromArchive(rec); return; }
    this.roundNo++;
    const deck = makeDeck();
    const rnd = this.seed != null ? mulberry32(this.seed) : Math.random;
    for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1));[deck[i], deck[j]] = [deck[j], deck[i]]; }
    this.hands = [deck.slice(0, 27), deck.slice(27, 54), deck.slice(54, 81), deck.slice(81, 108)];
    for (let i = 0; i < 4; i++) this.hands[i].sort((a, b) => rankOf(a) - rankOf(b) || suitOf(a) - suitOf(b));
    this.history = [];
    this.passLog = [];       // 谁在哪一手上"不要"（公开信息，AI 用它推断某家压不住什么牌）
    this.last = null; this.lastPlayer = null; this.passCount = 0;
    this.lastWonCombo = null;
    /* fix97（用户图3"页面上增加这是第几轮牌的提示"）：轮次 = 领出手数。
     * fix123/124（用户"轮次多算了一轮"→"还是应该从第一轮开始"）：trickNo 就是
     * 领出次数，从第 1 轮起算——新局未开墩为 0（页面仍显示第 1 轮，即将开始），
     * 首墩领出 +1 变 1（第 1 轮），之后每墩领出 +1。跟牌不增；接风后 last=null，
     * 下一手领出自然进入下一轮。与 roundNo（第几副牌，跨局累加，从 1 起）区分。 */
    this.trickNo = 0;
    this.finished = [];
    this.phase = PHASE.PLAY;
    this.revealPartner = false;      // 我头游后亮出对家手牌
    this._syncSeen();
    this.log = [];
    // 回放：开局快照 + 时间线起点
    this.initialHands = this.hands.map(h => [...h]);
    this.replay = [];
    this.tributes = [];
    this._stepNotes = null;
    this.replay.push({ i: 0, kind: 'deal', round: this.roundNo, level: this.level,
      hands: this.hands.map(h => [...h]), rest: this.hands.map(h => h.length) });
    this.matchLog = createMatchLog(0, this.level);
    this.mem = createMemory(this.level, 0, this.hands[0]);
    // aiFactory 仅供基准测试注入"另一版 AI"（正式对战不传，走当前版本）
    const mkAI = this.aiFactory || createAI;
    this.ais = {
      1: mkAI(1, this.level, this.skills[1]),
      2: mkAI(2, this.level, this.skills[2]),
      3: mkAI(3, this.level, this.skills[3]),
    };
    if (this.aiSeat0) this.ais[0] = mkAI(0, this.level, this.skill);
    this._memLine = memoryLine(this.seen, this.hands[0], this.level);
    this.turn = this._firstTurn(rnd);          // 首局抽签 / 之后头游先出（进贡阶段会再改）
    this.emit('deal', { hands: this.hands, level: this.level, round: this.roundNo, firstSeat: this.turn,
      wild: this.hands[0].filter(c => isWildCard(c, this.level)).length });
    if (this.rules.tribute && this.lastRank) this._tribute();
    else { this.emit('mem', { line: this._memLine, tracker: this.tracker() }); this.emit('turn', { seat: this.turn }); }
    if (this.auto) this._autoLoop();
    this._aiDrive();        // 首出可能不是人类位（首局抽签），AI 位必须自己走起来
  }

  /* ══════════════ fix133：从存档恢复未完成的牌局 ══════════════
   * 安卓切后台 Activity 被系统回收 → WebView 重启 → JS 状态全丢。
   * touchGame 在"我每出一手"时已把 deal + steps 落盘，这里把它们复原：
   *   1. hands = 存档 deal（本副牌的发牌，含进贡前的原始牌）
   *   2. 静默重放 tribute/return/play/pass 各步（onEvent 置空、_aiDrive 拦下），
   *      last/passes/trickNo/finished/mem/seen 全部由引擎自然重算，不靠猜
   *   3. 存档停在"我还贡待决"时恢复 pendingReturn，UI 重新亮还贡条
   * 恢复后由 UI 层重新挂 onEvent 并发 deal/mem/turn 引导事件渲染牌面。 */
  _resumeFromArchive(rec) {
    const deal = Array.isArray(rec?.deal) ? rec.deal : null;
    if (!deal || deal.length !== 4 || !deal.every(h => Array.isArray(h) && h.length === 27))
      throw new Error('存档缺少发牌数据，无法恢复');
    this.roundNo = rec.match?.roundNo ?? rec.roundNo ?? 1;
    this.hands = deal.map(h => [...h]);
    for (let i = 0; i < 4; i++) this.hands[i].sort((a, b) => rankOf(a) - rankOf(b) || suitOf(a) - suitOf(b));
    this.history = [];
    this.passLog = [];
    this.last = null; this.lastPlayer = null; this.passCount = 0;
    this.lastWonCombo = null;
    this.trickNo = 0;
    this.finished = [];
    this.phase = PHASE.PLAY;
    this.revealPartner = false;
    this._syncSeen();
    this.log = [];
    this.initialHands = this.hands.map(h => [...h]);
    this.replay = [];
    this.tributes = [];
    this._stepNotes = null;
    this.replay.push({ i: 0, kind: 'deal', round: this.roundNo, level: this.level,
      hands: this.hands.map(h => [...h]), rest: this.hands.map(h => h.length) });
    this.matchLog = createMatchLog(0, this.level);
    this.mem = createMemory(this.level, 0, this.hands[0]);
    const mkAI = this.aiFactory || createAI;
    this.ais = {
      1: mkAI(1, this.level, this.skills[1]),
      2: mkAI(2, this.level, this.skills[2]),
      3: mkAI(3, this.level, this.skills[3]),
    };
    if (this.aiSeat0) this.ais[0] = mkAI(0, this.level, this.skill);
    this._memLine = memoryLine(this.seen, this.hands[0], this.level);
    this.turn = 0;
    this.archiveId = rec.id;      // 之后 touchGame/saveGame 覆盖同一条存档
    /* 静默重放：吞掉所有事件、拦下 _aiDrive 的定时器，重放完由 UI 统一渲染 */
    this._resuming = true;
    const realOnEvent = this.onEvent;
    this.onEvent = () => {};
    const tributeOwe0 = [];       // 进贡给我但还没还回去的（还原贡窗口被杀）
    try {
      for (const s of (rec.steps || [])) {
        /* 贡牌步直接按记录换手（不重跑 _tribute——那要 lastRank/finished 等跨局状态） */
        if (s.kind === 'tribute' || s.kind === 'return') {
          const card = s.cards?.[0];
          if (card == null) continue;
          this.hands[s.seat] = this.hands[s.seat].filter(c => c !== card);
          if (Array.isArray(this.hands[s.to])) this.hands[s.to].push(card);
          this.tributes.push({ kind: s.kind, from: s.seat, to: s.to, card, name: s.name || '' });
          /* 进贡换手后重灌记牌底账（与 _doReturn 收尾同口径；出牌步会由 _teachHook 逐手累加） */
          this._syncSeen();
          this._rec({ kind: s.kind, seat: s.seat, to: s.to, cards: [card], name: s.name });
          this.addLog(s.kind === 'tribute'
            ? `${this._name(s.seat)} 进贡 ${s.name || this._cardName(card)} 给 ${this._name(s.to)}`
            : `${this._name(s.seat)} 还贡 ${s.name || this._cardName(card)} 给 ${this._name(s.to)}`);
          if (s.kind === 'tribute' && s.to === 0) tributeOwe0.push({ from: s.seat, to: 0, card });
          if (s.kind === 'return' && s.seat === 0) {
            const k = tributeOwe0.findIndex(p => p.from === s.to);
            if (k >= 0) tributeOwe0.splice(k, 1);
          }
          continue;
        }
        if (this.isOver()) break;
        if (s.kind === 'play') {
          /* fix109/105：存档里存了 AI/玩家当时的 combo 声明，原样传给 _findCombo */
          const combo = this._findCombo(s.cards || [], this.last, s.combo || null);
          if (!combo) throw new Error('存档出牌步无法复原');
          this._apply(s.seat, combo, {
            hint: s.hint ?? null, hintCards: s.hintCards ?? null,
            advice: s.advice ?? null, reason: s.reason ?? null,
          });
        } else if (s.kind === 'pass') {
          this._pass(s.seat, { advice: s.advice ?? null });
        }
      }
      /* 还贡窗口被杀：恢复待决贡牌，UI 收到 tribute 事件后重新亮还贡条 */
      if (tributeOwe0.length) {
        this.pendingReturn = tributeOwe0;
        this.phase = PHASE.TRIBUTE;
        this.turn = tributeOwe0[0].from;
      }
    } finally {
      this.onEvent = realOnEvent;
      this._resuming = false;
    }
  }

  /* ══════════════ 进贡 / 还贡 / 抗贡 ══════════════ */
  // 进贡 = 手里最大的一张牌（红桃级牌"逢人配"除外，大小王可以进贡）
  _biggest(hand) {
    return hand.filter(c => !isWildCard(c, this.level))
      .reduce((a, b) => (!a || this._ord(b) > this._ord(a) ? b : a), null);
  }
  // v0.15：改用 core 的官方比较序（orderOfCard）——自然 2 是最小的牌。
  // 旧写法 r===this.level?16:r 把 2(rankOf=15) 当成 15 级、比 A 还大，
  // 结果进贡会"贡 2 不贡 A"、还贡池也把 2 当大牌拒掉（用户反馈"打的不是2却不能还贡2"）。
  _ord(c) { return orderOfCard(c, this.level); }
  _cardName(c) { const s = suitOf(c); if (s === 5) return '大王'; if (s === 4) return '小王'; return RANK_NAME[rankOf(c)] ?? '?'; }

  _tribute() {
    const [a, b] = this.lastRank;
    const winTeam = a % 2;
    const doubleDown = a % 2 === b % 2;                 // 头游二游同队 = 对方双下
    /* 官方规则（江苏省竞赛规则）：单下 = "末游者需向前一副头游者进贡"——
     * 进贡方永远是末游（哪怕末游恰好是头游的队友，升1级局就是这样）；
     * 双下 = 输方两家各贡一张，大贡给头游、小贡给二游。
     * 旧版从"输方里挑没进前三的"，当末游在头游队时会挑错人。 */
    const tributers = doubleDown
      ? [0, 1, 2, 3].filter(s => s % 2 !== winTeam)
      : [([0, 1, 2, 3].find(s => !this.finished.includes(s)) ?? this.finished[3] ?? this.finished[1])];
    // 抗贡（官方规则）：单下 = 末游抓到两个大王；双下 = 两家合计抓到两个大王（各一或一家双大）
    const bigJokers = (s) => this.hands[s].filter(c => suitOf(c) === 5).length;
    const resist = doubleDown
      ? tributers.reduce((n, s) => n + bigJokers(s), 0) >= 2
      : bigJokers(tributers[0]) >= 2;
    if (resist) {
      this.addLog(`🛡 抗贡！${tributers.map(s => this._name(s)).join('、')} 抓到两个大王，不进贡，由上游（${this._name(a)}）先出`);
      this.turn = a;
      this.emit('mem', { line: this._memLine, tracker: this.tracker() });
      return this.emit('turn', { seat: this.turn });
    }
    const gifts = tributers.map(s => ({ from: s, card: this._biggest(this.hands[s]) }))
      .sort((x, y) => this._ord(y.card) - this._ord(x.card));   // 贡牌大的在前
    const receivers = doubleDown ? [a, b] : [a];        // 双下：大的给头游，小的给二游
    this.pendingReturn = gifts.map((g, i) => ({ ...g, to: receivers[i] }));
    // 防御（2026-11-12 用户截图"进贡 你→你"）：进贡方与收贡方绝不允许是同一人——
    // 万一上游数据异常（lastRank 重放/旧档），强制纠正为"进贡方贡给头游"
    for (const p of this.pendingReturn) if (p.from === p.to) p.to = (a !== p.from) ? a : (b !== p.from ? b : this._nextAlive(p.from));
    for (const p of this.pendingReturn) {
      this.hands[p.from] = this.hands[p.from].filter(c => c !== p.card);
      this.hands[p.to].push(p.card);
      if (p.from === 0) this.mem.give(p.card);     // 贡牌换手，记忆体同步（防止记牌口径漂移）
      if (p.to === 0) this.mem.receive(p.card);
      const name = this._cardName(p.card);
      this.addLog(`${this._name(p.from)} 进贡 ${name} 给 ${this._name(p.to)}`);
      // 贡牌必须亮明（规则要求：进贡牌公开），写入 tributes + 回放时间线
      this.tributes.push({ kind: 'tribute', from: p.from, to: p.to, card: p.card, name });
      this._rec({ kind: 'tribute', seat: p.from, to: p.to, cards: [p.card], name });
      this.emit('gift', { kind: 'tribute', from: p.from, to: p.to, card: p.card, name });
    }
    // 出牌权：进贡后由贡牌者先出（单下=末游/下游；双下=贡大牌者；贡牌相同→上游下家）
    this.turn = (doubleDown && gifts.length > 1 && this._ord(gifts[0].card) === this._ord(gifts[1].card))
      ? this._nextAlive(a) : gifts[0].from;
    // AI 位的还贡立刻结清（双下时有两位还贡，人类位之外那一位以前在手动模式下永远没人处理 → 卡死）
    for (const p of this.pendingReturn.filter(x => x.to !== 0)) this._doReturn(p, this._aiReturn(p));
    if (!this.pendingReturn.length) return;   // 全被 AI 结清，_doReturn 已切回出牌并驱动下一手
    this.phase = PHASE.TRIBUTE;
    this.emit('tribute', { pending: this.pendingReturn.map(p => ({ from: p.from, to: p.to, card: p.card, name: this._cardName(p.card) })) });
    if (this.auto) this._autoTribute();
  }

  /** 记录一步到回放时间线（含四家手牌快照，复盘时上帝视角直接读） */
  _rec(step) {
    this.replay.push({
      i: this.replay.length,
      hands: this.hands.map(h => [...h]),
      rest: this.hands.map(h => h.length),
      ...step,
    });
  }

  /** 还贡可选池（官方规则）：任意一张"牌点不得超过 10"的牌——
   *  江苏省竞赛规则原文："上游选择全手牌中任意一张牌点不得超过10的牌还给下游"。
   *  官方牌点序是 大王>小王>级牌>A>…>3>2，2 是最小的牌、当然 ≤10，所以 2 可以还。
   *  2026-11-11 修：以前用 rankOf(c)<=cap，而 2 的内部编码是 15，被"不大于10"误杀。
   *  现在用 _ord（官方比较序）比较：2→2、J/Q/K/A→11..14、级牌→16、王→17/18。 */
  _returnPool(seat) {
    const hand = this.hands[seat];
    const cap = this.rules.returnMax ?? 10;
    const ok = (c) => !isWildCard(c, this.level) && rankOf(c) !== this.level && !isJoker(c);
    let legal = hand.filter(c => ok(c) && this._ord(c) <= cap);
    if (!legal.length) legal = hand.filter(ok);
    return legal;
  }
  /** 还贡：AI 还孤张小牌（规则：不得超过 10，且不能还级牌）；人类弹选择（UI 调用 chooseReturn） */
  _aiReturn(p) {
    const pool = this._returnPool(p.to);
    if (!pool.length) return this.hands[p.to][0];      // 极端情况兜底，避免卡死
    const cnt = {};
    for (const c of pool) cnt[rankOf(c)] = (cnt[rankOf(c)] || 0) + 1;
    return [...pool].sort((x, y) => (cnt[rankOf(x)] - cnt[rankOf(y)]) || (this._ord(x) - this._ord(y)))[0];
  }
  chooseReturn(card) {
    const p = this.pendingReturn.find(x => x.to === 0);
    if (!p || this.phase !== PHASE.TRIBUTE) return { ok: false, reason: '当前不需要还贡' };
    const pool = this._returnPool(0);
    if (pool.length && !pool.includes(card)) {
      const bad = isWildCard(card, this.level) || rankOf(card) === this.level
        ? '级牌不能还（红桃级牌是逢人配，也不能还）'
        : isJoker(card) ? '王不能还' : `还贡的牌不能大于 ${this.rules.returnMax}`;
      return { ok: false, reason: bad };
    }
    this._doReturn(p, card);
    return { ok: true };
  }
  _doReturn(p, card) {
    this.hands[p.to] = this.hands[p.to].filter(c => c !== card);
    this.hands[p.from].push(card);
    if (p.to === 0) this.mem.give(card);           // 还贡换手，记忆体同步
    if (p.from === 0) this.mem.receive(card);
    const name = this._cardName(card);
    this.addLog(`${this._name(p.to)} 还贡 ${name} 给 ${this._name(p.from)}`);
    // 还贡牌同样必须亮明
    this.tributes.push({ kind: 'return', from: p.to, to: p.from, card, name });
    this._rec({ kind: 'return', seat: p.to, to: p.from, cards: [card], name });
    this.emit('gift', { kind: 'return', from: p.to, to: p.from, card, name });
    this.pendingReturn = this.pendingReturn.filter(x => x !== p);
    if (!this.pendingReturn.length) {
      this.phase = PHASE.PLAY;
      this._syncSeen();          // 进贡/还贡换过手，出牌前重灌记牌底账
      this.addLog(`进贡完成，由 ${this._name(this.turn)} 先出`);
      this.emit('mem', { line: this._memLine, tracker: this.tracker() });
      this.emit('turn', { seat: this.turn });
      if (this.auto) this._autoLoop(); else this._aiDrive();
    }
  }

  /** 重置"已出牌"底账：seen 记所有人已打出的牌 + 明牌贡牌（不含手牌）。
   *  外面还剩 = 总数 − 已出 − 明牌贡牌 − 我手牌（口径见 guandan-teach.leftOutside）
   *  fix61-C3（2026-12-02，img14"进贡时是明牌，可以看到对家拿到什么大牌了，
   *  这个要记住"）：进贡/还贡牌规则要求公开亮明——第三家不可能再持有它，
   *  必须计入 seen，否则教练/AI 对"外面还有几张大牌"的估算会偏。 */
  _syncSeen() {
    this.seen = new Array(196).fill(0);
    for (const t of this.tributes) this.seen[t.card]++;
    this._memLine = memoryLine(this.seen, this.hands[0], this.level);
  }

  /** 记牌统计（王/级牌/大牌/断张/炸弹估算），UI 记牌器和教学提示共用 */
  tracker() {
    return cardTracker({
      seen: this.seen, myHand: this.hands[0], level: this.level,
      counts: [0, 1, 2, 3].map(s => this.hands[s].length),
    });
  }
  _autoTribute() {
    const run = async () => {
      for (const p of [...this.pendingReturn]) {
        if (p.to !== 0) { this._doReturn(p, this._aiReturn(p)); await sleep(this.autoMs ?? (this.humanPace ? this._paceDelay(null) : 300)); }
      }
      if (this.pendingReturn.length) {   // 人类位要还
        this._doReturn(this.pendingReturn[0], this._aiReturn(this.pendingReturn[0]));
        this.pendingReturn = [];
      }
    };
    run();
  }
  returnOptions() {
    const p = this.pendingReturn.find(x => x.to === 0);
    if (!p) return [];
    return this._returnPool(0).sort((x, y) => this._ord(x) - this._ord(y));
  }

  _autoRunning = false;
  /** AI 接管人类位（2026-11-16 用户需求）：开启后轮到你就由 AI 替打（进贡/还贡/出牌全托管），
   *  随时可切回手动。与构造参数 auto 的区别：这个能在牌局中途随时开关。 */
  setAuto(on) {
    this.auto = !!on;
    /* fix119（2026-12-26，用户"接管模式下各家出牌模仿人类，慢一点"）：
     * 旧版固定 1 秒一手，像节拍器不像人。改为 humanPace：按牌型难易 + 随机抖动
     * 决定停顿（单张/对子 0.65~1.25s、整组 0.9~1.5s、炸/同花顺 1.3~2.1s、天王 1.8~2.6s）。
     * 测试传 autoMs:0 的不受影响（humanPace 仅 setAuto / opts.humanPace 打开）。 */
    this.humanPace = this.auto ? true : false;
    if (this.auto) this.takeoverMs = null;
    if (this.auto) {
      if (this.phase === PHASE.TRIBUTE) this._autoTribute();
      else if (this.phase === PHASE.PLAY && this.turn === 0 && !this._autoRunning) this._autoLoop();
    }
  }
  /** 拟人停顿（毫秒）：按牌型估算"想这一步要多久"+ 抖动；非拟人模式返回 0 */
  _paceDelay(combo) {
    if (!this.humanPace) return 0;
    const rnd = (a, b) => a + Math.random() * (b - a);
    const t = combo?.t;
    const n = combo?.cards?.length || 0;
    if (!t) return Math.round(rnd(520, 920));
    if (t === 'saturn') return Math.round(rnd(1800, 2600));
    if (t === 'bomb' || t === 'tonghua') return Math.round(rnd(1300, 2100) + Math.min(400, n * 20));
    if (['trio2', 'shunzi', 'liandui', 'gangban', 'triple'].includes(t)) return Math.round(rnd(900, 1500));
    if (t === 'pair') return Math.round(rnd(750, 1250));
    return Math.round(rnd(650, 1150));
  }
  async _autoLoop() {
    if (this._autoRunning) return;
    this._autoRunning = true;
    try {
    while (this.phase === PHASE.PLAY && this.turn === 0 && !this.isOver() && this.auto) {
      /* fix119：先算建议再按牌型停顿——让人能看清"它想了下才出"；
       * 测试传 autoMs:0 走 0 停顿，保持瞬时。 */
      const tip = this.teach();
      const pause = this.takeoverMs ?? this.autoMs ?? this._paceDelay(tip?.combo);
      if (pause > 0) await sleep(pause);
      if (!(this.phase === PHASE.PLAY && this.turn === 0 && !this.isOver() && this.auto)) break;
      /* fix58-15：playHuman 被拒（建议组合非法/已被压不住）不能静默吞掉——
       * 旧写法忽略返回值，turn 停在 0 没人再驱动，auto 对局就卡死（probe-notes
       * 实测）。拒绝时落到过牌/最小合法出法兜底。 */
      if (tip.combo && this.playHuman(tip.combo.cards).ok) { /* 已出 */ }
      else if (!this.passHuman()) this.playHuman(legalPlays(this.hands[0], (!this.last || this.lastPlayer===0) ? null : this.last, this.level)[0].cards);
    }
    } finally { this._autoRunning = false; }
  }

  /* ══════════════ 出牌 ══════════════ */
  playHuman(cards) {
    if (this.phase !== PHASE.PLAY || this.turn !== 0) return { ok: false, reason: '还没轮到你' };
    const combo = this._findCombo(cards, this.last);
    if (!combo) return { ok: false, reason: '这不是合法的牌型（或压不过上家）' };
    // 教学标记：拆了什么 / 压搭档 / 抢头游
    const flags = {};
    const brk = this._broke(combo.cards);
    if (brk) flags.breaks = brk;
    // ── 让牌判定 V2：以 js/yield.js 为准（桌上那手必须是搭档出的）──
    /* fix57-C：出这张我就走完（头游）时不算"抢对家头游/该让没让"——
     * 我先上岸是赢的一半，配合规则给头游让位。 */
    let yRes = null;
    const iFinishNow = this.hands[0].length === combo.cards.length;
    if (this.matchLog && this.lastPlayer === 2 && this.last && !iFinishNow) {
      yRes = judgeYieldResult({
        handNo: this.matchLog.events.length + 1,
        table: { owner: 2 }, partnerSeat: 2,
        partnerLeft: this.hands[2].length,
        partnerRole: this._partnerRole(),
        oppMin: oppMinOf(this.hands),
        myRest: this.hands[0].length - combo.cards.length,
        myPlay: { breaks: brk },
        myHandCount: minHands(this.hands[0], this.level, { budget: 80 }),
      }, 'play');
      this.matchLog.yield(yRes);
      if (yRes.level === 'hard') flags.missedYield = true;
    }
    if (this.lastPlayer === 2 && !iFinishNow) {
      const t = this.teach();
      if (t.window && t.window.play !== combo) flags.missedFeed = true;
    }
    if (this.lastPlayer === 2 && !iFinishNow && this.hands[2].length <= 2 && combo.cards.length) flags.stolePartnerWin = true;
    if (this.lastPlayer !== 2 && this.hands[2].length <= 2 && !legalPlays(this.hands[2], combo, this.level).length) flags.fedPartner = true;
    // 记录出牌那一刻的 AI 建议（2026-11-11：回放页要能逐步显示"AI 当时给的提示"）
    /* v100：advice 快照抽成共享方法——出牌/不要两条路径同一口径（fix91 老规矩），
     * 否则 pass 步的"当时建议"会和出牌步长得不一样。 */
    try {
      const adv = this.teach();
      if (adv && adv.text) flags.hint = adv.text;
      if (adv && adv.combo && adv.combo.cards) flags.hintCards = [...adv.combo.cards];
      flags.advice = this._captureAdvice(adv);
    } catch { /* 建议算不出来不影响出牌 */ }
    this._apply(0, combo, flags);
    return { ok: true };
  }
  passHuman() {
    if (!this.hands) { console.log('PASS before newGame done, phase=',this.phase); return { ok:false }; }
    if (this.phase !== PHASE.PLAY || this.turn !== 0) return { ok: false, reason: '还没轮到你' };
    if (!this.last || this.lastPlayer === 0) return { ok: false, reason: '你是当前最大，必须出牌' };
    const t = this.teach();
    /* v100 图6：不要这一步也要把"当时 AI 建议什么"存进回放（旧版只有出牌步存）。
     * 快照必须在 _pass 之前抓——过了之后 last/passes 就变了，抓到的是下一手局面。 */
    let passFlags = {};
    try { if (t && t.text) passFlags = { advice: this._captureAdvice(t) }; }
    catch { /* 建议算不出来不影响不要 */ }
    // 让牌判定 V2：过牌也可能是对的
    if (this.matchLog && this.lastPlayer === 2 && this.last && this.turn === 0) {
      this.matchLog.yield(judgeYieldResult({
        handNo: this.matchLog.events.length + 1,
        table: { owner: 2 }, partnerSeat: 2,
        partnerLeft: this.hands[2].length,
        partnerRole: this._partnerRole(),
        oppMin: oppMinOf(this.hands),
        myRest: null, myPlay: null,
        myHandCount: minHands(this.hands[0], this.level, { budget: 80 }),
      }, 'pass'));
    }
    this._pass(0, passFlags);
    return { ok: true };
  }

  /** 非自动模式下，轮到 AI 时自动走一步（带节奏延迟；接管模式走拟人抖动） */
  _aiDrive() {
    /* fix133：存档重放期间拦下 AI 定时器——重放自己喂每一步，
     * 重放完由 UI 统一渲染后重新驱动，否则排队的旧定时器会连出乱手 */
    if (this._resuming) return;
    if (this.phase !== PHASE.PLAY || this.turn === 0 || this.isOver() || this._driving) return;
    this._driving = true;
    const delay = this.humanPace ? this._paceDelay(null) : (this.auto ? 0 : 500);
    setTimeout(() => { this._driving = false; this.aiStep(); }, delay);
  }

  aiStep() {
    if (this.phase !== PHASE.PLAY || this.isOver()) return null;
    const seat = this.turn;
    if (seat === 0 && !this.aiSeat0) return null;   // 定时器竞态防护：轮到人类位时定时器可能晚到
    if (!this.ais[seat]) return null;
    if (++this._steps > 2000) { this.addLog('⚠ 超过 2000 步强制结束（规则引擎可能死循环）'); this.finished = [...this.finished, ...[0,1,2,3].filter(x=>!this.finished.includes(x))]; return this._settle(); }
    const ai = this.ais[seat];
    const ctx = {
      hand: this.hands[seat], last: this.lastPlayer === seat ? null : this.last,
      /* fix93：我是当前最大时上面把 last 置 null（当领出用），但"这轮牌权是靠
       * 什么拿到的"要单独告诉引擎——技巧页《炸完不送小单——白炸》靠它判断。 */
      lastWon: this.lastPlayer === seat ? this.last : null,
      /* fix94：本局进贡数（1=单贡 / 2=双贡）。技巧页《双贡局首攻出单张》讲的是
       * "双方都进过贡＝都弱势"这个局面，以前引擎完全读不到进贡状态，
       * 那条技巧只能被"开局领最小牌探路"冒名引用（假引用）。 */
      tributeCount: this.tributes.filter(t => t.kind === 'tribute').length,
      tributeToPartner: this.tributes.filter(t => t.kind === 'tribute' && t.to === 2).map(t => t.card),
      lastPlayer: this.lastPlayer, nextSeat: this._nextAlive(seat),
      nextCount: this.handCountOf(this._nextAlive(seat)),
      counts: [0, 1, 2, 3].map(s => this.handCountOf(s)),
      totalLeft: this.hands.reduce((a, h) => a + h.length, 0), history: this.history,
      passes: this.passLog,
    };
    const t0 = Date.now();
    /* 2026-11-22（fix36）：decide 抛异常不再让整局卡死——兜底按"最小合法跟牌/最小领出"走，
     * 保证回合永远能推进；异常打进日志便于定位。 */
    let play = null;
    try { play = ai.decide(ctx); }
    catch (err) {
      this.addLog(`⚠ AI(seat${seat}) decide 异常已兜底：${err.message}`);
      try {
        const cands = legalPlays(ctx.hand, ctx.last, this.level);
        play = cands.sort((a, b) => a.cards.length - b.cards.length)[0] || null;
      } catch { play = null; }
    }
    const ms = Date.now() - t0;
    if (!play) { this._pass(seat); return { seat, action: 'pass', ms }; }
    /* fix109：AI 已经在 combo 里声明了牌型（尤其三带二的"三头"），必须原样采用；
     * 只按牌面反推最强声明会把"三个10带对J"改判成"三个J带对10"，AI 的评估全白算。 */
    const combo = this._findCombo(play.cards, ctx.last, play);
    if (!combo) { this._pass(seat); return { seat, action: 'pass', ms, note: 'AI 内部异常，自动过' }; }
    const flags = {};
    // AI 的判断依据（回放/复盘要能看到"它为什么这么打"，不再是个黑箱）
    // 2026-11-11 v0.13：回放里这句要能读懂——用句号断开，不用分号堆标签
    if (play.why && play.why.length) flags.reason = play.why.slice(0, 2).map(x => String(x).replace(/；$/, '')).join('。');
    // AI 对家如果压了人类搭档……这里 seat 是对家自己；记录它的高光
    this._apply(seat, combo, flags);
    return { seat, action: 'play', combo, ms };
  }

  _findCombo(cards, last, declared = null) {
    const cands = legalPlays(cards, last, this.level);
    if (!cands.length) return null;
    cands.sort((a, b) => b.cards.length - a.cards.length);
    const exact = cands.filter(c => c.cards.length === cards.length);
    if (!exact.length) return cands[0];
    /* fix109：AI 传了声明就优先用同牌同型的那一手；人类位不传，仍走 fix105
     * "同张数多解取最强声明"的口径（玩家点牌时候选本就可能是多种读法）。 */
    if (declared && declared.t) {
      const same = (a, b) => a.cards.length === b.cards.length && a.cards.every(c => b.cards.includes(c));
      const eq = (c, k) => declared[k] == null || c[k] == null || c[k] === declared[k];
      const hit = exact.find(c => c.t === declared.t && same(c, declared)
        && eq(c, 'rank') && eq(c, 'trio') && eq(c, 'pair') && eq(c, 'high') && eq(c, 'len'));
      if (hit && canBeat(hit, last, this.level)) return hit;
    }
    /* fix105（2026-12-20，用户截图"JJJ不能压三个J（其中一张逢人配）"）：
     * 同一组牌有多个同张数合法解时（例：{J,J,J,10,10,♥8=逢人配} 既可读成
     * 三个10带对J、也可读成三个J带对10），旧版直接取 exact[0]（枚举序里
     * 三头最小那解）——牌面显示"三个10带对J"，引擎却按错的三头去比大小，
     * 反过来以为手上的 JJJ 能压"三个J"。按能压过对方的最强声明取：
     * canBeat 对同型比点数、跨型比层级，三带二只比三头（逢人配配进三头
     * 的那解三头更大，才是玩家真正的出法）。 */
    let best = exact[0];
    for (const c of exact) if (canBeat(c, best, this.level)) best = c;
    return best;
  }

  _broke(cards) {
    return this._brokeOf(this.hands[0], cards);
  }
  /** 用"出牌前的手牌"判断这手拆了什么（回放点评要用历史手牌，不能用当前手牌）
   *  fix57-A（2026-12-01，用户截图"哪里拆了顺子6啊/哪里有拆什么结构啊"）：
   *  旧版用 groupsOf 贪心分组——4..A 连段被并成"一条 11 张顺"、顺子抽走一张 6
   *  剩两张 6 被说成"拆对6"，把按最佳组牌整组出的手虚报成拆结构。改用
   *  brokeWhat（与提示打分同一套 arrange 口径：整组拿走不算拆、三带二整对
   *  拿走不算拆、散张同点补位不算拆）。 */
  _brokeOf(hand, cards) {
    try { return brokeWhat(hand, cards, this.level); } catch { return null; }
  }
  _gn(k) { return { bomb: '炸弹', run: '顺子', triplet: '三张', pair: '对子' }[k]; }
  /** 手牌分组（复用 coach/hand-view 的纯函数部分由 UI 调；这里只需要 kind 判定） */
  _groups(seat) {
    // 延迟 import 避免循环；用简单实现
    return groupsOf(this.hands[seat], this.level);
  }

  _teachHook(seat, combo) {
    for (const c of combo.cards) this.seen[c]++;
    this.mem.play({ seat, cards: combo.cards, combo });
    this._memLine = memoryLine(this.seen, this.hands[0], this.level);
    this.emit('mem', { line: this._memLine, tracker: this.tracker() });
    let tip = null;
    /* fix132：对家这一手直接出完时 hands[2].length===0，不能说"搭档只剩 0 张了" */
    if (seat === 2 && this.hands[2].length === 0) tip = '搭档已经走完了，接下来靠你自己抢牌权';
    else if (seat === 2 && this.hands[2].length <= 2) tip = `搭档只剩 ${this.hands[2].length} 张了，准备好让他上手`;
    else if (seat === 2) tip = '对家出牌：同队，一般不硬压，留着控场';
    const mt = memoryTip(combo, this.seen, this.hands[0], this.level);
    if (mt && seat !== 0) tip = tip ? `${tip}｜${mt}` : mt;
    const sg = readSignals(this.history, this.level, 0).filter(x => x.seat !== 2).slice(0, 1);
    if (sg.length && seat !== 0) tip = tip ? `${tip}｜读牌：${sg[0].text}` : `读牌：${sg[0].text}`;
    // （注意：这里的出牌已在 _apply 里记入 matchLog，不能再记一遍——重复记录会虚增对家的主动上手次数）
    this._lastTeach = tip;
    if (tip && seat !== 0) this.emit('teach', { text: tip });
  }

  /** v100：把"轮到我那一刻"的 AI 建议连同判定快照存成可回查的数据。
   *  出牌步与不要步共用——同一口径不许两套实现（fix91）。快照只存数据不存行为，
   *  一年后用最新引擎在同一局面重算才不会被版本绑死（fix98）。 */
  /** 我拿到牌权的那一手（含接风后 last 已清空的情形）——fix93/fix119：
   *  "炸完不送小单"要靠它判断牌权是不是炸弹换来的。 */
  _lastWonByMe() {
    if (this.last && this.lastPlayer === 0) return this.last;
    if (!this.last && this.lastWonCombo && this.lastWonCombo.seat === 0) return this.lastWonCombo.play;
    return null;
  }

  _captureAdvice(adv) {
    return {
      text: adv?.text || '',
      full: adv?.text || '',
      story: Array.isArray(adv?.story) ? [...adv.story] : [],
      reasons: Array.isArray(adv?.reasons) ? [...adv.reasons] : [],
      pass: !!adv?.pass,
      label: adv?.combo ? comboText(adv.combo, this.level) : '不要',
      cards: adv?.combo?.cards ? [...adv.combo.cards] : null,
      snap: {
        hand: [...this.hands[0]],
        last: this.last ? { ...this.last, cards: [...(this.last.cards || [])] } : null,
        lastPlayer: this.lastPlayer,
        lastWon: this._lastWonByMe(),
        counts: [0, 1, 2, 3].map(s => this.hands[s].length),
        totalLeft: this.hands.reduce((a, h) => a + h.length, 0),
        passes: this.passLog.map(p => ({ ...p })),
        seen: [...this.seen],
        tributeCount: this.tributes.filter(t => t.kind === 'tribute').length,
        tributeToPartner: this.tributes.filter(t => t.kind === 'tribute' && t.to === 2).map(t => t.card),
      },
    };
  }

  _pass(seat, flags = {}) {
    this.passCount++;
    this.addLog(`${this._name(seat)} 过`);
    // 记下"谁在哪一手上不要"：这是公开信息，AI 靠它推断"这家压不住这一型的这一档"
    if (this.last) {
      this.passLog.push({
        seat, t: this.last.t, rank: this.last.rank ?? null,
        len: this.last.len ?? null, trio: this.last.trio ?? null, pair: this.last.pair ?? null,
        /* fix109：顺子/连对/钢板/同花顺的牌点存在 high 里，旧版只记 rank=null，
         * AI 的"不要推断"对这四类牌型整段失效（连大顺子都当成压不住）。 */
        high: this.last.high ?? null,
        total: this.last.cards ? this.last.cards.length : null,
      });
    }
    this.matchLog.pass({ seat, last: this.last });
    /* v100 图6：玩家"不要"也要存当时的 AI 建议——旧版只有出牌步记 advice，
     * 回放 pass 步只有"你不要"、看不到当时引擎建议什么（用户点名要补全）。 */
    this._rec({ kind: 'pass', seat, advice: seat === 0 ? (flags.advice ?? null) : null });
    this.emit('pass', { seat });
    // 一圈要不要结束：数"还没表态的活人"。lastPlayer 可能已出完（不在 _alive 里），
    // 所以他出完后的最后一手要等所有活人都表态过才算一圈走完。
    const waiters = this._alive().filter(s => s !== this.lastPlayer);
    if (this.last && this.passCount >= waiters.length) {
      const leader = this.lastPlayer;
      const by = leader;
      /* fix119：接风清空 last 之前留住这一墩的赢牌——否则"炸完不送小单"
       * 拿不到牌权来源（fix93 的 lastWon 永远为 null，规则等于死代码）。 */
      this.lastWonCombo = { seat: leader, play: this.last };
      this.last = null; this.lastPlayer = null; this.passCount = 0;
      if (this.hands[leader].length === 0) {
        // v0.15 接风修正：领出者已经出完牌、且这一手没人要（全员过）
        // → 才由其对家接风（座位配对 (0,2)/(1,3)，如左手AI头游 → 右手AI接风）
        const partner = (leader + 2) % 4;
        this.turn = this.hands[partner].length > 0 ? partner : this._nextAlive(leader);
        this.addLog(`${this._name(this.turn)} 接风（${this._name(leader)} 的牌没人要，其搭档拿回牌权）`);
      } else {
        this.turn = leader;
        this.addLog(`${this._name(leader)} 接风，重新领出`);
      }
      this._rec({ kind: 'renew', seat: this.turn, by });
      this.emit('renew', { seat: this.turn, by });
      if (by === 2) this.emit('partner', { type: 'feed_ok' });
    } else this.turn = this._nextAlive(seat);
    this.emit('turn', { seat: this.turn });
    this._aiDrive();
    if (this.auto && this.turn === 0) setTimeout(() => this._autoLoop(), 0);
  }

  _apply(seat, combo, flags = {}) {
    this.lastPlayerBefore = this.lastPlayer;
    const cs = combo.cards;
    this.hands[seat] = this.hands[seat].filter(c => !cs.includes(c));
    this.history.push({ seat, cards: cs, combo, at: this.finished.length });
    // 回放：记录这一步（含四家剩余手牌），复盘时能看到"当时大家手里都是什么"
    const voluntaryRec = !!this.last && this.lastPlayerBefore !== seat;
    this._rec({ kind: 'play', seat, cards: cs, combo, voluntary: voluntaryRec,
      auto: seat !== 0, finish: this.hands[seat].length === 0 ? seat : null,
      hint: seat === 0 ? (flags.hint ?? null) : null,
      hintCards: seat === 0 ? (flags.hintCards ?? null) : null,
      advice: seat === 0 ? (flags.advice ?? null) : null,   // fix98：回放要"完整建议 + 同局面重算"
      reason: seat === 0 ? null : (flags.reason ?? null) });
    // 日志：是否主动上手
    const forced = this.lastPlayerBefore === seat || (this.last && this.lastPlayerBefore !== seat && seat !== this.lastPlayerBefore && false);
    const voluntary = !!this.last && this.lastPlayerBefore !== seat;   // 主动越牌上手
    this.matchLog.play({ seat, cards: cs, combo, voluntary, flags });
    /* fix97/fix123/124：全新一墩的第一手出牌（上一手被过完、last 已清空）→ 轮次 +1。
     * 初值 0：首墩领出后 = 1（第 1 轮），与页面「从第 1 轮起算」同一口径。
     * 跟牌（last 还在）不递增；接风后 last=null，下一手领出自然算下一轮。 */
    if (!this.last) { this.trickNo++; this.lastWonCombo = null; }
    this.last = combo; this.lastPlayer = seat; this.passCount = 0;
    /* 报牌（官方规则）：出完一手后剩 10 张及以下，应报出牌张数——
     * 这是公开信息，对手据此判断"该管了"（口诀"五要管，六必治"的前提）。 */
    const restN = this.hands[seat].length;
    const report = restN > 0 && restN <= 10 ? `（报牌 ${restN} 张）` : '';
    this.addLog(`${this._name(seat)} 出 ${comboText(combo, this.level)}${report}`);
    if (report) this.emit('report', { seat, n: restN });
    this.emit('play', { seat, combo, cards: cs, rest: this.hands[seat].length });
    this._teachHook(seat, combo);
    if (seat === 0 && flags.breaks) this.emit('teach', { text: `提醒：这手拆了${flags.breaks}，拆完它就没了，后面只能当散牌一张张走` });
    if (this.hands[seat].length === 0) {
      this.finished.push(seat);
      this.matchLog.setFinished([...this.finished]);
      /* 几游显示（2026-11-16 用户需求）：出完就标明头游/二游/三游/末游 */
      const RANKS_CN = ['头游', '二游', '三游', '末游'];
      const rk = RANKS_CN[this.finished.length - 1] ?? `第${this.finished.length}名`;
      this.addLog(`🏁 ${this._name(seat)} 出完——${rk}`);
      this.emit('finish', { seat, rank: this.finished.length, rankText: rk });
      // 亮牌规则（2026-11-12 用户反馈）：只要我已经出完、而对家还没出完，
      // 就能看到对家的牌（不限于头游——官方"队友亮牌"精神：出完牌的人看搭档）
      if (seat === 0 && !this.revealPartner && this.hands[2].length > 0) {
        this.revealPartner = true;
        this.addLog('👁 你已出完：对家的牌对你亮出');
        this.emit('reveal', { seat: 2, cards: [...this.hands[2]] });
      }
      if (seat === 2) this.emit('partner', { type: this.finished.length === 1 ? 'win' : 'feed_ok' });
      if (this.isOver()) return this._settle();
      // v0.15 接风修正：出完 ≠ 立刻接风。最后一手还摆在桌上，
      // 其他人有权压这一手；只有这一圈大家都过（没人要），才轮到对家接风
      // （官方规则："任意玩家出完手牌后，若没有其他玩家跟牌则他的队友得到优先出牌权"）。
      // renew 分支在 _pass 里处理"全员过 → 对家接风"。
    }
    this.turn = this._nextAlive(seat);
    this.emit('turn', { seat: this.turn });
    this._aiDrive();
    if (this.auto && this.turn === 0) setTimeout(() => this._autoLoop(), 0);
  }

  /* ══════════════ 复盘回放 ══════════════ */

  /** 回放时间线：每步都带四家手牌快照（上帝视角） */
  buildTimeline() {
    return this.replay.map(s => ({ ...s }));
  }

  /** 我在某一手的问题标注（把 matchLog 的判定映射到回放步号上） */
  mistakes() {
    const plays = this.matchLog.all().plays;
    const playSteps = this.replay.filter(s => s.kind === 'play');
    const out = [];
    plays.forEach((p, k) => {
      const step = playSteps[k];
      if (!step || p.seat !== 0) return;         // 只看人类位自己的问题
      /* fix43：打的就是 AI 当时建议的那几手 → 不列问题（跟"和AI一致就是
       * 非常合理"一致；问题标注里"这手拆了X"尤其容易和提示自相矛盾） */
      const hc = step.hintCards;
      if (sameCards(p.cards, hc)) return;
      const probs = [];
      if (p.stolePartnerWin) probs.push({ level: 'bad', text: '压了对家快走完的牌，抢走了他的头游' });
      if (p.missedYield) probs.push({ level: 'bad', text: '对家更需要牌权，这手该让他' });
      if (p.missedFeed) probs.push({ level: 'warn', text: '对家这里能接得住，你没喂他' });
      if (p.breaks) probs.push({ level: 'warn', text: `这手拆了${p.breaks}` });
      if (probs.length) {
        out.push({ step: step.i, handNo: k + 1, cards: [...p.cards], combo: p.combo, t: p.t, probs });
      }
    });
    return out;
  }

  /**
   * 逐手点评：复盘时回答"我这一步到底给得对不对、配合到不到位"。
   * 用回放里"出牌前的手牌快照"复算，而不是猜——所以能看到手数变化、
   * 有没有拆结构、对家这个型接不接得住、对手剩几张时该不该压。
   * @returns {Map<number,{grade:'good'|'ok'|'warn'|'bad',lines:Array<{g:string,t:string}>}>}
   */
  stepNotes() {
    if (this._stepNotes) return this._stepNotes;
    const tl = this.replay;
    const notes = new Map();
    let owner = null;                 // 桌面这手是谁的牌
    let lastPlay = null;              // 桌上最近的一个 play 步（含 combo 与当时手牌）
    for (let i = 0; i < tl.length; i++) {
      const st = tl[i];
      if (st.kind === 'renew') { owner = null; lastPlay = null; continue; }
      /* fix107（2026-12-22，用户"逐手点评应该对我的不要也进行点评，不要的是不是合理"）：
       * pass 步不改变桌面归属（owner/lastPlay 保持），但也要出一份评级，
       * 用当时存的 advice.pass（同一把尺，不事后翻案）判"不要"是否合理。 */
      if (st.kind === 'pass' && st.seat === 0) {
        notes.set(i, this._judgePass(lastPlay || st, st, owner));
        continue;
      }
      if (st.kind !== 'play') continue;
      if (st.seat === 0) {
        /* fix58-7b：第一步出牌的 prev 不能回退到 tl[0]（deal 事件的手牌快照是
         * 发牌时的 27 张）——直接用 st 自己（play 事件带的就是"出牌前"快照），
         * 否则②里"对家剩几张"全按发牌时的旧账算，配合点评整段失真。 */
        const note = this._judgeStep(lastPlay || st, st, owner);
        // 复算"这步应该出什么"：该打的牌没打也算失误（v0.16）——
        // 打得"不亏"（手数没推进）但引擎有能省一手的更准打法 → warn + 给出正确答案
        const fix = this._betterPlay(lastPlay || st, st);
        /* fix43：打的就是 AI 当时建议的那几手时，不再做"该打的牌没打"升级——
         * _betterPlay 是事后复算，跟出牌那一刻的 hint 有微小差异，拿它翻案
         * 就成了"AI 建议你出4，复盘又说你该出4以外的牌"的自相矛盾。 */
        const asSuggested = sameCards(st.cards, st.hintCards);
        if (fix && !asSuggested && comboText(fix.combo, this.level) !== comboText(st.combo, this.level)) {
          if (note.grade === 'bad' || note.grade === 'warn') note.fix = fix;
          else if (note.grade === 'ok' && st.hands[0].length > 0
            && /手数|走完/.test(fix.text)) {
            note.grade = 'warn';
            note.lines.push({ g: 'warn', t: `${fix.text}——该打的牌没打，这一步也算失误` });
            note.fix = fix;
          }
        }
        notes.set(i, note);
      }
      owner = st.seat;
      lastPlay = st;
    }
    this._stepNotes = notes;
    return notes;
  }

  /** 单步判断：合理 / 不合理 + 配合对家的情况 */
  _judgeStep(prev, st, owner) {
    const lines = [];
    let grade = 'ok';
    // 2026-11-15（用户实例：按 AI 建议出级牌，复盘却判"不合理，手数 6→7"——
    // 和提示自相矛盾）：出牌时记录过当时的 AI 建议（step.hintCards）。
    // 打的就是建议那几手 → 手数上涨/拆结构是"用牌权换的"，封顶 warn 并说明，
    // 不再判"不合理"。
    const playedAsSuggested = sameCards(st.cards, st.hintCards);
    const worse = (g) => {             // 只往更差的方向降级
      const rank = { good: 0, ok: 1, warn: 2, bad: 3 };
      if (rank[g] > rank[grade]) grade = g;
    };
    // 只有降级路径会把 grade 从 'ok' 往下走；反方向（ok→good）在 lines 收集完后统一升级，
    // 这样"合理"不会再恒为 0（2026-11-11 修复）
    const better = () => {
      if (grade === 'ok') grade = 'good';
    };
    const handBefore = prev.hands[0];
    const handAfter = st.hands[0];
    const before = minHands(handBefore, this.level, { budget: 25 });
    const after = minHands(handAfter, this.level, { budget: 25 });
    const gain = before - after;

    // ① 这手对"我自己"的价值
    if (handAfter.length === 0) { better(); lines.push({ g: 'good', t: '这一手直接走完，没有更好的选择' }); }
    else if (gain > 0) { better(); lines.push({ g: 'good', t: `手数 ${before}→${after}，这手把牌走薄了` }); }
    else if (gain < 0) { worse('bad'); lines.push({ g: 'bad', t: `手数 ${before}→${after}，这手反而把自己拆散了` }); }
    else lines.push({ g: 'ok', t: `手数还是 ${before}，不亏但也没推进` });

    const brk = this._brokeOf(handBefore, st.cards);
    if (brk) {
      // 拆牌不一定不合理——看拆完换来了什么（口诀：防守阶段对A对K该拆就拆，拆牌换牌权是合理的）
      const oppMinB = oppMinOf(prev.hands);
      const pressedOpp = owner != null && owner % 2 === 1;
      if (pressedOpp && (oppMinB <= 4 || gain >= 0)) {
        better();
        lines.push({ g: 'good', t: `这手拆${brk}拆得值：压住对手的关键牌、手数也没亏——拆牌换牌权是合理的` });
      } else if (owner === 2) {
        // 2026-11-11：压对家还拆牌不再一律判"不合理"——如果手数确实降了（牌变整了），
        // 只是提醒"非必要别压自家"；手数没降甚至涨了才是真损失
        if (gain > 0) {
          worse('warn');
          lines.push({ g: 'warn', t: `压了对家的牌还拆了${brk}——虽然手数 ${before}→${after} 变整了，但非必要别压自家：对家被抢了牌权还得重新找机会` });
        } else {
          worse('bad');
          lines.push({ g: 'bad', t: `压对家的牌还拆了${brk}——双重损失：牌权从自家手里抢走，结构也没了` });
        }
      } else if (gain < 0) {
        worse('bad');
        lines.push({ g: 'bad', t: `拆了${brk}，手数还从 ${before} 涨到 ${after}——这手拆亏了` });
      } else if (gain > 0) {
        /* fix43（2026-11-24，用户截图：领出拆结构、手数 11→9 明明变薄了，
         * 却被落进"只是随手拆的话，它后面只能当散牌一张张走"——自相矛盾。
         * 口诀"拆牌不是罪，看拆完换来了什么"：手数下降就是拆得值。 */
        better();
        lines.push({ g: 'good', t: `这手是从${brk}里拆的，但手数 ${before}→${after} 反而变薄了——拆完整体更快走，拆得值` });
      } else {
        worse('warn');
        lines.push({ g: 'warn', t: `拆了${brk}——如果这手是为了拿牌权或走关键一手就值；只是随手拆的话，它后面只能当散牌一张张走` });
      }
    }

    // ② 配合：这一手和对家是什么关系
    /* fix58-7（2026-12-01，img6b"复盘的逐手点评加上配合对家情况的点评"）：
     * 配合点评按对家剩牌三档展开——已走完（单打抢权口径）/剩 1~2 张（喂头游
     * 口径）/还深（接口口径）——每档都把"对家当时的牌"作为账算出来。 */
    const pLeft = prev.hands[2].length;
    if (owner === 2 && handAfter.length > 0) {
      if (pLeft <= 3) { worse('bad'); lines.push({ g: 'bad', t: `对家只剩 ${pLeft} 张，这手压的是自家人的牌——他本来这一轮就能走` }); }
      else { worse('warn'); lines.push({ g: 'warn', t: `压了对家的牌：牌权从他手里被抢走，他还得重新找机会上手（他当时还有 ${pLeft} 张——自家中盘抢权更要掂量，让对家先发力往往是双赢）` }); }
    } else if (owner === null || owner === undefined) {
      // 我领出：看对家当时接不接得住（用当时的真实手牌算，不是猜）
      const pHand = prev.hands[2];
      const leadOrd = orderOfRank(st.combo.trio ?? st.combo.rank ?? 0, this.level);
      const oppLive2 = [prev.hands[1].length, prev.hands[3].length].filter(x => x > 0);
      const oppMin2 = oppLive2.length ? Math.min(...oppLive2) : 99;
      if (pLeft === 0) {
        /* fix61-C（2026-12-02，img12"我是争取三游哪里还有二游机会，左手AI和对家都走完了"）：
         * "冲二游"要按当时实际已走完的人数说——二游已有人就别再喊冲二游。 */
        const doneCnt = [0, 1, 2, 3].filter(s => prev.hands[s].length === 0).length;
        const aimTxt = doneCnt >= 2 ? '冲三游' : '冲二游';
        if (st.combo.t === 'single' && leadOrd <= 10 && oppMin2 > 8) {
          worse('warn');
          lines.push({ g: 'warn', t: `对家已经走完，现在是你单打——领小单张出去牌权多半丢，该用整组/大牌自己抢权${aimTxt}` });
        } else {
          better();
          lines.push({ g: 'good', t: `对家已经走完，这手你单打——用整组/大牌自己抢权、防对手跑，${aimTxt}的路子对` });
        }
      } else if (pLeft <= 2) {
        if (st.combo.t === 'pair' || (st.combo.t === 'single' && leadOrd <= 12)) {
          better();
          lines.push({ g: 'good', t: `对家只剩 ${pLeft} 张——领${st.combo.t === 'pair' ? '对子，他很可能是一手对子，一把接走头游' : '小单张，他一张大的就能接走'}——送他头游的正着` });
        } else {
          lines.push({ g: 'ok', t: `对家只剩 ${pLeft} 张——这手没按喂他的路走，下一手记得把牌权还给他（小对/小单正是他接得住的牌）` });
        }
      } else if (pHand.length > 0 && pHand.length <= 12) {
        const canFollow = legalPlays(pHand, st.combo, this.level).length > 0;
        if (canFollow) { better(); lines.push({ g: 'good', t: `对家接得住这个型（他当时还有 ${pHand.length} 张）——这手给他留了接口` }); }
          else if (pHand.length <= 8) {
          worse('warn');
          lines.push({ g: 'warn', t: `对家这个型接不住（他剩 ${pHand.length} 张），这手没给他留接口` });
        }
      } else if (pHand.length > 12) {
        /* fix62-C（2026-12-02，img5"逐手点评缺乏配合对家水平的评价"）：
         * 对家还深时也要给一句配合账——自家跑牌和给对家留接口并不冲突。 */
        lines.push({ g: 'ok', t: `对家还有 ${pHand.length} 张、牌局还在中盘——这手自己跑不亏；牌权要是丢了，下一手记得用小对/小单给对家留接口，他接住就少一个人卡你` });
      }
    } else if (owner !== 0) {
      const oppLeft = prev.hands[owner].length;
      if (oppLeft <= 2) { better(); lines.push({ g: 'good', t: `对手只剩 ${oppLeft} 张，这手压住了——必须压` }); }
      else { better(); lines.push({ g: 'good', t: `压住了 ${this._name(owner)} 的牌，牌权抢回来了` }); }
      if (pLeft > 0 && pLeft <= 2) {
        lines.push({ g: 'good', t: `对家只剩 ${pLeft} 张——这手牌权到手后，下一手领出记得喂他（小对/小单正是他接得住的牌）` });
      } else if (pLeft <= 12) {
        /* fix62-C（img5"逐手点评缺乏配合对家水平的评价"）：压对手后补一句
         * 对家账——牌权在自己手里，下一手的领出方向决定配合成不成。 */
        const pHand2 = prev.hands[2];
        const canFeed = pHand2.length > 0 && legalPlays(pHand2, null, this.level)
          .some(c => ['single', 'pair'].includes(c.t) && orderOfRank(c.trio ?? c.rank ?? 0, this.level) <= 10);
        lines.push({ g: 'ok', t: canFeed
          ? `压住对手后牌权在你手——对家还有 ${pLeft} 张、他手里有小对/小单能接：下一手领出优先给他留接口`
          : `压住对手后牌权在你手——对家还有 ${pLeft} 张，但他手里未必有小牌接：下一手领出走自己最顺的型更稳` });
      }
    }

    // ③ 残局禁忌：对手剩几张时出错了型（已走完的 0 张对手不算；压牌只算 warn，领出才是 bad）
    const oppLive = [prev.hands[1].length, prev.hands[3].length].filter(x => x > 0);
    const oppMin = oppLive.length ? Math.min(...oppLive) : 99;
    const rule = endgameRule(oppMin);
    if (rule && rule.avoid.includes(st.combo.t)) {
      /* fix61-C（2026-12-02，img13"我也只剩两个单张，我当然只能出单张了，这里的点评不合理"）：
       * 残局禁忌只罚"有得选还选错"——手里已经凑不出他一个人接不了的型
       * （只剩单张可出）时，出单张是唯一选择，不扣分、只提醒当时的账。 */
      const altExists = legalPlays(prev.hands[0], null, this.level)
        .some(c => !rule.avoid.includes(c.t));
      if (!altExists && owner == null) {
        lines.push({ g: 'ok', t: `对手只剩 ${oppMin} 张——${rule.why}；不过你当时手里已经凑不出别的型（只剩单张可出），这手出单张是唯一选择` });
      } else if (owner == null) { worse('bad'); lines.push({ g: 'bad', t: rule.why }); }
      else { worse('warn'); lines.push({ g: 'warn', t: `压牌抢牌权没错，但压完领出要小心——${rule.why}` }); }
    }

    // ④ 大牌早用：全场还剩一大半牌就把王/级牌砸出去
    const leftTotal = prev.rest.reduce((a, b) => a + b, 0);
    /* fix141：单张 rank 对级牌就是它的自然点数（打 5 → 5、打 2 → 15），
     * 旧判据 rank >= 16 只认王，级牌单张永远漏判（注释写着"王/级牌"）。
     * 按比较序 orderOfRank ≥ 16 = 级牌(16)/王(17,18)，与全仓库同一口径。 */
    if (leftTotal > 24 && st.combo.t === 'single' && orderOfRank(st.combo.rank, this.level) >= 16) {
      worse('warn'); lines.push({ g: 'warn', t: '牌还很早，这张大牌现在出，后面就少一张控场的牌' });
    }
    // ⑤ 与 AI 当时建议一致：不判"不合理"（2026-11-15）
    if (playedAsSuggested && (grade === 'bad' || grade === 'warn')) {
      grade = 'ok';
      /* fix43（2026-11-24，用户"我和AI建议一致还说我拆结构偏早偏软，胡说八道，
       * 和AI一致就是非常合理啊"）：2026-11-15 只把 grade 降回 ok，warn/bad 的
       * 批评句子还留在点评里，跟"正是AI建议"并排出现，玩家看到的就是自相矛盾。
       * 打的就是建议那几手——AI 打分时已把这些代价算进去：删掉矛盾批评，
       * 只留事实句（手数变化、配合情况），再补一句结论。 */
      const kept = lines.filter(l => l.g !== 'warn' && l.g !== 'bad');
      lines.length = 0;
      lines.push(...kept, { g: 'good', t: '这一手正是 AI 当时的建议——手数/拆结构的代价它打分时都算过，是拿牌权或时机换的，不算失误' });
    }
    return polishZeroIn({ grade, lines });
  }

  /**
   * fix107：单步点评"我不要"是否合理。
   * 尺子与实时提示一致：当时 advice.pass 就是"不要"，则判合理（不事后翻案）；
   * 当时建议出牌却不要，则按桌面归属/对手剩牌/对家配合分级，并给出当时建议。
   */
  _judgePass(prev, st, owner) {
    const lines = [];
    const adv = st.advice;
    /* pass 步自身快照就是"不要"那一刻的各家剩牌（比 lastPlay 的出牌前快照新一手） */
    const pLeft = st.hands?.[2]?.length ?? 0;
    const oppMin = Math.min(...[1, 3].map(s => st.hands?.[s]?.length ?? 99));
    if (!adv) {
      return { grade: 'ok', lines: [{ g: 'ok', t: `这轮选择不要（旧存档没留当时的建议，无法判定合不合理）` }] };
    }
    const suggested = adv.cards?.length ? (adv.label || comboText({ cards: adv.cards, t: 'single' }, this.level)) : null;
    const asSuggested = !!adv.pass;
    if (asSuggested) {
      lines.push({ g: 'good', t: `当时 AI 也建议不要——${adv.text || '这手不值得压'}，放过去是对的` });
      return { grade: 'good', lines };
    }
    /* 当时 AI 建议出牌、玩家却不要：按桌面归属与配合分级 */
    let grade = 'warn';
    if (owner === 2) {
      if (pLeft <= 3) {
        lines.push({ g: 'good', t: `对家只剩 ${pLeft} 张，不要是对的——不抢自己人快走完的牌权，让他继续出` });
        return { grade: 'good', lines };
      }
      lines.push({ g: 'ok', t: `桌上是对家的牌，不要也没错（他还有 ${pLeft} 张，让他先发力）；不过当时 AI 建议出 ${suggested || '一手'} 接管牌权` });
      return { grade: 'ok', lines };
    }
    if (oppMin <= 4) {
      grade = 'bad';
      lines.push({ g: 'bad', t: `对手只剩 ${oppMin} 张，这轮不能放——当时 AI 建议出 ${suggested || '一手'} 压住，不要可能让他直接走掉` });
    } else {
      lines.push({ g: 'warn', t: `当时 AI 建议出 ${suggested || '一手'} 拿牌权，你这轮不要把节奏让给了对手` });
    }
    return { grade, lines, fix: suggested ? { text: `当时建议出 ${suggested}` } : null };
  }

  /** 复盘页用：把逐手点评整理成列表（点一条跳回放到那一步，含"不要"步） */
  myPlayNotes() {
    const notes = this.stepNotes();
    const out = [];
    let handNo = 0;
    for (const st of this.replay) {
      if (st.seat !== 0 || (st.kind !== 'play' && st.kind !== 'pass')) continue;
      handNo++;
      const n = notes.get(st.i);
      out.push({
        step: st.i, handNo, kind: st.kind,
        combo: st.kind === 'play' ? st.combo : null,
        cards: st.kind === 'play' ? [...st.cards] : [],
        grade: n ? n.grade : 'ok', lines: n ? n.lines : [],
        fix: n?.fix?.text || null,          // 复算出的"应该出什么"
      });
    }
    return out;
  }

  /**
   * 复盘复算"这步应该出什么"：用出牌前的手牌快照 + 桌面上的牌重挑一遍，
   * 按"手数下降 / 不拆结构 / 大牌代价 / 残局纪律"打分，给出更优的那手。
   * @returns {{combo:object, text:string}|null}
   */
  _betterPlay(prev, st) {
    const lv = this.level;
    const handBefore = prev.hands?.[0];
    if (!handBefore || !handBefore.length) return null;
    const isFree = !(prev.kind === 'play' && prev.seat !== 0);
    const last = isFree ? null : prev.combo;
    const plays = legalPlays(handBefore, last, lv);
    if (!plays.length) return null;
    const before = minHands(handBefore, lv, { budget: 12 });
    const oppMin = oppMinOf(prev.hands);
    const partnerLeft = prev.hands[2].length;
    const totalLeft = (prev.rest || handBefore.map(() => 1)).reduce((a, b) => a + b, 0);
    const tier = (c) => c.t === 'saturn' ? 5 : c.t === 'bomb' ? (c.len >= 6 ? 4 : c.len === 5 ? 2 : 1) : c.t === 'tonghua' ? 3 : 0;
    const bigCost = (p) => { let n = 0; for (const c of p.cards) {
      if (isJoker(c)) n += 9;
      /* fix138：自然2（打非2时）是全场最小的牌，旧版给 6 分比 A(4) 还贵，复盘候选排序
       * 把 2 排到大牌后面；与 guandan-ai.js powerCost 同口径给 0.5。 */
      else { const r = rankOf(c); if (r === lv) n += 7; else if (r === 15) n += 0.5; else if (r === 14) n += 4; }
    } return n; };
    // 候选去重 + 粗排（大牌代价小的在前），只精算前 12 个
    const seenKey = new Set();
    const cands = [];
    for (const p of plays) {
      const k = `${p.t}|${p.rank ?? ''}|${p.high ?? ''}|${p.len ?? ''}|${p.trio ?? ''}`;
      if (seenKey.has(k)) continue;
      seenKey.add(k);
      cands.push(p);
    }
    cands.sort((a, b) => bigCost(a) - bigCost(b) || a.cards.length - b.cards.length);
    let best = null;
    for (const p of cands.slice(0, 12)) {
      const rest = handBefore.filter(c => !p.cards.includes(c));
      const after = minHands(rest, lv, { budget: 8 });
      let s = (before - after) * 30 + p.cards.length * 2;
      const why = [];
      if (rest.length === 0) { s += 500; why.push('出完就走完'); }
      else if (after < before) why.push(`手数 ${before}→${after}`);
      if (this._brokeOf(handBefore, p.cards)) s -= 14;
      if (totalLeft > 20 && tier(p) === 0) s -= bigCost(p) * 0.8;
      if (!isFree && prev.seat === 2 && partnerLeft > 2) s -= 45;   // 压对家非必要不推荐
      if (tier(p) > 0) {
        const must = oppMin <= 2 || rest.length <= 4 || rest.length === 0;
        if (!must) s -= 120; else why.push('对手快走完，这炸必须开');
      }
      if (isFree) {
        // 领出清小牌：先出最小的
        const mx = Math.max(...p.cards.map(c => {
          const ss = suitOf(c); if (ss >= 4) return 18;
          const r = rankOf(c); return r === lv ? 16 : r === 15 ? 2 : r;
        }));
        s += Math.max(0, 12 - mx) * 1.5;
      }
      if (!best || s > best.s) best = { p, s, why };
    }
    if (!best) return null;
    const whyTxt = best.why.length ? best.why.join('、') : '不拆结构、大牌代价最小';
    return polishZeroIn({ combo: best.p, text: `这步应该出 ${comboText(best.p, lv)}——${whyTxt}` });
  }

  _settle() {
    const [a, b, c] = this.finished;
    const winTeam = a % 2;
    const doubleDown = b !== undefined && b % 2 === winTeam;     // 双下：头游+二游同队
    // 升级规则（官方）：双下升 3 级；头游+三游升 2 级；头游+末游升 1 级
    let up;
    if (doubleDown) up = 3;
    else if (c !== undefined && c % 2 === winTeam) up = 2;
    else up = 1;
    this.rankProgress[winTeam] = Math.min(13, this.rankProgress[winTeam] + up);
    this.lastRank = [...this.finished];

    // 打 A 规则（江苏省竞赛规则 2023 版）："胜方过 A 必须一人是上游，另一人不是下游"——
    // 头游+二游（升3）或头游+三游（升2）都算过 A；头游+对门末游（升1）不算，需再打 A。
    // 旧版只认双上（升3）才过 A，把"头游+三游"也拦下了（用户复查规则时发现）。
    // "连 3 局没过 A 退回打 2"是民间/平台变体，官方无此规则 → 默认关闭，
    // 需要 flavors 时传 rules.aFallback = true。
    const atA = this.levelIdx === LEVEL_SEQ.length - 1;
    let matchOver = false, fallback = false;
    if (atA) {
      if (up >= 2) matchOver = true;
      else if (this.rules.aFallback) {
        this.aMiss = (this.aMiss ?? 0) + 1;
        if (this.aMiss >= 3) { fallback = true; this.aMiss = 0; }
      } else this.aMiss = 0;
    } else this.aMiss = 0;
    this._nextLevelIdx = matchOver ? this.levelIdx
      : fallback ? 0
      : Math.min(LEVEL_SEQ.length - 1, this.levelIdx + up);

    const label = doubleDown ? '（双下！）' : '';
    this.addLog(`本局结束：${this._name(a)} 头游${doubleDown ? `、${this._name(b)} 二游` : ''} → ${winTeam === 0 ? '我方' : '对方'} 升 ${up} 级${label}`);
    if (matchOver) this.addLog(`🏆 ${winTeam === 0 ? '我方' : '对方'} 打过 A，整场结束`);
    else if (fallback) this.addLog('⚠ 打 A 连续三局未过（民间规则 aFallback），退回打 2');
    else if (atA) this.addLog(`打 A 未过（头游的对门拿了末游），继续打 A`);

    this._matchOver = !!matchOver;
    this.phase = PHASE.OVER;
    this.turn = -1;
    const feel = partnerFeelScore(this.matchLog, 0, 2, this.mem);
    // 体感分 V2：平滑率值 + 权重归一
    const scorer = this.matchLog.feedTo(new ScoreTracker());
    const feelV2 = scorer.finish();
    const signals = readSignals(this.history, this.level, 0);
    // 掌握度：本局有没有拆结构
    const myPlays = this.matchLog.myPlays(0);
    this.knowledge.update('hand_count', myPlays.every(p => !p.breaks) && this.finished.indexOf(0) <= 1);
    if (myPlays.some(p => p.stolePartnerWin)) this.knowledge.update('feed_partner', false);
    else if (feel.stats.powerCount >= 2) this.knowledge.update('feed_partner', true);
    this.emit('settle', {
      finished: this.finished, winTeam, up, ranks: [...this.rankProgress],
      doubleDown, atA, matchOver, fallback, aMiss: this.aMiss ?? 0,
      level: this.level, levelIdx: this.levelIdx, nextLevel: levelRank(this._nextLevelIdx), nextLevelIdx: this._nextLevelIdx,
      myRank: this.finished.indexOf(0) + 1,
      feel, feelV2, signals,
      knowledge: { hand_count: this.knowledge.get('hand_count'), feed_partner: this.knowledge.get('feed_partner') },
    });
  }

  /* ══════════════ 教学提示 ══════════════ */
  teach() {
    if (this.phase !== PHASE.PLAY || this.turn !== 0) return { text: '还没轮到你，先看他们怎么打。' + (this._lastTeach || ''), reasons: [] };
    const free = !this.last || this.lastPlayer === 0;
    const before = minHands(this.hands[0], this.level, { budget: 80 });
    const memLine = this._memLine;
    /* v0.19（任务 #46）：两家残局先试精确穷举——对手手牌 = 全牌堆 − 我手 − 已出牌
     * 可精确推出，真·minimax 比采样可靠；推不出/超时/不可胜再退回采样近似。
     * fix98：这套回调抽到 guandan-teach.makeEndgameHook，存档重算用同一套，
     * 否则"同一局面两套残局逻辑"（fix91 的老坑）。 */
    const endgame = (plays, b) => makeEndgameHook({
      hand: this.hands[0], hands: this.hands, seen: this.seen,
      counts: [0, 1, 2, 3].map(s => this.hands[s].length),
      last: free ? null : this.last, level: this.level,
    })();
    const alive = this._alive();
    const total = alive.reduce((n, s) => n + this.hands[s].length, 0);
    const r = brainAdvise({
      myHand: this.hands[0], mySeat: 0, last: free ? null : this.last, lastPlayer: this.lastPlayer,
      lastWon: this._lastWonByMe(),   // fix93/fix119：这轮牌权是不是我上一手炸出来的
      tributeCount: this.tributes.filter(t => t.kind === 'tribute').length,   // fix94：1=单贡 2=双贡
      /* v100 图4：贡牌明示——对家收到的贡牌（他手里确定有）、对家贡出的牌（他确定没有），
       * 是记牌器拿不到的硬信息，必须让引擎和解释层看到，才能讲"对家有大牌能收"。 */
      tributeToPartner: this.tributes.filter(t => t.kind === 'tribute' && t.to === 2).map(t => t.card),
      partnerSeat: 2, counts: [0, 1, 2, 3].map(s => this.hands[s].length), totalLeft: total,
      log: this.matchLog, mem: this.mem, seen: this.seen, level: this.level,
      passes: this.passLog,
      endgame: (alive.length === 2 && total <= 20) ? endgame : null,   // v0.19：精确穷举可扛到 20 张（带预算退回）
    });
    const dl = deadRanks(this.seen, this.hands[0]);
    r.memLine = memLine;
    r.deadInHand = this.hands[0].filter(c => dl.includes(rankOf(c))).map(c => RANK_NAME[rankOf(c)] ?? '王');
    r.handCount = before;
    // 2026-11-11 v0.13：提示第一行改成人话结论（"出对10 —— 手数 5→4，外面压不住"），
    // 细节放在 story 里逐条讲；没有 story 的旧路径保持原文本
    if (r.headline) r.text = r.headline;
    else if (!r.text.includes('手') && before) r.text += `（你现在最少 ${before} 手能走完）`;
    return r;
  }

  /** 为什么你那手不好（出牌后调用，用出牌前的手牌快照算） */
  judgeMyPlay(combo, handBefore) {
    const free = !this.last || this.lastPlayer === 0;
    const before = minHands(handBefore, this.level, { budget: 80 });
    const rest = handBefore.filter(c => !combo.cards.includes(c));
    const after = minHands(rest, this.level, { budget: 80 });
    const lines = [];
    if (after > before) lines.push(`这手把手数从 ${before} 涨到 ${after}——拆了结构，后面要更多手才能走完`);
    const t = this.teach();
    /* fix129（全码深扫）：本方法在出牌已生效后调用，此时 this.turn 已移交给
     * 下一家——teach() 会因 turn!==0 早退、返回无 combo/window 的占位对象。
     * 旧版无守卫直接读 t.window/t.combo，两句"搭档窗口/更优选择"点评永远不会
     * 触发（隐性死代码）。加守卫：只有 teach() 真的算出建议时才挂这两句。 */
    const tHasAdvice = !!(t && t.combo && t.combo.cards && t.combo.cards.length);
    if (tHasAdvice && t.window) lines.push(`搭档这边其实有窗口：${comboText(t.window.play, this.level)} 他接得住，你还几乎不亏`);
    if (tHasAdvice && after === before) lines.push(`差别不大，更优的是${comboText(t.combo, this.level)}：${t.reasons[0] || ''}`);
    if (!lines.length) lines.push('这手没问题，判断对了');
    return polishZeroIn({ level: after > before ? 'bad' : after === before ? 'ok' : 'soft', text: lines.join('。'), before, after });
  }
}

/** 手牌分组（与 coach/hand-view 同源逻辑的精简版，给引擎内部用） */
function groupsOf(hand, level) {
  const wilds = hand.filter(c => isWildCard(c, level));
  const pool = hand.filter(c => !isWildCard(c, level));
  const byRank = new Map();
  for (const c of pool) {
    const k = isJoker(c) ? (suitOf(c) === 5 ? 'B' : 'S') : rankOf(c);
    if (!byRank.has(k)) byRank.set(k, []);
    byRank.get(k).push(c);
  }
  const groups = [];
  for (const [k, list] of byRank) {
    if (list.length >= 4) { groups.push({ kind: 'bomb', cards: list }); byRank.delete(k); }
  }
  const ranks = [...byRank.keys()].filter(k => typeof k === 'number').sort((a, b) => a - b);
  let seg = [];
  for (const r of ranks) {
    if (!seg.length || r === seg[seg.length - 1] + 1) seg.push(r);
    else { if (seg.length >= 5) groups.push({ kind: 'run', cards: seg.flatMap(r => byRank.get(r)) }); seg = [r]; }
  }
  if (seg.length >= 5) groups.push({ kind: 'run', cards: seg.flatMap(r => byRank.get(r)) });
  for (const [k, list] of byRank) {
    if (list.length === 3) groups.push({ kind: 'triplet', cards: list });
    else if (list.length === 2) groups.push({ kind: 'pair', cards: list });
  }
  if (wilds.length) groups.push({ kind: 'wild', cards: wilds });
  return groups;
}

/** 单元测试入口（test/probe-v139.mjs）：对手最少张数口径（已走完的对手不算威胁） */
export const __test = { oppMinOf };
