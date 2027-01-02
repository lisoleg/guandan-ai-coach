/**
 * coach/explain.js —— 把"打分算出来的结论"翻译成人话（2026-11-11 v0.13）
 * ============================================================================
 * 为什么要有这一层：
 *   引擎里每个候选都是一堆数字（手数 −1、牌权 +18、拆结构 −70…）。直接把标签
 *   贴到提示上，玩家看到的是"手数 5→4；癞子留着配炸弹"这种电报体——知道结论，
 *   不知道 AI 凭什么这么想。这一层做的是"把推理链讲出来"：
 *
 *     ① 我先把牌数一遍（局面事实：我几手能走完、谁还剩几张）
 *     ② 这手我要什么（主攻/助攻/挡人 → 目标）
 *     ③ 所以我出这一手（收益：手数/牌权/读牌，全部带真实数字）
 *     ④ 为什么不是另一个（备选的代价）
 *     ⑤ 打完之后盯什么（下一步）
 *
 * 纪律：只准说 trace 里真有的事实，绝不编。trace 由 brain.js 在打分时同步收集
 *      （facts 数组），所以文案和真正影响决策的因素一一对应。
 * 纯函数、零副作用，可在 node 里直接测。
 *
 * fix42（2026-11-24，用户"提示的解释尽量用应用技巧页的技巧条目"）：
 *  理由句尽量挂上技巧页条目引用——句尾"（📖《技巧名》）"。玩家看到提示，
 *  就能按名字回技巧页查到这条打法为什么成立。映射表 TIP_REF 按 fact key
 *  写死（个别按 f.n 动态选口诀条目），每个 id 必须真实存在于 tips.js，
 *  test-tip-refs.mjs 守门；每条提示最多 3 个引用，防止一行里全是书名号。
 */
import { comboText, rankOf, suitOf, isJoker, orderOfRank } from '../guandan-core.js';
import { tipTag, tipShortTitle } from './tips.js';
import { cardsLeftText, polishZeroCards, polishZeroIn } from './zero-text.js';

const SEAT = { 0: '你', 1: '右手AI', 2: '对家', 3: '左手AI' };
const TYPE_CN = {
  single: '单张', pair: '对子', triple: '三张', trio2: '三带二', shunzi: '顺子',
  liandui: '连对', gangban: '钢板', tonghua: '同花顺', bomb: '炸弹', saturn: '四大天王',
};

const seatCn = (s) => SEAT[s] ?? `座位${s}`;
export const typeCn = (t) => TYPE_CN[t] ?? t;
const RN = { 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '2' };
const rn = (r) => RN[r] ?? String(r);

/* ── fix42：fact key → 技巧页条目 id（coach/tips.js）────────────────────
 * 值为 id 字符串，或 (f, tr) => id 的动态选择（残局口诀按剩几张选条目）。
 * 不在表里的事实（finish/whole/natural 这类自明的）不挂引用，别硬凑。 */
export const TIP_REF = {
  /* 手数账：出这手让手数怎么变 */
  down: 'hand-count-thinking',
  up: 'hand-count-thinking',
  oneLeft: 'hand-count-thinking',
  finish: 'hand-count-thinking',   // "打完只剩一手，离上游只差一次牌权"
  flat: 'order-clear-junk',
  whole: 'order-clear-junk',   // "现成一整组整着走"＝技巧②成型的组合尽早走掉
  natural: 'wild-is-booster',  // "不动逢人配"＝逢人配是爆点不是补丁
  /* 清散张 / 探路 / 领出顺序 */
  clearLoose: 'order-clear-junk',
  bigTrio2Clear: 'order-clear-junk',
  earlyComboHold: 'order-clear-junk',
  deadPairClear: 'order-clear-junk',   // fix57-E：三带二带死料小对＝清两门最难走的料
  /* 收得回：领小单手里有王 / 领小对手里有大对（fix59-6） */
  recapture: 'order-recapture',
  recapturePair: 'order-recapture',
  recaptureTrio2: 'order-recapture',  // fix78：先用小三带二压、留级牌三带二收牌权
  dumpTinyTrio2: 'order-clear-junk',  // fix80：极小三头是死牌、先抛，大的留下等收牌权
  hardFinisher: 'order-recapture',    // fix78：先走可压的、硬牌殿后收官
  reserveBigger: 'order-recapture',   // v100：先走小的同型、留更大的收官
  tonghuaKeepForCounter: 'bomb-three-places', // fix78：同花顺留作反制/收官
  hardFinisherFirst: 'bomb-three-places',
  bombBackup: 'bomb-three-places',    // fix45-A：反制资产也算进"被压/被炸"的风险账
  /* 拆牌原则 */
  worthBreak: 'break-for-effect',
  leadBreak: 'break-for-effect',
  softRegroup: 'break-for-effect',
  pairFromTrio: 'break-for-effect',   // "三张拆散不值"＝判断标准是效果不是拆没拆
  pairFromTrioFollow: 'break-for-effect', // fix47-A：跟对拆三张同理
  kickerFree: 'break-for-effect',     // fix47-B：同花顺占一张、散两张正好带＝白捡
  bombRisk: 'bomb-three-places',      // fix47-N1：开炸风险账＝炸弹只花在三个地方
  kickerBig: 'break-for-effect',      // fix44-C：带牌越小越好＝拆牌看效果
  leadBigSame: 'order-recapture',     // fix44-B：领出先小后大＝出得收得回的牌
  feedRisk: 'endgame-123',            // fix45-I：对手剩1张禁领小单
  structHit: (f, tr) =>
    (tr && tr.brk && /同花顺|炸弹/.test(tr.brk)) ? 'break-never-three' : 'break-for-effect',
  keepTonghua: 'break-never-three',
  /* 炸弹使用 */
  bombStopBig: 'bomb-three-places',
  winNext: 'bomb-three-places',
  smallBombNoPower: 'bomb-small-early-big-late',  // fix65-B：小炸远端强开拿不到牌权＝小炸及时用大炸留收官
  keepBomb: 'bomb-three-places',
  multiBombSplit: 'bomb-three-places',
  bombBlock: 'bomb-three-places',
  hardLeadEarly: 'bomb-small-early-big-late',
  bombPress: 'bomb-small-early-big-late',
  saturnSplit: 'bomb-small-early-big-late',
  tonghuaKeepEarly: 'bomb-small-early-big-late',  // fix48-A：同花顺开局省着用＝大炸留收官
  tonghuaHoldMid: 'bomb-small-early-big-late',    // fix62-B：中盘领同花顺没托底＝再观察一下
  lastBombPower: 'bomb-three-places',             // fix66-A：最后一炸换的牌权只够走一手
  /* fix73（2026-12-08）：结构不变量三条 */
  bigBombEarly: 'bomb-small-early-big-late',      // 手上最大那门炸别在开局烧
  assetTear: 'break-never-three',                 // 不为一手单张/对子拆真炸、同花顺
  bombTearNoNeed: 'bomb-three-places',            // fix108：无必要不拆真炸（唯一例外才放行）
  lookahead: 'hand-count-thinking',               // fix108：按最佳组牌往后推演 N 步，不只看当下手数
  forecast: 'hand-count-thinking',                 // fix140：牌权赛跑推演——缺口/对手手数
  emptyBombEnd: 'bomb-three-places',              // 残局空炸只买一次牌权
  /* fix76（2026-12-09）：手数真实涨幅 + 拆资产的两条 */
  paybackBigPair: 'play-and-recapture',           // 拆结构涨手，但剩下的硬对能收回来
  handsBlowup: 'hand-count-thinking',             // 手数实涨 ≥3 手还拆真资产＝实亏
  kickerKeepBig: 'break-for-effect',              // fix66-B：带牌别拿大对凑数
  kickerAltBig: 'break-for-effect',               // fix66-B：选中带小对时讲清大对为什么留着
  levelInRun: 'order-recapture',                  // fix67-A：级牌别塞顺子
  keepBigPair: 'break-for-effect',                // fix67-B：大对别拆成单
  noHandsUp: 'hand-count-thinking',               // fix67-C：手数不降反升
  keepLevelBomb: 'bomb-small-early-big-late',     // fix67-D：级牌炸别拆
  splitSmallPair: 'order-clear-junk',             // fix67-E：有控制张时拆小对走单
  levelSingleTopControl: 'order-recapture',       // fix106：王出完后级牌单张是全场最大单张
  topSingleControl: 'order-recapture',            // fix67-F：单A是最大控制张
  /* 逢人配 / 级牌 */
  wildSave: 'wild-is-booster',
  lvPairKicker: 'wild-is-booster',
  /* 残局口诀（按对手剩几张动态选） */
  /* fix51-I：对手剩 4/5 张挂《炸五不炸四》——剩 5 张该炸就炸、剩 4 张别急炸 */
  /* fix51-I：n=4 是"四不炸"区间挂《炸五不炸四》；n=5/6 是"五要管/六必治"挂口诀条目 */
  oppMust: (f) => (f && f.n <= 3 ? 'endgame-123' : f.n === 4 ? 'bomb-5-not-4' : 'endgame-456'),
  oppClose: (f) => (f && f.n <= 3 ? 'endgame-123' : f.n === 4 ? 'bomb-5-not-4' : 'endgame-456'),
  bombNow: (f) => (f && f.n <= 3 ? 'endgame-123' : f.n === 4 ? 'bomb-5-not-4' : 'endgame-456'),
  leadSmallRisk: (f) => {
    const n = f && f.n;
    if (n <= 3) return 'endgame-123';
    if (n === 5 || n === 6) return 'endgame-5double-6triple';
    /* fix51-I：对手剩 9/10 张挂《九张出一，十张出双》——领出选型正是这条 */
    if (n === 9 || n === 10) return 'endgame-9-10';
    return 'endgame-456';
  },
  /* 送牌 / 配合 */
  feedPartner: 'endgame-feed-table',
  /* fix148：防截胡接牌——挂《队友剩牌的送牌表》 */
  guardRush: 'endgame-feed-table',
  /* fix94：双贡局首攻出单张（正例 + 首攻出王的反例），两条都挂同一张技巧页 */
  doubleTributeLead: 'double-tribute-single',
  doubleTributeNoJoker: 'double-tribute-single',
  yieldPartner: 'dont-block-partner',
  partnerWindowBlock: 'dont-block-partner', // fix117：跟小单拿顶级单挡死对家窗口
  partnerWindowKeep: 'endgame-feed-table',  // fix117：留级牌/王，出最小够压单给对家留窗口
  bombOverPartner: 'dont-block-partner',   // fix101：炸/同花顺压对家普通牌＝白耗资产+抢节奏（对家快走完更不行）
  teamDouble: 'role-lead-or-support',  // 硬牌收官帮对家拿二游＝定角色打主攻
  guard: 'block-lower-seat',           // 牌权的意义＝下一手谁先动
  /* fix93：炸完领小单＝把炸弹换来的牌权原样还回去（技巧页《炸完不送小单——白炸》） */
  bombThenFeed: 'bomb-then-feed',
  /* 读牌算牌 */
  readVoid: 'pass-is-intel',
  safe: 'count-outside',
  unsafe: 'count-outside',
  cantHoldPair: (f) => (f && f.n >= 6 ? 'order-min-beat-pair' : 'count-outside'),
  trio2PairBorrow: 'break-for-effect',   // fix57-F：跟小对拆三带二整组的账
  straightOverPair: 'order-clear-junk',  // fix57-J：同收益顺子 vs 小对，顺子更稳
  endPairRisky: 'hand-count-thinking',   // fix57-H2：收官中小对让位整组/大牌
  /* fix105（2026-12-20）：残局领对——先领大对/把收牌权的大对先打掉会卡死小对 */
  leadBigPairFirst: 'order-recapture',
  leadCatcherPair: 'order-recapture',
  pairBaitCatch: 'order-recapture',
  endSmallSingleRisky: 'endgame-123',
  sameTrioBlocked: 'order-min-beat-pair',
  soloLeadBig: 'role-lead-or-support',   // fix58-12：单主打法领大组抢权
  partnerFeedPlan: 'endgame-feed-table', // fix58-2：对家剩2张领对子送头游
  pairFromTrioFree: 'break-never-three', // fix58-13：拆777出对7不可理喻
  keepBigForEnd: 'bomb-small-early-big-late', // fix58-9b：单张够压不烧炸/同花顺
  trio2LeftBigPair: 'break-for-effect',  // fix58-4：拆准炸剩对K走得掉
  /* fix51-I：技巧页 12 条从未被引用的技巧全部接上 */
  thirdSeat: 'top-upper-block-lower',   // 卡上家：顶不动先过
  probe: 'strong-play-weak',            // 探路＝探虚实定节奏
  bombFakeSplit: (f, tr) => (tr && /同花顺/.test(tr.brk || '') ? 'break-tonghua-for-small-bomb' : 'break-bomb-weak'),
  /* fix94（2026-12-14）：这条原来挂《双贡局首攻出单张》——但 leadSmallest 只是
   * "开局领最小牌探路"，跟进贡局面毫无关系，等于拿一张不相关的技巧页给结论
   * 背书（假引用）。真正的双贡首攻规则见 doubleTributeLead 两条。 */
  leadSmallest: 'order-clear-junk',// 开局先清最小那张（"两个小单张，不打不健康"）
  /* fix119：牌型内部名是 shunzi，旧写法 'straight' 永远不命中——《枪打第一顺》
   * 从接上引用起就一行都没出现过。同时补上真正触发"对手首顺→开炸拦"的 gunFirst 事实。 */
  bombCounter: (f, tr) => ((tr && (tr.lastT === 'shunzi' || tr.lastT === 'straight')) ? 'order-gun-first' : 'bomb-small-early-big-late'),
  /* fix90-B3（2026-12-13）：只有 K/A 对才算"封顶对子、拆它要防守"。
   * 判大小必须用 fact.ord（比较序）而不是裸 rank：打6 的"对级牌6"ord=16、
   * 自然"对2"ord=2——旧版按 rank 判把这两头全判反（级牌对引用"拆牌不是罪"、
   * 对2 引用"对 A 对 K 该拆就拆"）。 */
  pairBreakRisky: (f) => {
    const o = (f && (f.ord ?? f.rank)) || 0;
    return o >= 13 && o <= 14 ? 'break-ak-defense' : 'break-for-effect';
  },
  softSplit: (f) => (f && f.wildAssist && f.wildDrawn ? 'bomb-wild-heart' : 'break-never-three'),
  keepLiandui: 'break-never-three',
  /* ── fix119（2026-12-26，用户"技巧页的所有技巧感觉并没有都被实现或者出现在提示中"）
   * 逐条补账：原先 37 条里 20 条 rule 在实战提示里 0 出现。这里把新补的
   * 事实映射接上；真正触发条件见 brain.js 的「技巧覆盖补账」段。 ── */
  pairProbe: 'order-pair-probe',              // 情况不明，对子先行
  jokerSingleLead: 'order-joker-rack',        // 有鬼打一张
  noJokerTrio2Lead: 'order-joker-rack',       // 无鬼打一夯
  gunFirst: 'order-gun-first',                // 枪打第一顺
  topBlock: 'top-upper-block-lower',          // 顶上家
  playRecapture: 'play-and-recapture',        // 谁打谁收
  wildBomb: 'bomb-wild-heart',                // 红配做大炸
  minPairBeat: 'order-min-beat-pair',         // 跟小对用最小够压
  akSplitDefense: 'break-ak-defense',         // 防守阶段拆对A/对K
  weakBombSplit: 'break-bomb-weak',           // 弱牌防守拆炸弹兜底
  tonghuaSmallBomb: 'break-tonghua-for-small-bomb', // 别拆同花顺配小炸弹
  endFour: 'bomb-5-not-4',                    // 炸五不炸四
  endFive: 'endgame-456',                     // 五要管
  endFivePair: 'endgame-5double-6triple',     // 逢五出双
  endSix: 'endgame-456',                      // 六必治
  endSixTriple: 'endgame-5double-6triple',    // 逢六出三
  endSevenEight: 'endgame-456',               // 炸七不炸八
  endNineTen: 'endgame-9-10',                 // 九张出一，十张出双
  endgamePrefer: (f) => (f && f.n === 5 || f && f.n === 6)
    ? 'endgame-5double-6triple' : 'endgame-456',
  endgameRule: (f) => {
    const n = f && f.n;
    if (n <= 3) return 'endgame-123';
    if (n === 4) return 'bomb-5-not-4';
    if (n === 5 || n === 6) return 'endgame-5double-6triple';
    if (n === 9 || n === 10) return 'endgame-9-10';
    return 'endgame-456';
  },
};

/** 给句子挂技巧引用；cited 去重 + 每条提示最多 MAX_CITE 个引用
 *  fix119：从 3 提到 8——技巧页 37 条里原先有 20 条在实战里一次都不出现，
 *  不是没实现，而是前两条手数账就把名额占满了；state/goal 两句本身常占 3 个，
 *  再留 5 个给具体局面的账（5 句上限仍由长度护栏管着）。 */
const MAX_CITE = 8;
function cite(s, id, cited) {
  if (!id || !s || cited.size >= MAX_CITE || cited.has(id)) return s;
  cited.add(id);
  return tipTag(s, id);
}

/** trace 里的一条事实 → 一句人话；不认识的返回 null（上层会退回 why 原文） */
function sent(f, tr) {
  if (!f) return null;
  switch (f.k) {
    case 'finish':
      return '这一手出去你就走完了，没有比它更值的一手';
    case 'down':
      return `出完这手，你手上的牌从 ${f.before} 手压到 ${f.after} 手——少一手就少一道坎`;
    case 'flat':
      return '手数没变，但先把最碍事的那几张清掉了，后面不堵';
    case 'up':
      return `这手会让手数从 ${f.before} 涨到 ${f.after}，等于自己拆自己的牌`;
    case 'whole':
      return '这是手上现成的一整组（一键理牌也是这么分的），整着走才不亏';
    case 'natural':
      return '不用借王、不用动逢人配，是最省的一手';
    case 'safe':
      return f.n > 0
        ? `我数了已经出的牌，外面只剩 ${f.n} 张比它大的同类牌，接得住的希望不大`
        : '我数了已经出的牌，外面没有比它更大的同类牌——这手没人接得住（就算外面接得住也不碍事：先把自己的牌走掉才是正经）';
    case 'unsafe':
      return f.n > 0
        ? `外面还有 ${f.n} 张同类更大的牌没露面，这手有可能被接走——不过能少一手就值，先走自己的牌`
        : null;
    case 'leadSmallest':
      return `开局先用最小的${f.t === 'pair' ? '对子' : '单张'}探路——信息比这张牌值钱，成把的和大牌都留着`;
    /* fix142（2027-01-01）：deadQuasiLoose 旧版只加分不落文案——77 分被藏起来，
     * 玩家只看到"9 是最散的孤张"。这里补上它的真实理由；quasiLater 是同手的
     * 更小散张被选中时，交代"三个9也是散张，但先清更小的"。 */
    case 'deadQuasiLoose':
      return `三个${rn(f.rank)}凑不成准炸——逢人配已经用在最佳组牌的同花顺里，这张${rn(f.rank)}就是真散张，早清不心疼`;
    case 'quasiLater':
      return `三个${rn(f.rank)}凑不成准炸（逢人配已锁在同花顺里）也是散张——但${rn(f.mine)}比它更小，散牌按小的先走，先清${rn(f.mine)}`;
    case 'earlyComboHold':
      return '开局不成把地甩牌——小单张/小对子先清，组合等有牌权时整着走更稳';
    case 'teamDouble':
      return '我剩下的全是硬牌、头游稳了——这手压住对手，帮对家拿二游，双上直接赢';
    case 'clearLoose':
      return f.all && f.n === 1
        ? '这张是手上最散的孤张，先把它清出去（口诀"两个小单张，不打不健康"）——散牌留着不会自己变少，到残局就是一张出不掉的牌'
        : `这手有 ${f.n} 张是散张，先把散张清掉（口诀"两个小单张，不打不健康"），剩下的牌才成结构`;
    case 'probe':
      return '先出这张小牌探路：外面谁接、拿什么型接，这一手换回来的信息比它本身值钱';
    case 'softSplit':
      /* fix63-B（2026-12-04）：癞子凑同花顺抽普通牌时，癞子必须留在组里顶替
       * 被抽走的那张，根本没"解放出来配炸弹"——旧文案"不亏"是假账，用户
       * 4 张截图都是这句话误导后推荐拆同花顺。改成条件句：只有抽的正是
       * 癞子本身（抽癞子＝同花顺散、癞子到手可重组）才算解放。 */
      return f.wildAssist
        ? (f.wildDrawn
          ? '这手抽的是癞子本身——同花顺散了但癞子回到手里，还能配炸弹/别的顺子，不算白拆'
          : '这手从癞子凑的同花顺里抽了一张普通牌——癞子得留在组里顶替它，并没有解放出来配炸弹，开局这样拆不值；只有对手快走完、必须抢牌权时才考虑')
        : /* fix39（2026-11-23，用户"'这张本来在同花顺里…只是这一手没有更好的选择'
             * ——不要就是更好的选择！"）：过牌永远是一个选项，"没有更好的选择"
             * 是假话。拆同花顺只在"必须抢牌权"时成立，所以这里把话说成条件句。 */
          '这张本来在同花顺里，抽出来用有点可惜——只有非抢牌权不可的时候才值得，能过就过';
    case 'keepTonghua':
      return '这一手要拆同花顺才压得住——同花顺拆了就再也组不回来，跟这一手不值，先过一手更划算';
    case 'keepLiandui':
      return `这手要从${f.kind === 'gangban' ? '钢板' : '三连对'}里抽牌——六张一次走的整组资产，抽一张出去剩下的更难走；对手牌还深，为一手小牌拆整组不值，先过`;
    case 'worthBreak':
      return '拆结构是有代价的，但我把账算过了：这一步换来的是实打实的手数下降或关键牌权——值得拆';
    case 'leadBreak':
      return '领出的这张是从现成结构里拆的：小单张最难被接，先探路占便宜；结构整组留在手上，等有牌权时整着走';
    case 'structHit': {
      /* 2026-11-19（fix28，用户截图②"说了让我等一手，又建议我拆对K"）：
       * 同一个事实在"建议不要"和"推荐打出"里必须说相反的话——推荐它时
       * 再说"不划算，等一手更合适的"就是自相矛盾。
       * fix36（2026-11-22，用户""账我算过了"经常算的不对"）：这手同时带着
       * bigRisky（外面有大牌能反压、多半守不住）时，"放过去损失更大"就是
       * 睁眼说瞎话——改口把风险讲在明处。 */
      const risky = tr && (tr.facts || []).some(f => f.k === 'bigRisky' || f.k === 'pairBreakRisky');
      /* fix45-F（2026-11-25，用户"'账我算过了：放过去损失更大，才选它'——
       * 为什么具体没解释"）：账要说数——出它手数从几变几、放过去多花几手，
       * 让玩家能对得上自己的算法。 */
      const gap = tr && Number.isFinite(tr.handsBefore) && Number.isFinite(tr.handsAfter)
        ? tr.handsAfter - tr.handsBefore : null;
      return tr && tr.mode === 'play'
        ? (risky
          ? '这手要拆开现成结构才打得出去——先说实话：外面还有大牌能反压它，这手未必守得住，只是眼下没有更划算的走法'
          : gap != null && gap < 0
            ? `这手要拆开现成结构、剩下的组不回来——账是实的：出它手数 ${tr.handsBefore} 手降到 ${tr.handsAfter} 手（省 ${-gap} 手），放过去多走 ${-gap} 手还丢一次牌权，才选它`
            : gap != null && gap === 0
              ? '这手要拆开现成结构、剩下的组不回来——账是实的：出它手数一点没降，等于白拆整组换一次不占优的牌权，放过去让对家顺着走更值'
              : '这手要拆开现成结构、剩下的组不回来——账我算过了：放过去损失更大，才选它')
        : '这手会把现成结构拆开且剩下的组不回来——不划算，等一手更合适的';
    }
    case 'bombStopBig':
      return '对手领大牌多半是要跑牌了——炸弹这时候管住、夺回牌权，正是口诀里"该开就开"的时机';
    case 'bigTrio2Clear':
      return `三个${rn(f.trio)}带对${rn(f.pair)}——2 和小对子是全场最难走的牌，这 5 张一走清掉两门死料`;
    case 'softRegroup':
      return '这手从结构里抽了牌，不过剩下的牌还能组回来（最佳组牌手数没变），不算真拆';
    case 'hardLeadEarly':
      return `对手还都有一把牌（最少的 ${f.n} 张），硬牌现在甩出去只换一次牌权——先清散牌，硬牌留到能收官或反制时再用`;
    case 'pairFromTrio':
      return `带对${rn(f.rank)}会把手上凑好的三张拆散——换成带现成散对，三张还能凑炸/钢板`;
    case 'lvPairKicker':
      return `带对${rn(f.pair)}太奢侈——级牌要留着压牌/配炸，是后面抢牌权的本钱`;
    case 'recapture':
      /* v100 图4："出单10是因为还贡后知道对家有大王可以收"——贡牌是明示信息，
       * 对家手里确定有那张大牌时能靠他收，不该只讲"自己手里有王"。 */
      return (tr.partnerTributeBig && tr.partnerTributeBig.length)
        ? `领小单被压也不怕——贡牌明示对家有${tr.partnerTributeBig[0]}，下一手靠他把牌权收回来，有打有收`
        : '领小单被压也不怕——手里有王，下一手就能把牌权收回来，有打有收';
    case 'recapturePair': {
      /* fix77（2026-12-09，用户"对子3可以用对2级牌收"）：说清是哪一门大对
       * ——写死"对A/对级牌"在手上只有对2时会显得对不上号。
       * 拆软结构（顺子/连对）出小对时这句照样成立：那对级牌/A 确实能收回来。 */
      const pn = Number.isFinite(f && f.rank) ? `对${rn(f.rank)}` : '对级牌/A';
      return f && f.soft
        ? `领小对被压也不怕——这手只拆了顺子，手上${pn}照样能把牌权收回来，有打有收`
        : `领小对被压也不怕——${pn}留着没动，下一手用它把牌权收回来，有打有收`;
    }
    case 'bombBackup':
      /* fix131（2026-12-29，用户"打J没必要啊，你自己也矛盾了，拆了钢板"）：
       * 手里另有同花顺/炸兜底 ≠ 这手拆整组就不亏——两句同时说就是截图里
       * "拆了钢板组不回来，但还有同花顺能炸回来不亏"的自相矛盾。带拆组事实时
       * 先把"反制资产救不回已经拆掉的整组"讲在明处。 */
      return tr && (tr.brk || (tr.facts || []).some(f =>
          ['keepLiandui', 'keepTonghua', 'assetTear', 'structHit'].includes(f.k)))
        ? `就算被压/被炸你手里还有${f.n}能炸回来抢牌权，但这手先拆了整组、手数也没降——反制资产救不回已经拆掉的整组，让对家继续走更值`
        : `就算被压/被炸也不怕——你手里还有${f.n}能炸回来抢牌权，这一手丢了牌权丢不了节奏`;
    case 'bombPress':
      return '这手是从炸弹里拆出来的，但牌够大、正好压得住——拆炸夺回牌权是正着（能压住才拆炸）';
    case 'bombFakeSplit':
      return '这手从炸弹/准炸里抽了牌，但按最佳组牌算账：出去之后手数没变多，剩下的牌换个组法还能组回来——不算真拆';
    case 'cantHoldPair':
      return `外面还有 ${f.n} 门更大的同型能压它——压得住但守不住，这种可打可不打的小牌先不要，有守得住的更大的再出`;
    case 'trio2PairBorrow':
      /* fix106（图5）：拆的是级牌三头时不能套"三带二整走更稳"——级牌散着
       * 当三张压不住、当单张/对子又贱卖本钱，拿它的对子出来是正经用法。 */
      if (f.isLv) return f.worth
        ? `这三个是级牌，拆了当三张压不住人、当单张/对子又白费了最大的本钱——拿它的对子出来跟这手是正经用法，账划算`
        : `这三个是级牌，拆了当三张/单张/对子都不合适——但这手是可打可不打的小对，放过去只丢一次小牌权，先留着级牌也没错`;
      return `出对${rn(f.pair)}会把三个${rn(f.trio)}带对${rn(f.pair)}整组拆开——三带二留着能一次整走 5 张，可打可不打的小对放过去更稳`;
    case 'straightOverPair':
      return '同样的手数收益下整组顺子更稳——对子两副牌里有 8 张、被更大的对压住的概率大，顺子 5 张连着才凑得成、被压概率小，一次还多清三张';
    case 'endPairRisky':
      return '收官阶段牌权就是命——中小对子出去多半马上被更大的对压住，牌权照丢；有对手接不住的整组（顺子/连对）或大牌，出那个';
    case 'leadBigPairFirst':
      return `先出对${rn(f.rank)}会把收牌权的大对打早了——对手用更大的对压住后，对${rn(f.smaller)}就再也走不掉；先领对${rn(f.smaller)}钓，对${rn(f.catcher)}留着收牌权`;
    case 'leadCatcherPair':
      return `对${rn(f.rank)}是收牌权的本钱，不该先领掉——先出对${rn(f.smaller)}钓对手，对${rn(f.rank)}留在手里收回来`;
    case 'pairBaitCatch':
      return `先领对${rn(f.rank)}钓一手——被压了下一手对${rn(f.catcher)}收回来，有打有收`;
    case 'endSmallSingleRisky':
      return `对手只剩 ${f.opp} 张，领小单${rn(f.rank)}等于把牌权送出去——他随便一张大单就接走，手里又没有能收的大单；先走成组的`;
    case 'sameTrioBlocked':
      return `桌上这手的三头是${rn(f.rank)}（逢人配算进了三头）——你手里的三个${rn(f.rank)}同点压不住，三带二只比三头点数、同点不能压`;
    case 'soloLeadBig':
      return '对家已走完，这局只剩你自己——领小单张多半被压、白丢一次牌权；用三张/三连对/顺子整组抢权，冲二游';
    case 'partnerFeedPlan':
      return f.n === 1
        ? '对家就剩 1 张——领单张他随便一张大牌就能接走头游，正是喂他的牌'
        : `对家就剩 ${f.n} 张——很可能正好是一手：领对子他一把接走头游；要是他只剩 1 张，就改领单张喂他`;
    case 'pairFromTrioFree':
      return `出对${rn(f.rank)}要从三个${rn(f.rank)}里拆——三个${rn(f.rank)}整着走，剩下的牌更好组；拆完剩一张孤${rn(f.rank)}更难走`;
    case 'keepBigForEnd':
      return '桌上就是一张单牌，普通大牌就压得住——炸弹/同花顺是压过一切炸弹的终结资产，留到对手开炸或收官冲游时再用';
    case 'trio2LeftBigPair':
      return `拆准炸跟这手不亏——这组本来就是"三张带大对"的三带二坯子，剩下的对${rn(f.pair)}够大、自己就是一手牌走得掉`;
    case 'pairBreakRisky':
      return f.trio
        ? `出这张${rn(f.rank)}把手里的三个${rn(f.rank)}拆散了，而外面还有 ${f.n} 张大牌能压它——三张是三带二/准炸的坯子，多半拿不到牌权还白拆，不如不要`
        : `出这张${rn(f.rank)}把手里的对拆散了，而外面还有 ${f.n} 张大牌能压它——多半拿不到牌权，对子留着更值`;
    case 'pairFromTrioFollow':
      return f && f.tiny
        ? `桌上是最小的对子，为它从三个${rn(f.rank)}里抽两张不值——剩一张孤${rn(f.rank)}更难走`
        : `跟这手要从三个${rn(f.rank)}里抽两张——剩一张孤${rn(f.rank)}更难走，三张本来能整走或凑炸；对手还远，不急这一手，先不要`;
    case 'kickerFree':
      return `对${rn(f.rank)}是白捡的——这个点数有一张压在同花顺里，剩下的两张正好凑对带出去清掉`;
    case 'bombRisk':
      return `开炸前算了笔风险账：外面还可能有 ${f.n} 门更大的炸能反压——被压住就白丢一个炸，所以开炸只挑对手快走完或牌权关键的手`;
    case 'kickerBig':
      return `带牌越小越好——三带二压不压得住全看三头，带牌只是凑数、不会被压；带对${rn(f.pair)}一样赢，把大牌对留在手里后面更值钱`;
    case 'leadBigSame':
      return `同型的更小候选手数一样——领出按先小后大，出小的探路，大的留着压人`;
    case 'feedRisk':
      return '对手只剩 1 张——领小单等于直接送他走完；要么领最大的单张压住，要么换他一个人接不了的牌型';
    case 'multiBombSplit':
      return `这手要同时动 ${f.n} 个炸弹才换来${f.gain > 0 ? '少一手' : '不赚手数'}——炸弹一拆就没有了，剩下的牌更难走，怎么算都不值`;
    case 'saturnSplit':
      return '双王是天王炸——单领一张等于把压一切的牌打散了；普通牌先走，双王留着一起收官';
    case 'holdTrio2':
      return '开局不把三张和对子捆成三带二用掉——三张还能凑炸/钢板，对子能留着送对家，捆一起就少两个变化';
    case 'deadPairClear':
      return `三个${rn(f.trio)}带对${rn(f.pair)}——${rn(f.pair)}这种小对单独出也是一手，捆着走一次清两门全场最难走的死料`;
    case 'guard':
      return '牌权留在你手里，下一手还是你先动';
    case 'oppMust':
      return `${seatCn(f.seat)} 只剩 ${f.n} 张，一手就能走完——这手必须顶住，放过去就等于送他走`;
    case 'oppClose':
      return `${seatCn(f.seat)} 只剩 ${f.n} 张，能压就压，别把牌权还给他`;
    case 'winNext':
      return '炸完剩下的正好是一整手，下一手领出就直接上游';
    case 'smallBombNoPower':
      return `这个小炸现在开基本拿不到牌权——对手最少的还剩 ${f.oppN ?? '不少'} 张，外面还可能有 ${f.n} 门更大的炸反压，炸完剩的普通牌也走不掉；先过，让那手牌等别人出同型时跑掉，炸弹留到关键手再开`;
    case 'bombCounter':
      return '桌上是炸弹/同花顺，我用炸炸回去正好收一大把——炸弹这时候就该用（小炸及时用，大炸留收官）';
    case 'bombNow':
      return `${seatCn(f.seat)} 只剩 ${f.n} 张，一手就能走完——这时候开炸是救命的，不开就没了`;
    case 'keepBomb':
      /* fix71：把"炸完还剩几手"的账亮出来——用户要的是数字，不是"收不回来" */
      return `炸弹这手先不开：换来的这一次牌权只够走一手，收不回来——炸完还剩 ${f.after ?? '几'} 手牌要走，这一手牌权买不回那些手。但这不是铁律：对手剩 6 张以内快走完、或炸完就剩一两手时，该开就开`;
    /* fix73 三条不变量（2026-12-08）：不是"再扣点分"，而是直接出局——所以
     * 文案要把"为什么连考虑都不该考虑"讲死。 */
    case 'bigBombEarly':
      /* 这句会挂在"XX我没有动——"后面，前缀已交代了牌型，正文压到 40 字内
       * （620 字护栏下，长句会把账本行挤掉）。 */
      return `现在开只换一次牌权，打完还剩 ${f.hands} 手、对手还有 ${f.oppN} 张——小炸开路、大炸留收官`;
    case 'assetTear':
      return `为一手${f.t === 'single' ? '单张' : f.t === 'pair' ? '对子' : '三张'}拆${f.what}不值——它本身就是一次几乎必拿的牌权，拆开只剩散牌，手数还要多走 ${f.after} 手；有别的牌能出就先出别的`;
    /* fix108：拆真炸的硬门槛——只有收官/对手危险/清死料才算"确有必要" */
    case 'bombTearNoNeed':
      return `从${rn(f.rank)}的 ${f.nat} 张真炸里抽 ${f.used} 张，拆了就再也组不回来；对手最少还有 ${f.oppN} 张，既不是收官也不必抢这手牌权，整炸留到该开的时候（📖《炸弹只花在三个地方》）`;
    case 'lookahead':
      return f.score < 0
        ? `往后推演 ${f.steps?.length || 3} 步：${f.tornHard ? `要拆 ${f.tornHard} 门硬牌、` : ''}${f.planGap ? `最佳组牌变差 ${f.planGap} 手、` : ''}后续容易丢牌权——不只看当下少走几手`
        : `往后推演 ${f.steps?.length || 3} 步：按最佳组牌能顺下去，硬资产留得住`;
    case 'forecast':
      /* fix143：外面有炸弹时"压不住=拿牌权"要打问号——领出封顶牌也只是逼对手交炸 */
      return `往后推演：出完这手还差 ${f.gap} 次牌权才能走完${f.beaters ? `，外面还有 ${f.beaters} 张能压它` : `，外面压不住、能拿到牌权${f.bombsOut ? `（不过外面还有 ${f.bombsOut} 组炸弹可能在外，未必稳拿）` : ''}`}${f.ahead > 0 ? `，比对手快 ${f.ahead} 手` : ''}`;
    case 'emptyBombEnd':
      return `残局先空放${f.what}不划算——炸只买回一次牌权，而剩下的 ${f.rest} 张还要 ${f.after} 手才走得完：先把小牌打出去（被压也不亏），${f.what}留着压回来、或者留作最后一手收官`;
    case 'closeOut':
      return `打完只剩${f.name}——牌权还在你手里，下一手直接走完；这最后一手不需要牌权，对手压不压都拦不住`;
    /* fix76（2026-12-09，用户 img1"拆三带二是可以的，剩下的对子非常大，级牌对，
     * 还有对子刚好可以拿这个收"）：拆结构涨手 → 但剩下的硬对能自己拿回牌权，
     * 这笔账是赚的。文案要把"剩下的对X能收"写出来，不能只说"外面压不住"。 */
    case 'paybackBigPair':
      return `多花的手数有地方赚回来——出完手里还留着对${rn(f.rank)}，它自己就是一手稳牌权（对子压对子、也能整组走），拿回来就能接着走`;
    /* fix76（img2"多花 5 手还推荐啊…和手数思维严重冲突"）：真实手数涨幅 ≥3 还
     * 拆真资产 → 直接出局，文案把"实亏"写清楚，不许再出现"仍推荐它"。 */
    case 'handsBlowup':
      return `手数从 ${f.before} 涨到 ${f.after}（多花 ${f.delta} 手）${f.what ? `、还要拆${f.what}` : ''}——换来的只是一次牌权，手数是实亏，这一手不出，牌权等下一轮换型再抢`;
    case 'trio2RiskyBomb':
      return `出三个${rn(f.trio)}带对${rn(f.pair)}要拆四张炸，而且外面 K/A 的三头都没露面——被更大的三带二压住，炸弹就白拆了。炸弹留着自己开才是稳拿牌权（📖《炸弹只花在三个地方》）`;
    case 'tonghuaKeepEarly':
      return `${seatCn(f.seat)} 领的单张我不拿同花顺去接——它是压过一切炸弹的终结资产（口诀"大炸留收官"）：算牌看，对手最少的还有 ${f.n} 张、对家还有 ${f.partnerN} 张，没人到危险线；先观察着打——等对手出三带二/大牌压不住时、或更大的炸弹基本耗尽时再开，那时必抢回牌权`;
    case 'lastBombPower':
      /* fix66-A：这一炸换来的牌权只够走一手——把"够不够走"算给用户看 */
      return `桌上这手${f.counter ? '（对手开的炸）' : ''}只有${f.isTh ? '同花顺' : '炸'}压得过，可这是你手上最大的一手牌：出完还剩 ${f.hands} 手，${f.weak || '剩下的散牌'} 都得靠牌权才走得掉，换来的这一次牌权只够走一手${f.bigJ ? '（手上那张大王也只够压一手）' : ''}${f.restB > 0 ? `，剩下 ${f.restB} 个炸也只够再买 ${f.restB} 次` : '，剩下的小炸拿不到牌权、等于没有后手'}。对手最少的还有 ${f.n} 张、对家还有 ${f.partnerN} 张，没人到危险线：这手先让，对手炸完还得继续出普通牌，你用普通牌接得住；${f.isTh ? '同花顺' : '炸'}留到他再开炸、或你收官冲游时，那才是必抢的牌权`;
    case 'kickerKeepBig':
      return `带对${rn(f.pair)}是拿大对当凑数牌——带牌又不参与比大小（压不压得住全看三头），对${rn(f.pair)}留着，后面压对子、拆成单张都更大；换带对${rn(f.alt)}${f.dHands > 0 ? `只多走 ${f.dHands} 手` : '手数一样'}，稳得多`;
    case 'kickerAltBig':
      return `没带对${rn(f.pair)}——带牌不参与比大小，对${rn(f.pair)}留着后面压对子、拆成单张都更大；带对${rn(f.alt)}${f.dHands > 0 ? `只多走 ${f.dHands} 手` : '手数一样'}，更稳`;
    /* fix67 系列（2026-12-06，8 条截图反馈） */
    case 'levelInRun':
      return `别把级牌塞进${f.t === 'shunzi' ? '顺子' : f.t === 'liandui' ? '连对' : '钢板'}——级牌比 A 还大，单张/对子出去就是一次稳牌权；当普通牌用掉，剩下的散单反而更小更难走。同样手数有一手不含级牌的，出那个`;
    case 'keepBigPair':
      return `对${rn(f.rank)}是现成的一整手，拆一张出去手数还没减（拆完只剩一张单${rn(f.rank)}）——对子留着能压对子、也能整组走，比单张值钱。这手先不拆`;
    case 'noHandsUp':
      return `这手拆完手数从 ${f.before} 涨到 ${f.after}——为凑一手三带二去拆现成顺子，多走一道坎；有手数不涨的出法，先出那个，顺子留着整组走`;
    case 'keepLevelBomb':
      return `四张级牌本身就是能压死全场的炸——抽出来跟一手普通牌，只剩散牌；真要拿牌权，直接出三张 A 加逢人配的准炸，一次压住`;
    case 'splitSmallPair':
      return `小对拆成单张打——外面最大的单牌你手里握着 ${f.n} 张，单张出去被压也能用大单收回来，两次牌权都能兑现；对子整着走反而把两次压成一次`;
    case 'levelSingleTopControl':
      return `大小王都出完了，级牌${rn(f.rank)}就是眼下最大的单张——拿它这一手稳拿牌权，后面小单张跟着走；拆对/拆三带二把它拿出来是正经用法，不是浪费结构`;
    case 'topSingleControl':
      return `单${rn(f.rank)}是眼下最大的单牌——外面已经没有能压它的单张了，这一手出去就是稳牌权（炸弹另说），不是"清散张"那么简单`;
    case 'wildSave':
      /* fix60-A3：区分三种逢人配用法——「凑整组」（combo:1，img1/img7 用户要的
       * "99+逢人配带对3""逢人配出999"）是正当组牌，不能再套"别动它"；
       * 「级牌单张刚够压」（duty:1）是本职；只有"当普通单张/对子打掉"才是浪费。 */
      if (f && f.combo) return '这张逢人配拿去凑整组（三张/三带二）——散牌并成一手、还容易抢到牌权，是它该用的地方；剩下的才留着配炸弹/同花顺';
      if (f && f.duty) return '级牌单张刚够压这一手，正是它"有打有收"的本职用法';
      return '逢人配是配炸弹、同花顺的本钱，能用普通牌解决就别动它';
    case 'leadSmallRisk':
      return `${seatCn(f.seat)} 只剩 ${f.n} 张，领小${f.t === 'pair' ? '对子' : '单张'}等于喂他一张就走`;
    case 'readVoid':
      return `前面 ${f.seats} 连更大的${f.t}都没要，这一门他是空的——出它最省，牌权还留得住`;
    case 'feedPartner':
      return `对家只剩 ${f.n} 张，${f.t}正好他能一手接住，等于把牌递到他手上`;
    case 'guardRush':
      /* fix148：防截胡——对家剩 4~6 张冲游时零拆接住他的领出 */
      return `对家只剩 ${f.n} 张在冲——零拆接住这手把牌权锁给他，别让对手截胡`;
    case 'doubleTributeLead':
      return '双贡局（两家都进过贡、都是弱势方）——首攻出单张，对家随便一张大牌就能接走，牌权先递给他';
    case 'doubleTributeNoJoker':
      return '双贡局首攻别出王——王是全场最大的控制张，先出等于把收牌权的手段交出去，改出小单张递牌';
    case 'yieldPartner':
      /* fix135：对手领牌、我让位给快走完的对家时，桌上并不是对家的牌——
       * 由调用方传带数字的 reason，避免「桌上是对家的牌」张冠李戴。 */
      return f.reason || '桌上是对家的牌，他不缺这一手，别抢自己人的节奏';
    case 'partnerWindowBlock':
      return `对家只剩 ${f.n} 张，这一手拿全场最大的级牌/王去压，下家对手和对家都接不住——等于替对手封死对家的窗口；出最小够压的普通单张，把顶级单留着后面收牌权`;
    case 'partnerWindowKeep':
      return `对家只剩 ${f.n} 张，对手领的小单是给对家递窗口——出最小够压的单张、留着级牌/王，对家还有机会接手走牌`;
    case 'bombOverPartner':
      return f && f.urgent
        ? `对家只剩 ${f.partnerLeft} 张、马上走完——拿炸压他的牌等于抢走他这手牌权，绝不能这么打`
        : '对家正在出牌——拿炸弹/同花顺压他既抢节奏又白耗终结资产，这手让他走';
    case 'oneLeft':
      return '打完这手只剩最后一把，离上游就差一次牌权';
    case 'hardFinisher':
      /* fix78（img3）：先走会被压的那手，压不住的硬牌留最后——就算这手被反压，
       * 下一手硬牌照样能把牌权抢回来直接走完。 */
      return '这手先走、硬牌留最后：就算被压，下一手靠压不住的硬牌抢回牌权直接走完';
    case 'recaptureTrio2':
      /* fix78（img1）：三个级牌带对那手最大的三带二留在手里当"收牌权"的正手。 */
      return `先用这手小三带二压，三个级牌带对${Number.isFinite(f && f.pair) ? rn(f.pair) : ''}留着——被反压时它直接把牌权收回来，有打有收`;
    case 'dumpTinyTrio2':
      /* fix80（用户截图）：333QQ 被压 11 门、999QQ 只 5 门，却该先出 333——
       * 因为小的留着是死牌（压不住人），大的配手里的王/级牌能收牌权后整组走。 */
      return `三个${rn(f && f.trio)}这么小、外面 ${f && f.nbT} 门能压——留着根本拿不到牌权，先抛掉；大的那手三带二留着，等手里的王/级牌把牌权收回来再整组走`;
    case 'tonghuaKeepForCounter':
      return '桌上只是普通一手，普通牌压得住、手数也不差——同花顺留着，等对手开炸反压或收官冲游时再用';
    case 'hardFinisherFirst':
      return '出完都只剩一手——先走能被压的，压不住的硬牌留最后收官';
    case 'reserveBigger':
      /* v100 图1："出88833保险，再用JJJ44收"——两手同型、大的不封顶，
       * 但留大的在最后仍多一次收牌权的机会，先烧大的只剩小的就接不回。 */
      return '先走这手小的：留更大的一手在最后——被压了还能抢回牌权收官，先把大的烧了只剩小的就接不回来';
    case 'endgameRule':
      return `残局口诀管到这一手：${f.why}`;
    /* fix119：技巧页覆盖补账的人话理由 */
    case 'pairProbe':
      return `信息还不明，先领小对${f.rank != null ? rn(f.rank) : ''}探路——对子容错最高，一轮就能看出三家的对子厚度，王和炸都省着`;
    case 'jokerSingleLead':
      return '手里有王，先领单张——被压了下一手还能用王把牌权收回来，有打有收';
    case 'noJokerTrio2Lead':
      return '手里没王，少领单张——三带二一次走 5 张，不给对手用大牌卡你的机会';
    case 'gunFirst':
      return '对手第一次出顺子就该用炸弹拦——他敢先冲顺子，后面多半还有顺子等着回收牌权；不拦他顺一圈，牌权还在他手里';
    case 'topBlock':
      return `上家${f.seat != null ? `（${seatCn(f.seat)}）` : ''}领的牌尽量顶住，不让他舒服地顺牌——顶上家就是给对家争空间`;
    case 'guard':
      return `牌权的意义是下一手谁先动——这手出去，下家${f.who ? `（${f.who}）` : ''}接不住，牌权留在自己手里，卡住下家比只压上家值钱`;
    case 'playRecapture':
      return '谁打谁收——这手打出去手里留着能收牌权的牌，被压了下一手收回来，有打必有收';
    case 'wildBomb':
      return `这张逢人配补成了${f.t === 'tonghua' ? '同花顺' : '炸弹'}——比普通炸还大，正是红配做大炸的用法`;
    case 'minPairBeat':
      return `桌上${f.rank != null ? `对${rn(f.rank)}` : '是小对子'}，用刚好够压的最小对子${f.pick != null ? `对${rn(f.pick)}` : ''}跟——对A/对K是对子里的硬通货，别烧在小对上，留着压关键大对`;
    case 'akSplitDefense':
      return `防守阶段拆对${f.rank != null ? rn(f.rank) : 'A/K'}——整牌打不出去时单张比整对好用，还能提前断对手的单张路线、抢回牌权`;
    case 'weakBombSplit':
      return '牌弱防守时把炸弹拆成对子/单张兜底——只在被迫接牌、不拆就走不掉时拆；顺风冲刺型牌路别拆炸';
    case 'tonghuaSmallBomb':
      return '拆同花顺去配小炸弹是双输——同花顺压得过一切普通炸弹，拆完手数没少、牌权也未必抢得到，宁可留着同花顺整组走';
    case 'endFour':
      return '对手剩 4 张（四不炸）——先观望别急着炸，他大概率留着炸或一手整组；用普通牌逼他表态';
    case 'endFive':
      return '对手剩 5 张（五要管）——很可能一手跑完（三带二/顺子），必须管住，该压该炸别犹豫';
    case 'endFivePair':
      return '对手剩 5 张——出对子最克他（逢五出双）：三带二最怕被拆对子逼着先表态';
    case 'endSix':
      return '对手剩 6 张（六必治）——用三张/三带二逼他拆牌，别让他整组顺走';
    case 'endSixTriple':
      return '对手剩 6 张——别出对子（他一手对子就能冲），出三张打乱他的组合（逢六出三）';
    case 'endSevenEight':
      return `对手剩 ${f.n} 张（炸七不炸八）——剩 7 张宜拦，剩 8 张多是两套整牌，先观察再动手`;
    case 'endNineTen':
      return `对手剩 ${f.n} 张（九张出一，十张出双）——${f.n === 9 ? '出单张试探他的结构' : '出对子最能打乱他的节奏'}`;
    case 'endgamePrefer':
      return f.n === 5
        ? '逢五出双：对手剩 5 张，出对子最克他的三带二'
        : f.n === 6
          ? '逢六出三：对手剩 6 张别出对子，出三张打乱他的组合'
          : `对手剩 ${f.n} 张，按残局表选最克他的牌型`;
    case 'bombBlock':
      return '这炸留着挡人，比现在换一次牌权有用';
    case 'thirdSeat':
      return `这手压不住${seatCn(f.seat)}，先过——等下换个牌型再上`;
    case 'cheapFollow':
      /* fix50-C：劝"不要"时点名最省的跟法+它自己的打分理由——
       * "为什么不考虑出Q"这类疑问从这里得到回答 */
      return f.text;
    case 'reachBig':
      return `跟就够到${rn(f.rank, tr?.lv)}这个档——对手快跑完了，小单压了也是白送`;
    case 'smallPress':
      return `对手在凑手数，跟${rn(f.rank, tr?.lv)}这种小单压了多半被反压——有 Q/K 档的跟法就优先上大档`;
    case 'bombBreakSmall':
      return `${f.trio ? "拆炸凑三带二" : "拆炸跟牌"}——对手领的是小牌、大家牌都还深，可以接受；代价是炸弹没了，后面靠大牌管场面`;
    case 'endTonghuaLead':
      return '残局整组同花顺先走——它压过一切普通牌，出完剩下的牌直接收官；拆它出小牌是把最硬的资产打碎';
    case 'tonghuaHoldMid':
      return `中盘烧同花顺没托底——出完手里就没炸了，对手最少还剩 ${f.oppN} 张、对家还有 ${f.partnerN} 张没发力；先出别的手观察一下，同花顺留到能一锤定音的时候`;
    /* fix71 */
    case 'leadLoneSmall':
      return `开局牌还 ${f.hands} 张，先把这个孤张小单${rn(f.rank)}清出去——它是全手最难走的一张，越拖越走不掉；三带二/连对这些整组随时能走，不差这一轮`;
    case 'endSmallFirst':
      return `只剩几张了：先出小单${rn(f.rank)}钓一手——他压上来正好用封顶的压回去，最后一张跟着走完；先把封顶打掉，剩下两张小牌就再没牌权`;
    case 'endBait':
      return `对手只剩一两张也别怕这张小单${rn(f.rank)}——他压上来，我手里的封顶单张正好压回去，最后一张跟着走完；先把封顶打掉才是真送`;
    case 'tinyPairKeep':
      return `桌上这个对${rn(f.rank)}是最小的对子——压住也守不住（下家随便一对就反压），为它拆自己的组不值`;
    /* fix91（2026-12-13，用户六张截图） */
    case 'lianduiRare':
      return '三连对是少见的型——别的家很难正好凑出更大的三连对，整组走大概率直接拿牌权；不大的单张留着后面跟牌更省';
    case 'levelTrio2Waste':
      return '三个级牌是全场最大的三头，配还能把它补成 4 张炸——拿它凑三带二等于白拆一个炸，先出普通牌';
    /* fix93（2026-12-14）：技巧页《炸完不送小单——白炸》落地后的解释 */
    case 'bombThenFeed':
      return `这次牌权是上一手炸弹换来的，转头领${f.t === 'pair' ? '对子' : '单张'}，下家顺手接走一张又把牌权拿回去——炸弹等于白炸；这轮要么走成型的整组，要么顶大牌卡住下家`;
    default:
      return null;
  }
}

/** ① 局面：把两家对手和我的最少手数说清楚（对家单独说，别混在"对手"里）
 *  v0.16 加记牌推理链：王/级牌在外面还剩几张——提示里直接把"还剩几张王"
 *  说出来，让玩家看到 AI 是在拿记牌器推理，不是拍脑袋。 */
function stateLine(tr, cited) {
  const alive = (tr.opps || []).filter(o => o.left > 0 && o.seat !== 2).sort((a, b) => a.left - b.left);
  const mine = `你手上 ${tr.myLeft} 张${tr.handsBefore > 0 ? `，最省 ${tr.handsBefore} 手能走完` : ''}`;
  const opp = alive.length
    ? (alive.length === 2 && alive[0].left === alive[1].left
      ? `两个对手各 ${alive[0].left} 张`          // fix77：两家张数一样时不重复写两遍（省字数给后面的备选账）
      : alive.map(o => `${seatCn(o.seat)} ${o.left} 张`).join('、'))
    : '两个对手都走了';
  const mate = tr.partnerLeft > 0 ? `；对家 ${tr.partnerLeft} 张` : '；对家已经走完';
  const dead = tr.deadText ? `；${tr.deadText}` : '';
  /* fix53（2026-11-29，用户截图"不理解这里不出小王"）：外面的王出完、
   * 而我手里还攥着王时，要说明"手里这张就是全场最后一张王"——这是
   * "小王上去稳拿牌权"的直接依据，不点破玩家看不懂为什么要压/不压。 */
  const jk = tr.jokersOut != null
    ? `；${tr.jokersOut > 0 ? `王外面还剩 ${tr.jokersOut} 张`
      : (tr.mineJokers > 0 ? `王外面已经出完了——你手里这 ${tr.mineJokers} 张就是全场最后的王，压谁都稳` : '王已经出完了')}`
    : '';
  const lvl = tr.levelOut != null
    ? `，级牌外面${cardsLeftText(tr.levelOut)}`
    : '';
  /* fix45-C（2026-11-25，用户"要考虑剩牌和猜各家的牌"）：①行补 A 计数和
   * 断张猜牌——K/A/2 几乎没露面的门多半攥在对手手里，防成把/防炸。
   * fix132：外面已经出完时说"没有了"，不说"还剩 0 张"。 */
  const ace = tr.acesOut != null ? `，A 外面${cardsLeftText(tr.acesOut)}` : '';
  /* fix69-D（img1/img7）：对家没打出过大王，就记下来——他手上大概率没有大王，
   * 别指望他压对手的大牌，也别把牌权全押在"对家有大王接应"上。 */
  /* fix77：这句压到 23 字——620 护栏下，一行数牌占 177 字会把后面的备选账全挤掉。
   * 关键词"对家到现在没出过大王"必须保留（probe-v69 按它断言）。 */
  const mateBig = (tr.partnerTributeBig && tr.partnerTributeBig.length)
    ? `；贡牌明示对家手里有${tr.partnerTributeBig.slice(0, 2).join('、')}，被压了能靠他收牌权`
    : (tr.partnerBigOut === false && tr.partnerLeft > 0)
      ? '；对家到现在没出过大王，别指望他压对手的大牌'
      : '';
  const guess = tr.guessText ? cite(`。猜牌：${tr.guessText}`, 'count-four-things', cited) : '';
  return `我先把牌数一遍：${mine}，${opp}${mate}${dead}${jk}${lvl}${ace}${mateBig}${guess}。`;
}

/** ② 目标：这手是为了赢，还是为了挡，还是为了喂 */
function goalLine(tr, cited = new Set()) {
  const alive = (tr.opps || []).filter(o => o.left > 0).sort((a, b) => a.left - b.left);
  const near = alive[0];
  /* fix40-C（2026-11-23，用户截图"这手建议不出更大的炸弹/同花顺的原因是
   * 不要去压对家-没有必要"+"着急上岸也不是对对家最好的配合"）：near 分支
   * 原来把对家也当对手——"对家只剩2张，第一优先级是不让他走完"方向反了。
   * 对家快走完时，要紧的是喂他走完，不是拦他。 */
  if (near && near.seat === 2 && near.left <= 5) {
    return cite(`现在最要紧的是对家只剩 ${near.left} 张——第一优先级是把牌权喂给他、让他先走完，能不压他就不压，赢自己不赢牌面都是后话。`, 'endgame-feed-table', cited);
  }
  /* fix45-E（2026-11-25，用户"对家AI都走完了，现在不是压左手AI的问题，是
   * 看有没有必要压住对手AI夺取牌权，不出也可能得到牌权"）：对家已走完=
   * 头游到手，这局只剩"自己拿二游"。对手走不走完不影响我方二游的归属，
   * 要紧的是牌权——不出、等对手互压，牌权也可能轮回来。 */
  if (tr.partnerLeft === 0) {
    return cite(`对家已经走完，头游到手——这局只剩你自己能不能拿二游。压不压对手只看牌权：不出、等对手互压，牌权也可能轮回来；为一个对手拆自己的结构、烧大牌，反而可能把二游让出去。`, 'endgame-123', cited);
  }
  if (near && near.left <= 3) {
    return cite(`现在最要紧的是 ${seatCn(near.seat)} 只剩 ${near.left} 张，这手的第一优先级是不让他走完，赢自己不赢牌面都是后话。`, 'endgame-123', cited);
  }
  /* fix63-D（2026-12-04，用户 img3/4/5"提示还是缺配合对家方面的内容"）：
   * 对家还深（>5 张）时，原话只泛泛说"喂对家排第二位"，没有具体账——
   * 把对家剩几张、下一手该给什么接口说清楚，配合要看得见。 */
  const teamBit = tr.partnerLeft > 5
    ? `对家还有 ${tr.partnerLeft} 张、没到喂牌线——先走自己牌不亏，但下一手记得用小对/小单给他留接口。`
    : null;
  if (tr.roleMine === 'lead') {
    /* v100 图5："单牌不少，牌力满分不至于吧"——满分档把构成账摊开：
     * 几手走完、几门炸、几张强牌、几张散牌（小孤张另计），数字来自 handPower。 */
    const pp = tr.powerParts;
    const fullBit = (Number(tr.power) >= 95 && pp)
      ? ` 盘一下：${pp.hands} 手能走完、${pp.bombs} 个炸、${pp.bigs} 张强牌，小孤张只扣 ${pp.loose} 张——满分是手数+炸弹顶上来的，不是散牌也算强。`
      : '';
    const base = cite(cite(`按牌力和剩牌算，这局该你打主攻（牌力 ${tr.power ?? '—'} 分）：判断标准只有一个——能不能让你自己更快走完，喂对家排第二位。${fullBit}`, 'role-lead-or-support', cited), 'power-formula', cited);
    return teamBit ? `${base} ${teamBit}` : base;
  }
  if (tr.roleMine === 'support') {
    /* fix40-C（2026-11-23，用户截图"这手建议不出更大的炸弹/同花顺的原因是
     * 不要去压对家-没有必要"）：pass 模式下再说"先压住对手"方向反了——
     * 这一手正是不出/不压，鼓励压对手自相矛盾。 */
    const base = cite(tr.mode === 'pass'
      ? `按牌力和剩牌算，这局该你打助攻（牌力 ${tr.power ?? '—'} 分）：对家在主攻——他出的硬牌不必压，等你上手后再把牌递给他，自己别硬冲。`
      : `按牌力和剩牌算，这局该你打助攻（牌力 ${tr.power ?? '—'} 分）：先压住对手，上手后把牌递给对家，自己别硬冲。`, 'role-lead-or-support', cited);
    return teamBit ? `${base} ${teamBit}` : base;
  }
  if (tr.roleMine === 'both') {
    return `按记牌粗估双方牌力接近（这个判断只是估计，不是明牌），谁上手谁打——不用刻意让，也别为了抢牌权拆自己的牌。`;
  }
  return null;
}

/** ③ 选这手的理由：facts 翻译成两句以内的人话（fix42：句尾挂📖技巧引用） */
function whyLines(tr, cited = new Set()) {
  /* fix137（2027-01-01）：选中"封顶单张拿牌权"（A/级牌，王+级牌已出完）时，
   * 拆对子是拿稳牌权的正经代价——structHit/bombBackup/clearLoose/flat 那几句
   * 说的是"白拆整组、让对家继续走更值"，跟"我出 A"直接打架，整段滤掉。 */
  const topCtrl = (tr.facts || []).some(f => f.k === 'topSingleControl' || f.k === 'levelSingleTopControl');
  const facts = (tr.facts || []).filter(f => !(topCtrl
    && ['structHit', 'bombBackup', 'clearLoose', 'flat'].includes(f.k)));
  const out = [];
  const pick = (f) => {
    let s = sent(f, tr);
    if (!s) return;
    const ref = TIP_REF[f.k];
    const id = typeof ref === 'function' ? ref(f, tr) : ref;
    s = cite(s, id, cited);
    if (!out.includes(s)) out.push(s);
  };
  /* fix45-A（2026-11-25，用户"出了炸弹，同花顺也得算下"）：反制资产（同花顺/
   * 炸弹能炸回来）是风险账的关键一项，优先讲——它直接回答"被压了怎么办"。
   * fix45-B：大王兜底的"有打有收"同理优先。有它们时整段放宽到三句。 */
  const bb = facts.find(f => f.k === 'bombBackup');
  const rc = facts.find(f => f.k === 'recapture');
  /* fix73（2026-12-08，img3"流两张小单牌后面怎么跑啊"）：残局硬组出完只剩 1 手时，
   * "最后一手不需要牌权"是玩家最想确认的一句——优先渲染，别被手数账挤掉。 */
  const co = facts.find(f => f.k === 'closeOut');
  /* fix48-C（2026-11-26，用户"要看到精细的算牌过程"）：开炸/硬牌的算牌账
   * （外面还有几门更大的炸+王、为什么仍要/不要开）是玩家点名要看的推理，
   * 和反制资产一样优先渲染，不许被"手数/整组"挤掉。 */
  const rk = facts.find(f => f.k === 'bombRisk');
  /* fix81：对手剩 ≤4 张、本手已判"必须开炸"时，这句是玩家提问的直接答案
   *（"怎么没提示我开炸"）——原来排在 facts 第 5 位、被 cap=2 的 down+whole
   * 挤掉，玩家只看到"少一手/现成一整组"，读不出这是开炸的救命手。 */
  const bn = facts.find(f => f.k === 'bombNow');
  const sb = facts.find(f => f.k === 'bombStopBig');
  /* fix57-F（2026-12-01，用户"要分析下是出对K，还是留着三带二AAAKK好"）：
   * 从三带二坯子里借对来跟牌的账是用户点名要看的推理，和反制资产同级优先。 */
  const tb = facts.find(f => f.k === 'trio2PairBorrow');
  /* fix77（2026-12-09，用户"对子3可以用对2级牌收"）：领小对时"手上那对级牌/A
   * 能把牌权收回来"是玩家自己算出"这手安全"的依据——与反制资产同级优先渲染，
   * 别被"压手数/现成一整组"这两条挤掉（cap=2 时它排在第三位必被砍）。 */
  const rp = facts.find(f => f.k === 'recapturePair');
  /* fix78：三条"次序账"必须被讲到——它们正是玩家问的那句：
   * 先走小三带二留级牌三带二收（图1）/ 压不住的硬牌留最后（图3）。
   * 旧版 cap=2 会让 down+whole 把它们全挤掉。 */
  const rt = facts.find(f => f.k === 'recaptureTrio2');
  const dt = facts.find(f => f.k === 'dumpTinyTrio2');
  const hf = facts.find(f => f.k === 'hardFinisher');
  const rb = facts.find(f => f.k === 'reserveBigger');
  const ol = facts.find(f => f.k === 'oneLeft');
  /* fix66-B（img2）：用户点名问"为什么不是 qqqaa"——带牌选大对的备选账优先讲 */
  const kb = facts.find(f => f.k === 'kickerAltBig');
  /* fix106：王出完后拿级牌单张是"为什么出它"的直接答案（用户图9/10/11），
   * 不能被 down+whole 两条挤掉。 */
  const lst = facts.find(f => f.k === 'levelSingleTopControl');
  const tsc = facts.find(f => f.k === 'topSingleControl');
  if (bb) pick(bb);
  if (rc) pick(rc);
  if (rp) pick(rp);
  if (rt) pick(rt);
  if (dt) pick(dt);
  if (hf) pick(hf);
  if (rb) pick(rb);
  if (ol) pick(ol);
  if (co) pick(co);
  if (bn) pick(bn);
  if (rk) pick(rk);
  if (sb) pick(sb);
  if (tb) pick(tb);
  if (kb) pick(kb);
  if (lst) pick(lst);
  if (tsc) pick(tsc);
  const cap = (bb || rc || rp || rt || dt || hf || rb || ol || co || bn || rk || sb || tb || kb || lst || tsc) ? 3 : 2;
  const taken = new Set();
  if (tsc) taken.add(tsc);
  if (lst) taken.add(lst);
  for (const f of facts) {
    if (taken.has(f)) continue;
    pick(f);
    taken.add(f);
    if (out.length >= cap) break;
  }
  return out;
}

/** 备选/首选的"最大比较序"（官方序：2 最小、级牌 16、小王 17、大王 18）——
 *  2026-11-17：altLine 说"我挑了牌更小的那个"之前必须真的更小（用户实测
 *  推荐小王却说"挑了更小的"，而级牌才是小的）。跨牌型（连对 vs 三带二）
 *  没有大小可言，不许比。 */
const topOrdOf = (combo, lv) => Math.max(...combo.cards.map(c =>
  isJoker(c) ? (suitOf(c) === 5 ? 18 : 17) : orderOfRank(rankOf(c), lv)));
const sameShape = (a, b) => !!a && !!b && a.t === b.t && (a.cards?.length ?? 0) === (b.cards?.length ?? 0);

/** ④ 备选为什么没选：讲两者的真实差别，而不是把备选的优点重复一遍 */
function altLine(tr, cited = new Set()) {
  if (!tr.runnerUp) return null;
  const name0 = comboText(tr.runnerUp, tr.lv);
  /* fix54-A（2026-11-30，用户截图"没解释为什么不出单牌5"）：单张备选
   * 统一说"单X"——"另一个选择是5"这种说法读不出是一张牌还是点数。 */
  const name = tr.runnerUp.t === 'single' ? `单${name0}` : name0;
  /* fix40（2026-11-23，用户截图"说没有选A又推荐A自相矛盾"）：首选和备选是
   * 同点数的重复候选（如 A♠ 与 A♦ 各生成一条"单A"）时，comboText 文本一样，
   * "我没有选A"撞上"出A"就是自相矛盾——这种备选没有信息量，不输出。
   * fix134（2026-12-30，用户图1"又说选a又说不选"）：旧守卫拿首选的裸名
   * （"A"）与备选的带前缀名（"单A"）直接比，永远不等——同点重复候选照样
   * 输出"我没有选单A"。改成同时比对裸名，并把"同型同点数"的重复备选一并拦下。 */
  if (tr.chosen && (comboText(tr.chosen, tr.lv) === name || comboText(tr.chosen, tr.lv) === name0)) return null;
  if (tr.chosen && tr.chosen.t === tr.runnerUp.t && tr.chosen.t === 'single'
      && !isJoker(tr.chosen.cards[0]) && !isJoker(tr.runnerUp.cards[0])
      && rankOf(tr.chosen.cards[0]) === rankOf(tr.runnerUp.cards[0])) return null;
  /* fix45-G（2026-11-25，用户"为什么出同花顺比出5555炸弹更稳——没有具体
   * 解释"）：同花顺压得过一切普通炸弹——对手开炸我还能再炸回来。这个
   * 大小的差别是硬规则，必须讲在明处。 */
  if (tr.chosen?.t === 'tonghua' && tr.runnerUp?.t === 'bomb') {
    return cite(`我没选${name}：同花顺压得过一切普通炸弹——就算对手开炸，我还能再炸回来接住牌权，比普通炸弹稳一整档。`, 'bomb-three-places', cited);
  }
  const a = tr.altAfter, c = tr.handsAfter;
  if (Number.isFinite(a) && Number.isFinite(c) && a > c) {
    /* fix49-B（2026-11-26，用户"'我没有选对级牌：12手 vs 9手'——而且要拆了结构"）：
     * 备选要多花一手时，它拆不拆结构也要说在明处——手数账+结构账一起给。 */
    return cite(`我没有选${name}：它出完你还要多花一手（${a} 手 vs 现在 ${c} 手）${tr.altBrk ? `，而且它要把手上的${tr.altBrk}拆开` : ''}。`, 'hand-count-thinking', cited);
  }
  /* fix28（2026-11-19）：选中这手自己也拆了结构（tr.brk 非空）时，不能再说
   * "没选备选是因为它拆结构"——两个都拆，这条理由就是睁眼说瞎话。 */
  if (tr.altBrk && !tr.brk) return cite(`我没有选${name}：它要把手上的${tr.altBrk}拆开，拆完这几张牌就再也组不回去了。`, 'break-for-effect', cited);
  if (tr.altBig > 0 && tr.altBig >= (tr.bigUsed || 0) + 1) {
    return `我没有选${name}：它要用更大的牌（王/级牌/A），这些留到后面抢牌权更值钱。`;
  }
  if (Number.isFinite(a) && Number.isFinite(c) && a === c) {
    /* fix63-A（2026-12-04，img1"为什么不打555没解释啊"）：自由领出选中小单张/
     * 小对、而三张/三带二是同手数的落选者时，"更稳/被压概率"那套对比答非所问
     * ——玩家问的是"为什么不直接出 555 多清两张"。真正的账：开局领小探路换
     * 信息，三张/三带二整组留到有牌权时一次走更多张（也保住带对/凑炸的变化）。 */
    if (tr.free && tr.chosen && (tr.chosen.t === 'single' || tr.chosen.t === 'pair')
        /* fix88：三张真实牌型名是 triple，旧假名 trio 已删。这里是"自由领出
         * 小单/小对 vs 留三张/三带二整组"的手数说明，与跟牌规则无关，trio2 保留。 */
        && (tr.runnerUp.t === 'triple' || tr.runnerUp.t === 'trio2')) {
      const rT = rankOf(tr.runnerUp.cards[0], tr.lv);
      const chR = rankOf(tr.chosen.cards[0], tr.lv);
      if (orderOfRank(rT, tr.lv) <= orderOfRank(chR, tr.lv)) {
        const keepBit = tr.runnerUp.t === 'trio2'
          ? `三个${rn(rT)}带对${rn(tr.runnerUp.pair)}整组留着，等有牌权时一次走 5 张，比现在甩出去更划算`
          : `三个${rn(rT)}留着能带对走三带二、也能凑炸弹，等有牌权时整组走更值`;
        return cite(`我没先出${name}——开局先用${tr.chosen.t === 'single' ? '小单张' : '小对子'}探路，换回来的信息比多清两张牌值钱；${keepBit}。`, 'order-clear-junk', cited);
      }
    }
    /* fix47-D（2026-11-26，用户"不选对6是因为要拆顺子-这个没解释"）：备选
     * 要拆结构时必须说在明处——即使手数一样，"拆不拆"本身就是差别。 */
    const brkNote = tr.altBrk && !tr.brk ? `——不过它要把手上的${tr.altBrk}拆开，这点不如首选` : '';
    /* fix50-B/D（2026-11-27，用户"为什么更稳没解释-我认为是因为有打有收，
     * 单牌6没法收而三带二有三个K收；为什么对A可以稳住这一轮呢，级牌和大王
     * 外面还多着呢"）：更稳要说数——①外面还能压它几门（对比备选）；
     * ②出完手里还有什么能收（有打有收）。不许再只说"更稳"。 */
    const steadierBits = () => {
      const nbC = tr.nbChosen, nbR = tr.nbRunnerUp;
      const bits = [];
      /* fix51-F（2026-11-28，用户"单4 也敢说'外面没有更大的同类'"）：
       * "没有更大的同类"只许在候选本身是 A/级牌/王档（ord≥14）时说——
       * 小牌永远有更大的单张/更大的对子在外面，宣称拿得稳是胡说。
       * 单张计数按"张"说，对子按"门"说（口径不同）。 */
      const unit = tr.chosen && tr.chosen.t === 'single' ? '张' : '门';
      /* fix67-H（2026-12-06，用户截图桌面 7777 炸、"顺子压不过炸弹啊"）：
       * 旧文案对顺子/连对/对子这类普通牌型说"外面没有更大的同类能压它，
       * 这一轮拿得稳"——同类确实压不过，但炸弹/同花顺照样能压，"稳"字
       * 是假的。只有候选本身是炸/同花顺/天王时才可说稳。 */
      if (nbC === 0 && topOrdOf(tr.chosen, tr.lv) >= 14) {
        const boomTier = tr.chosen && ['bomb', 'tonghua', 'saturn'].includes(tr.chosen.t);
        bits.push(boomTier
          ? '从我数过的牌看，外面没有更大的同类能压它，这一轮拿得稳'
          : '从我数过的牌看，外面没有更大的同类能压它——但顺子/对子这类普通牌型压不过炸弹和同花顺，对手手里有炸就不算稳拿，只能说同类里它最大');
      }
      else if (nbC === 0) bits.push('从我数过的牌看，外面能组出更大同类的机会已经很小，这一轮把握不小');
      else if (Number.isFinite(nbR) && nbC < nbR) bits.push(`能压它的外面还剩 ${nbC} ${unit}，能压${name}的有 ${nbR} ${unit}——出大的被压概率更小`);
      else bits.push(`能压它的外面还剩 ${nbC} ${unit}——不能说十拿九稳，但比出${name}把握大`);
      /* fix77：选中这手自己已经记了 recapturePair（下一句为什么出它就会讲
       * "手上那对级牌/A 能收"），这里再铺一遍 recapAfter 是同一句话讲两次。 */
      const rpDone = (tr.facts || []).some(f => f.k === 'recapturePair');
      if (tr.recapAfter && !rpDone) {
        /* fix62-D（2026-12-02，img6"另外有三个炸弹而不仅仅是炸弹5"）：
         * "出完还有炸弹5能接着收"只报了一门——把手上炸弹整体盘点出来
         * （真炸按口径数、准炸单列），账才算完整。 */
        const qz = tr.quasiBombs ?? 0;
        const realN = Math.max(0, (tr.bombsLeft ?? 0) - qz);
        /* fix72-A（2026-12-07，img1"0 个炸弹怎么用炸弹收啊"）：一门炸都没有
         * 的时候还说"被压了也炸得回来"是自相矛盾——这条账必须按手里的实物说。 */
        if (realN === 0 && qz === 0 && !(tr.quasiDraft > 0)) {
          bits.push(`而且它出完你手里还有${tr.recapAfter}能接着收——不过盘点下来你一门炸都没有（4张炸/同花顺都算），被压了只能靠大牌硬抢回来，别指望炸回来`);
        } else {
          bits.push(`而且它出完你手里还有${tr.recapAfter}能接着收——盘点一下，你手上有 ${realN} 个真炸（4张炸/同花顺都算）${qz > 0 ? `，另有 ${qz} 门"三张+级牌癞子"准炸` : draftText(tr)}，被压了也炸得回来`);
        }
      }
      return bits.join('；');
    };
    if (sameShape(tr.chosen, tr.runnerUp)) {
      const mine = topOrdOf(tr.chosen, tr.lv), alt = topOrdOf(tr.runnerUp, tr.lv);
      /* fix71-J（img8）：尾盘钓牌场景别说"大牌留着后面用"这种空话——账是
       * "小单钓、封顶压回、最后一张走完"。 */
      if ((tr.facts || []).some(f => f.k === 'endSmallFirst' || f.k === 'endBait') && mine < alt) {
        return `另一个选择${name}和它手数一样（都是 ${c} 手），但先出小的更划算——小单钓上来他得用大牌压，我手里的封顶正好压回去，最后一张跟着走完${brkNote}。`;
      }
      if (mine < alt) return `另一个选择${name}和它手数一样（都是 ${c} 手），我挑了牌更小的那个——大牌留着后面用${brkNote}。`;
      if (mine > alt) return `另一个选择${name}和它手数一样（都是 ${c} 手）但牌更小——我出大的：${steadierBits()}${brkNote}。`;
    }
    return `另一个选择是${name}，手数一样（都是 ${c} 手）——我挑了眼下更稳的那个：${steadierBits()}${brkNote}。`;
  }
  return `另一个选择是${name}，差别不大，我选了更稳的那个${tr.altBrk && !tr.brk ? `——它要把手上的${tr.altBrk}拆开` : ''}。`;
}

/** ④b 反事实账本（fix68，技术实现报告 §8.2）：报告指出用户反复要的"精细算牌
 *  过程"缺的不是更多形容词，而是把**落选路线也用同一套口径算一遍**。
 *  brain.js 已经把两条路线的打分、手数、控制张、喂对家事实传过来，这里只做
 *  忠实呈现：数字全部来自实际 scored，不编任何"差在哪"的因果。
 *  只在手数不占明显优势时补（手数账 altLine 已讲，不重复铺账）。 */
function ledgerLine(tr, cited = new Set()) {
  const L = tr.ledger, A = tr.altLedger;
  if (!L || !A || !tr.runnerUp || !tr.chosen || tr.mode !== 'play') return null;
  /* fix73：备选换成顺子/三带二这类"没有同型反压门数"的牌型时，nb 是 undefined——
   * 旧判定直接整行丢掉，账本凭空消失（probe-v68 C1）。只有分数/手数必须有值，
   * 压不压得住那一项拿不到就省掉。 */
  if (![L.s, A.s, L.after, A.after].every(Number.isFinite)) return null;
  if (A.after < L.after) return null;
  const nm = (c) => c.t === 'single' ? `单${rn(rankOf(c.cards[0]), tr.lv)}` : comboText(c, tr.lv);
  /* 长度优先：提示护栏 620 字，这条是增量信息——压到 ~35 字，绝不挤掉核心理由。
   * 控制张为 0 时不占位（大多数手都是 0），非 0 才显式报出来。 */
  const seg = (n, l, a, nb, team, c) =>
    `${n} ${l}手${a ? `/${a}控制` : ''}${Number.isFinite(nb) ? `/压${nb}${c.t === 'single' ? '张' : '门'}` : ''}${team ? '/喂' : ''}`;
  const gap = Math.round(L.s - A.s);
  return cite(`账本：${seg(nm(tr.chosen), L.after, L.ctrl, tr.nbChosen, L.team, tr.chosen)}；`
    + `${seg(nm(tr.runnerUp), A.after, A.ctrl, tr.nbRunnerUp, A.team, tr.runnerUp)}；差 ${gap} 分。`, 'hand-count-thinking', cited);
}

/* fix70（2026-12-06，用户"这是两个炸弹和一个准炸弹啊"）：准炸坯子（三张+配）
 * 在配被同花顺占住时 bombsQuasi 不计，玩家数出 3 门、提示只说 2 门。单列坯子
 * 并交代"配只有一张"——文案必须和手里的实物对得上。 */
function draftText(tr) {
  const qd = tr.quasiDraft ?? 0;
  if (!qd) return '';
  const rs = (tr.quasiDraftRanks || []).slice(0, 2).map(r => rn(r, tr.lv)).join('、');
  return `，另有 ${qd} 门准炸坯子（${rs} 三张+配，配只一张、跟同花顺二选一，别当普通三张拆）`;
}

/** ⑤ 下一步：按手里的真实剩余给一条可执行的动作 */
function nextLine(tr, cited = new Set()) {
  if (tr.mode !== 'play' || !tr.chosen) return null;
  const after = tr.handsAfter;
  if (after === 0) return '这手打完你就上岸了，剩下的交给对家。';
  if (after === 1) return '打完之后你只剩一把牌，下一手无论谁领出，抢到牌权就直接走。';
  if (tr.bombsLeft > 0) {
    /* fix50-A（2026-11-27，用户"哪里有4个炸弹啊"）：炸弹数要交代口径——
     * 三张+级牌（癞子）凑的准炸和真炸（4 张同点）不是一回事，混在一起报
     * 总数玩家对不上账。准炸单列。 */
    /* fix91（2026-12-13，用户"这里没有3个炸弹只有一个同花顺"/"这里有两个炸弹啊"）：
     * 只报总数、玩家无法核对，任何口径漂移都变成"AI 在胡说"。改为从账本取
     * **可打炸**并点名具体哪几门（天然/配补/准炸分开写）——玩家一眼能对上牌。 */
    const led = tr.bombLedger;
    const qz = tr.quasiBombs ?? 0;
    const realN = tr.bombsLeft - qz;
    const ledSplit = led && led.playable
      ? [`天然${led.natural}`, led.wildBuilt ? `配补${led.wildBuilt}` : '',
        led.quasi ? `准炸${led.quasi}` : ''].filter(Boolean).join('、')
      : '';
    const ledNames = led && led.items.length
      ? '：' + led.items.slice(0, 3).map(it => it.label).join('、') + (led.items.length > 3 ? '…' : '')
      : '';
    /* fix108：fix91 的炸弹账本分支只点名可打炸，漏了"三张+配但配被同花顺占住"
     * 的准炸坯子；无论走哪条分支，手里的坯子都要单列，否则又回到用户 fix70
     * "这是两个炸弹和一个准炸弹啊"的质疑。 */
    const bombTxt = led && led.playable
      ? `你手上还有 ${led.playable} 个炸弹（${ledSplit}）${ledNames}${tr.quasiDraft > 0 ? draftText(tr) : ''}`
      : `你手上还有 ${Math.max(0, realN)} 个炸弹（4张炸/同花顺都算）${qz > 0 ? `，另有 ${qz} 门准炸` : draftText(tr)}`;
    /* fix81：原兜底文案永远写"留着是常规打法……该开就开"，在本手已经开炸、
     * 对手只剩 3 张的局面下自相矛盾——玩家读到最后的"留着"就以为 AI 没叫开炸。
     * 按局面分叉：① 本手已开炸 → 明确说"这一手就是开炸"；② 对手≤4张但本手
     * 没开 → 明确说"下一手该开就开"；③ 其余才回到常规"留着"。 */
    const nearN = Math.min(...(tr.opps || []).filter(o => o && o.seat !== 2)
      .map(o => o.left).filter(Number.isFinite), 27);
    const bn = (tr.facts || []).find(f => f.k === 'bombNow');
    const chosenIsBomb = !!(tr.chosen && (tr.chosen.t === 'bomb'
      || tr.chosen.t === 'tonghua' || tr.chosen.t === 'saturn'
      || (tr.chosen.t === 'liandui' && tr.chosen.len >= 5)));
    if (chosenIsBomb && bn) {
      return cite(`${bombTxt}——这一手开的就是炸：对手只剩 ${bn.n} 张、一手就能走完，这时候炸下去是救命，不是浪费；炸完别松手，接着压。`, 'endgame-123', cited);
    }
    if (nearN <= 4 && !chosenIsBomb) {
      return cite(`${bombTxt}——对手最少的只剩 ${nearN} 张，下一手他领出就到牌权关口：该开就开，别再留。`, 'endgame-456', cited);
    }
    return cite(`${bombTxt}——留着是常规打法；对手快走完或抢关键牌权时该开就开。`, 'bomb-small-early-big-late', cited);
  }
  if (tr.partnerLeft > 0 && tr.partnerLeft <= 5) return cite(`下一手上手后记得送对家（他只剩 ${tr.partnerLeft} 张），别自己抢着走。`, 'endgame-feed-table', cited);
  return null;
}

/**
 * @param {object} tr 决策轨迹（见 brain.js 里 trace 的构造）
 * @returns {{ lines: string[], headline: string, why: string }}
 */
export function explainDecision(tr) {
  const lines = [];
  let ledgerKeep = null;   // fix68：超 620 时优先撤账本行（增量信息，不能挤掉核心理由）
  const head = tr.mode === 'pass' ? tr.passHeadline : tr.headline;
  const upFact = (tr.facts || []).find(f => f.k === 'up');
  const cited = new Set();   // fix42：📖 引用去重 + 上限 3 个
  if (tr.mode === 'play' && tr.chosen) {
    const g = stateLine(tr, cited);
    if (g) lines.push(g);
    const goal = goalLine(tr, cited);
    if (goal) lines.push(goal);
    const name = comboText(tr.chosen, tr.lv);
    if (upFact) {
      const smallest = (tr.facts || []).some(f => f.k === 'leadSmallest');
      // 亏手的出法一定是"被逼的"——先把亏说清楚，再说为什么不得不这么打。
      // 例外（2026-11-17）：开局领最小的单张/对子是主动的探路，不是亏手。
      let line = `这一手我出 ${name}。${smallest
        ? `手数上会多走一手（${tr.handsBefore}→${tr.handsAfter}），但开局领最小的牌探路是第一原则——先看清外面谁接、拿什么接，再决定后面的打法`
        : tr.free
          ? `${sent(upFact)}——说实话这一手是亏的。手上已经没有更省的打法了，先把这张清出去，比攥着不动强`
          /* fix47-E（2026-11-26，用户"根本拿不到牌权手数又增加不少-不要才是
           * 合理选择"）：亏手+拆结构时不再硬说"只能这么压"——被压+拆+亏
           * 三样占全了，实话就是"这种手以后多半该不要"。 */
          : tr.brk && tr.handsAfter > tr.handsBefore
            ? (() => {
              /* fix50-B（2026-11-27，用户截图"怎么算的没给出来，需要具体怎么
               * 解释怎么就损失更大了"）：仍推荐亏手拆结构时，账必须摆数字——
               * 手数涨几手、外面能压它的同型还剩几门、对手最少的还剩几张。
               * 三样都有来源：up/unsafe fact 与 opps。 */
              const uF = (tr.facts || []).find(f => f.k === 'unsafe');
              const nU = uF ? uF.n : 0;
              const oppMin = Math.min(...(tr.opps || [])
                .filter(o => o.seat !== 2).map(o => o.left).filter(Number.isFinite), 27);
              /* fix76（2026-12-09，用户 img2"多花 5 手还推荐啊…和手数思维严重
               * 冲突啊"）：旧文案自己写着"多花 5 手…这手仍推荐它"，理由却是
               * "外面没有更大的同类能压"——拿一次牌权去抵 5 手实亏，账是反的。
               * 现在：有"剩下的硬对能收回来"才允许讲推荐，并把这笔账摆在明处；
               * 没有回本凭据就不许出现"仍推荐"这三个字。 */
              const pb = (tr.facts || []).find(f => f.k === 'paybackBigPair');
              if (pb) {
                /* fix78（img1）：这条路真正的凭据是"留着三个级牌带对K当收回牌权的
                 * 正手"——原来只讲对5能收，玩家要的那句反而没讲。 */
                const rt2 = (tr.facts || []).find(f => f.k === 'recaptureTrio2');
                return `账摆在这：要拆${tr.brk}、手数从 ${tr.handsBefore} 涨到 ${tr.handsAfter}（多花 ${tr.handsAfter - tr.handsBefore} 手）；但这几手有地方赚回来——出完手里还留着对${rn(pb.rank)}，它自己就是一手稳牌权（对子压对子、也能整组走），拿回来就能连着走${rt2 ? `；${sent(rt2)}` : ''}`;
              }
              const press = nU > 0
                ? `外面能压它的同类还剩 ${nU} 张（已出的牌里数的）`
                : topOrdOf(tr.chosen, tr.lv) >= 14
                  ? '外面没有更大的同类能压它'
                  : '外面对它同型的反压机会已经不多';
              return `要拆${tr.brk}、手数从 ${tr.handsBefore} 涨到 ${tr.handsAfter}（多花 ${tr.handsAfter - tr.handsBefore} 手）——这是实亏，只是${press}、对手（最少的还剩 ${oppMin} 张）这轮不走完，两害相权才这么打；有手数不涨的同型出法，下一手就换`;
            })()
            : `${sent(upFact)}——说实话这一手是亏的。但桌上这手放过去，牌权就回不来了，两害相权只能这么压`}。`;
      // fix42：手数上涨的账对应技巧页"手数思维"条目，挂上引用
      line = cite(line, 'hand-count-thinking', cited);
      lines.push(line);
    } else {
      lines.push(`所以这一手我出 ${name}。${whyLines(tr, cited).join('；')}。`);
    }
    /* fix77（2026-12-09，用户"要解释的应该是为什么不出单张6"）：备选单张账和
     * "另一个选择"讲的是同一组牌时（单6 就长在三连对 6-7-8 里），两条必然重复——
     * 玩家问的是那张牌，就留能直接回答他的那条（拆一张6：多花 3 手、三连对就散了），
     * 把"另一个选择是连对6→8"整条让出来换长度。 */
    const altSameTiles = !!(tr.altAsk && tr.runnerUp && (tr.altAsk.cards || []).length
      && tr.altAsk.cards.some(c => (tr.runnerUp.cards || []).includes(c)));
    const alt = altSameTiles ? null : altLine(tr, cited);
    if (alt) lines.push(alt);
    /* fix142（2027-01-01，用户截图"为什么不先出最小的单张8，也没解释"）：
     * 首选不是单张时，玩家最容易问的就是"手上最小的散单为什么不出"——按真实账
     * 回答：它出完同样是 after 手、外面几张能压，以及同手的死准炸散张（三个9
     * 凑不成准炸）也是散张、要清也先清更小的那张。 */
    if (tr.looseAsk) {
      const la = tr.looseAsk;
      const deadBit = la.dead
        ? `；三个${rn(la.dead)}凑不成准炸（逢人配已锁在同花顺里）也是散张，要清也先清${rn(la.rank)}`
        : '';
      const whyChosen = la.chosenHasMin
        ? `${name}是现成整组、还含全场最小的牌，先走它探路`
        : `${name}是现成整组，先走它更稳`;
      lines.push(cite(`为什么不先走最小的散单${rn(la.rank)}？单${rn(la.rank)} 出完也是 ${la.after} 手，外面还有 ${la.nb} 张比它大${deadBit}——这不冲突：${whyChosen}。`, 'order-clear-junk', cited));
    }
    /* v100 图3："另一个选择明明是444555，为什么不出"——另一个同手数的整组
     * 被按住时，把它的账也亮出来：手数一样，但对手快走完必须先出大的挡住，
     * 或这手含级牌更适合留着后手收牌权。不写这条，玩家以为引擎没算过那手。 */
    if (tr.altWholeKeep) {
      const aw = tr.altWholeKeep;
      const whyBit = aw.why ? `——${aw.why}` : '——它更适合留到后面抢牌权';
      lines.push(cite(`另一个整组${aw.name}手数也一样（${aw.after} 手）${whyBit}，所以先出${name}。`, 'endgame-123', cited));
    }
    /* fix72-B（2026-12-07，img1"还有一个选择是单牌9，为什么不出单牌9没解释"
     * / img2"不理解为什么不出K"）：备选只回答了一条，玩家心里想到的第二张
     * 单牌必须也有账——手数省没省 + 外面几张压得住，两样都给数字。 */
    const ledger = ledgerLine(tr, cited);
    if (ledger) { lines.push(ledger); ledgerKeep = ledger; }
    /* fix45-B（2026-11-25，用户"没解释为什么没出单牌5，单5有打有收-大王"）：
     * 领出对子/整组时，手里"大王兜底的小单张"是正当备选路线——单X被压了
     * 下一手大王收回，有打有收。要把它讲出来，不能只字不提。 */
    const altS = tr.altSingle;
    if (altS && tr.chosen.t !== 'single') {
      const cmp = Number.isFinite(altS.after) && Number.isFinite(tr.handsAfter) && altS.after > tr.handsAfter
        ? `不过它要多花一手（${altS.after} 手 vs ${tr.handsAfter} 手）`
        : '两者手数一样';
      lines.push(cite(cite(`单${rn(altS.rank)}其实也能走——领出去就算被压，下一手大王把牌权收回来，有打有收；我先出${name}是先把现成的一整组清掉，${cmp}。`, 'play-and-recapture', cited), 'order-joker-rack', cited));
    }
    /* fix45-D（2026-11-25，用户"没解释为什么没出9999炸弹"）：手上有炸弹但
     * 没开时，把"为什么留"讲出来——用炸弹候选自己的打分理由（已经算过账），
     * 没有具体理由就讲手数账。 */
    if (tr.altBomb && (tr.bombsLeft ?? 0) > 0) {
      /* fix49-C（2026-11-27，S2 实测"4张炸·3我没有动——出完这手你手上的牌
       * 从 10 手压到 9 手"是张冠李戴）：只认炸弹自己的账（风险/留炸/反制），
       * down/up/flat 这些手数账是选中候选的，渲染在"没有动"上会误导。 */
      /* fix73：手上最大那门炸被"大炸留收官"按住时，优先讲这条——
       * 玩家问的就是"为什么不用最大的那个炸弹"（img4）。 */
      const BOMB_FACTS = ['bigBombEarly', 'bombRisk', 'keepBomb', 'bombBackup', 'unsafe', 'hardLeadEarly'];
      const bFacts = (tr.altBomb.facts || []).filter(f => BOMB_FACTS.includes(f.k))
        .sort((a, b) => BOMB_FACTS.indexOf(a.k) - BOMB_FACTS.indexOf(b.k))   // 按优先级，不按打分时的插入顺序
        .map(f => sent(f, tr)).filter(Boolean);
      const abWhy = bFacts[0]
        || (Number.isFinite(tr.altBomb.after) && Number.isFinite(tr.handsAfter)
          ? `开炸后手数不比普通出法少（${tr.altBomb.after} 手 vs ${tr.handsAfter} 手）——普通出法一样走得动，炸弹留到对手要跑牌的关键手再炸`
          : '普通出法一样走得动，炸弹留到对手要跑牌的关键手再炸');
      lines.push(cite(`${tr.altBomb.name}我没有动——${abWhy}。`, 'bomb-three-places', cited));
    }
    /* fix48-B（2026-11-26，用户"刚开局就用最大的同花顺拿一手牌权…似乎没必要"）：
     * 同花顺被"开局省弹药"规则（fix48-A）按住没出时，无论最终选中的是炸弹
     * 还是"不要"，都要把这个决定交代出来——最贵的资产为什么按兵不动，
     * 玩家必须看得见。算牌数字（各家剩牌）从候选自己的事实里带出来。 */
    /* fix52-B（2026-11-29，用户截图"这里3留给333好像更合适"）：领出选中真散张、
     * 而更小的结构牌（三个3 的 3）被留在整组里时，把这个决定讲出来——
     * 玩家要看得见"3 为什么不当探路料"。 */
    if (tr.structKeep) {
      const sk = tr.structKeep;
      const skWhy = sk.kind === 'triple'
        ? `它是手上三个${rn(sk.rank)}的一份子，三个${rn(sk.rank)}留成整组（还能带对/凑炸），拆一张当探路料就废了`
        : '它在最佳组牌里有位置（顺子/三带二要用它），拆出去等于拆自己的路';
      lines.push(cite(`单${rn(sk.rank)}我没有让你先走——${skWhy}；真散张才先走。`, 'order-clear-junk', cited));
    }
    const aq = tr.altAsk;
    /* fix142：looseAsk 已经直接回答"最小的散单为什么不出"，拆三张的备选问句
     * 就让位（否则同屏两条问句叠在一起，620 护栏还会把后面更重要的账挤掉）。 */
    const showAq = aq && !(tr.looseAsk && aq.trio);
    if (showAq) {
      /* fix77：措辞压到 ~50 字（620 护栏下，长句会把这条自己挤掉）。
       * 手数差按真实值写——"多花一手"在 9 vs 6 的局面上是假话。 */
      const cmp = aq.trio
        ? `拆完还是 ${aq.after} 手（三个${rn(aq.rank)} 变对${rn(aq.rank)}，照样占一手）`
        : (Number.isFinite(aq.after) && Number.isFinite(tr.handsAfter) && aq.after > tr.handsAfter)
          ? `它要多花 ${aq.after - tr.handsAfter} 手（${tr.handsAfter}→${aq.after}）`
          : `手数一样（都是 ${tr.handsAfter} 手）`;
      const brk = aq.brk ? `，${aq.brk}就散了` : '';
      /* fix82（2026-12-10，用户"拆了667788就会多出一个对子，而对子已经不少不好走"）：
       * 拆整组的单张，代价不止"组散了"——连对抽一张出来，剩下的对子门数反而 +1，
       * 手里对子本来就多，再多一门就是更难走的累赘；这门若是三张又配着癞子，
       * 抽一张还把准炸拆了。两条都按实数写，玩家才看得见为什么不先走它。 */
      const pairCost = aq.trioBefore === 3
        ? (aq.trioBombLost
          ? `，三个${rn(aq.rank)}配癞子本来能凑炸——抽一张只剩对${rn(aq.rank)}，还白搭一张单${rn(aq.rank)}，手里对子已经不少`
          : `，抽一张只剩对${rn(aq.rank)}、还白搭一张单${rn(aq.rank)}，手里对子已经不少`)
        : (aq.pairsAfter ?? 0) > (aq.pairsBefore ?? 0)
          ? `，拆完对子从 ${aq.pairsBefore} 门涨到 ${aq.pairsAfter} 门——对子已经不少，再多一门更难走`
          : '';
      const tail = aq.rankOrd >= 13
        ? (aq.recapName
          ? `被压了还能用${aq.recapName}收回来，可收回来还得再出一手`
          : `外面还有 ${aq.nb} 张压得住它`)
        : `外面还有 ${aq.nb} 张比它大，白送牌权`;
      lines.push(cite(`还一个选择是${aq.split ? '拆一张' : '单'}${rn(aq.rank)}——${cmp}${brk}${pairCost}，${tail}。`,
        aq.rankOrd >= 13 ? 'play-and-recapture' : 'order-clear-junk', cited));
    }
    /* fix77：同花顺账和备选单张账都是增量信息，同屏只留一条时优先回答玩家
     * 会问的那条——"为什么不出这张小牌"比"同花顺没动"更近。 */
    if (tr.altKeepTonghua && !showAq) {
      /* fix49-C：兜底只认 tonghuaKeepEarly 自己的事实——候选的其它 fact
       *（如 down/clearLoose）渲染出来会张冠李戴（S3 实测出现"同花顺没有动
       * ——出完这手手数从 9 压到 8"这种错位文案）。 */
      const th = (tr.facts || []).find(f => f.k === 'tonghuaKeepEarly')
        || (tr.altKeepTonghua.facts || []).find(f => f.k === 'tonghuaKeepEarly');
      const thWhy = th ? sent(th, tr) : '刚开局拿它接单张只换一次牌权，不值；留到对手开炸反压或收官冲游时再出，那时必抢回牌权';
      lines.push(cite(`${tr.altKeepTonghua.name}我没有动——${thWhy}。`, 'bomb-small-early-big-late', cited));
    }
    const nx = nextLine(tr, cited);
    if (nx) lines.push(nx);
  } else {
    const g = stateLine(tr, cited);
    if (g) lines.push(g);
    const goal = goalLine(tr, cited);
    if (goal) lines.push(goal);
    /* fix48-B：pass 时也要交代"同花顺为什么按着不动" */
    if (tr.altKeepTonghua) {
      /* fix49-C：兜底只认 tonghuaKeepEarly 自己的事实——候选的其它 fact
       *（如 down/clearLoose）渲染出来会张冠李戴（S3 实测出现"同花顺没有动
       * ——出完这手手数从 9 压到 8"这种错位文案）。 */
      const th = (tr.facts || []).find(f => f.k === 'tonghuaKeepEarly')
        || (tr.altKeepTonghua.facts || []).find(f => f.k === 'tonghuaKeepEarly');
      const thWhy = th ? sent(th, tr) : '刚开局拿它接单张只换一次牌权，不值；留到对手开炸反压或收官冲游时再出，那时必抢回牌权';
      lines.push(cite(`${tr.altKeepTonghua.name}我没有动——${thWhy}。`, 'bomb-small-early-big-late', cited));
    }
    const s = whyLines(tr, cited);
    lines.push(`所以这一手我建议不要。${s.length ? s.join('；') + '。' : ''}`);
    /* fix60-C（img4）：手上明明有更大的对子/三张能压却没出，把这条讲清楚——
     * 对子小牌多、这一轮不够大、留到后面抢牌权更合适。 */
    if (tr.altPairKeep) {
      const ap = tr.altPairKeep;
      const apFacts = ap.facts || [];
      /* fix105（img1）：旧版见到 structHit 就写死"拆同花顺/炸弹（终结资产）"——
       * 这手明明只是拆顺子10（手数 9→11），并没有动同花顺/炸弹，文案张冠李戴。
       * 按它自己记的事实讲：拆的是什么（brk）、手数涨几手（up）、是否真动
       * 终结资产（keepTonghua/keepBomb/assetTear）。 */
      const hardTear = apFacts.some(f => ['keepTonghua', 'keepBomb', 'assetTear', 'bombRisk', 'trio2RiskyBomb'].includes(f.k));
      const upF = apFacts.find(f => f.k === 'up');
      const hasStruct = apFacts.some(f => ['keepTonghua', 'structHit', 'keepBomb', 'assetTear'].includes(f.k));
      const brkName = ap.brk || (hasStruct ? '手上的整组结构' : '');
      const bits = [];
      if (brkName) bits.push(`它要拆${brkName.startsWith('手上的') ? '' : '手上的'}${brkName}`);
      if (upF && upF.after > upF.before) bits.push(`出完手数从 ${upF.before} 涨到 ${upF.after}`);
      if (hardTear && !bits.some(x => /同花顺|炸弹/.test(x))) bits.push('还要动终结资产');
      lines.push(cite(hasStruct
        ? `${ap.name}能压，但${bits.length ? bits.join('、') + '，' : ''}换一次小牌权不值——留着整组走更划算。`
        : `${ap.name}确实能压这一手，但手上对小牌多、这一轮它还不算大——压上去容易被更大的对子反压；先留着，等它够大或需要抢牌权的关键手再出更合适。`,
        'order-recapture', cited));
    }
    const near = (tr.opps || []).filter(o => o.seat !== 2 && o.left > 0).sort((a, b) => a.left - b.left)[0];
    const nx = tr.passNext
      || (near && near.left <= 5 ? `过完之后盯住 ${seatCn(near.seat)}：他只剩 ${near.left} 张，下一次他一出牌就得顶住。` : null);
    if (nx) lines.push(nx);
    /* fix99（图2"我有两个炸弹，应该考虑拿炸弹换牌权的"）：劝"不要"也要交代
     * 手上的炸算过、为什么不动——旧版一个字不提，玩家以为引擎没算。
     * 放在 pass 分支最后一行：620 硬护栏从尾部 pop 时这条增量最先让位，
     * 绝不挤掉"所以建议不要""最省跟法是哪张"这两条玩家点名要的答案。
     * 数字全部来自 bombLedger 与 scored 里那门炸自己的事实，一句出账。 */
    if (tr.altBombPass) {
      const bp = tr.altBombPass;
      const fs2 = bp.facts || [];
      const kt = fs2.find(f => f.k === 'keepTonghua');
      const hb2 = fs2.find(f => f.k === 'handsBlowup');
      const bb = fs2.find(f => f.k === 'bigBombEarly');
      const kb2 = fs2.find(f => f.k === 'keepBomb');
      const led2 = tr.bombLedger;
      const names2 = led2 && led2.items && led2.items.length
        ? led2.items.slice(0, 3).map(it => it.label).join('、')
        : bp.name;
      const bits = [];
      if (kt) bits.push('拆同花顺');
      if (Number.isFinite(bp.after) && Number.isFinite(tr.handsBefore) && bp.after > tr.handsBefore)
        bits.push(`手数从 ${tr.handsBefore} 涨到 ${bp.after}`);
      else if (hb2 && hb2.after > hb2.before) bits.push(`手数从 ${hb2.before} 涨到 ${hb2.after}`);
      if (!bits.length && bb) bits.push('大炸留收官');
      if (!bits.length && kb2) bits.push('留着抢关键牌权');
      if (!bits.length) bits.push(`炸完还剩 ${bp.after ?? '几'} 手`);
      const near2 = (tr.opps || []).filter(o => o.seat !== 2 && o.left > 0).sort((a, b) => a.left - b.left)[0];
      const nearTxt2 = near2 ? `对手最少还有 ${near2.left} 张、没到必须管的线` : '对手没到必须管的线';
      lines.push(cite(`还有 ${tr.bombsLeft ?? 0} 个炸（${names2}）没动——${bits.join('、')}；${nearTxt2}，开炸只换一次牌权，先忍`, 'bomb-three-places', cited));
    }
  }
  // 最多 4 句（fix45-B：带"单X有打有收"备选时放宽到 5 句——用户要更详细的推理）
  /* fix68：反事实账本作为独立一行，句数上限相应 +1（长度护栏另有 620 把关） */
  /* fix73：账本行 / 第二张单牌的账都算"增量"，句数上限必须把它们算进去——
   * 否则账本行排在第 6 位被 cap=5 直接截掉（probe-v68 C1 凭空消失）。 */
  /* fix140：牌权赛跑推演（出完这手还差几次牌权/外面几张能压）——独立一行放在
   * 叙事末尾当增量信息：620 护栏从尾部 pop 时它先让位，不挤掉核心理由/炸弹账。 */
  const fcf = (tr.facts || []).find(f => f.k === 'forecast');
  if (fcf) {
    const fsF = sent(fcf, tr);
    if (fsF) lines.push(cite(fsF, 'hand-count-thinking', cited));
  }
  const cap = (tr.altSingle || tr.altBomb || tr.altBombPass || tr.altKeepTonghua || tr.structKeep
    || tr.altPairKeep || tr.ledger || tr.altAsk || fcf) ? 7 : 5;
  let out = lines.filter(Boolean).slice(0, cap);
  /* fix68：620 是硬护栏。先撤反事实账本（增量信息），仍超则从尾部撤增量行
   * ——叙事顺序是"数牌→角色→出牌理由→备选→增量"，前 3 句核心账任何情况下
   * 都不删。旧版靠抽样随机避开这几行长提示，固定种子后暴露出来，这里根治。 */
  if (ledgerKeep && out.includes(ledgerKeep) && out.join('').length > 620) {
    out = out.filter(x => x !== ledgerKeep);
    ledgerKeep = null;
  }
  while (out.length > 3 && out.join('').length > 620) out.pop();
  /* fix126：被 620 字护栏 pop 掉的行若已挂过引用，它占掉的 MAX_CITE 名额会变成
   * "幽灵引用"——后续补缺的稀有规则账被误判名额已满而永远露不了脸。按最终 out
   * 实际出现的引用回收名额。 */
  for (const id of [...cited]) {
    let title = '';
    try { title = tipShortTitle(id); } catch { title = ''; }
    if (title && !out.some(l => l.includes(title))) cited.delete(id);
  }
  /* fix119：两条只存在于"被否决候选"里的技巧账——被否的候选不会进入
   * tr.facts，所以 whyLines 永远看不见它们。把决策证据（上一手是炸拿到的
   * 牌权却没送小单 / 拆同花顺配小炸弹被否）补成一行增量，仅在 620 字护栏
   * 内且本条提示尚未引用该技巧时追加，核心叙事顺序与内容完全不动。 */
  /* fix119：补缺不抢位——核心叙事（数牌/角色/出牌理由/备选/账本）定型后，
   * 才从本手 facts 里挑尚未在本条提示出现的技巧账追加 1~2 句；只有 620 字
   * 护栏与引用名额都还够才加，绝不挤掉历史探针点名的核心句。 */
  const refOf = (f) => {
    const ref = TIP_REF[f.k];
    return typeof ref === 'function' ? ref(f, tr) : ref;
  };
  const RARE_KEYS = new Set(['probe', 'pairProbe', 'jokerSingleLead', 'noJokerTrio2Lead',
    'gunFirst', 'wildBomb', 'minPairBeat', 'akSplitDefense', 'weakBombSplit',
    'tonghuaSmallBomb', 'playRecapture', 'endFour', 'endFive', 'endFivePair',
    'endSix', 'endSixTriple', 'endSevenEight', 'endNineTen', 'endgamePrefer',
    'bombThenFeed', 'doubleTributeLead', 'doubleTributeNoJoker']);
  let added = 0;
  const rareCands = (tr.facts || [])
    .map((f, i) => ({ f, i, id: refOf(f) }))
    .filter(x => x.id && !cited.has(x.id))
    .sort((a, b) => (RARE_KEYS.has(a.f.k) ? 0 : 1) - (RARE_KEYS.has(b.f.k) ? 0 : 1) || a.i - b.i);
  /* fix126：稀有规则账（RARE_KEYS，如开局 pairProbe《情况不明，对子先行》）如果
   * 整句塞不进 620 字，先把它的纯 📖 引用名额预留出来（只在主句尾补一个 tag），
   * 防止后面的短句把最后几十个字占满，导致这条规则在实战里永远露不了脸。 */
  let reservedTagLen = 0;
  const pendingTags = [];
  for (const { f, id } of rareCands) {
    if (added >= 4 || cited.size >= MAX_CITE || cited.has(id)) continue;
    const text = sent(f, tr);
    if (!text || out.some(l => l.includes(text))) continue;
    const tagLen = tipTag('', id).length;
    const lenNow = out.join('').length + reservedTagLen;
    if (lenNow + text.length + tagLen > 620) {
      if (RARE_KEYS.has(f.k) && lenNow + tagLen <= 620
          && !pendingTags.some(x => x.id === id)) {
        pendingTags.push({ id });
        reservedTagLen += tagLen;
      }
      continue;
    }
    out.push(cite(text, id, cited));
    added++;
  }
  if (pendingTags.length && cited.size < MAX_CITE) {
    const mi = out.findIndex(l => l.startsWith('所以这一手我出') || l.startsWith('这一手我出'));
    if (mi >= 0) {
      for (const { id } of pendingTags) {
        if (cited.size >= MAX_CITE || cited.has(id)) continue;
        const tag = tipTag('', id);
        if (out.join('').length + tag.length > 620) continue;
        out[mi] += tag;
        cited.add(id);
      }
    }
  }
  const extraRare = [];
  if (tr.bombFeedTemptation && !cited.has('bomb-then-feed')) {
    extraRare.push(['炸完牌权在手，这轮不领小单/小对还给下家——白炸一次；走整组或顶大牌卡住下家。', 'bomb-then-feed']);
  }
  if (tr.tonghuaBombRejected && !cited.has('break-tonghua-for-small-bomb')) {
    extraRare.push(['拆同花顺去配小炸弹是双输——同花顺压得过一切普通炸弹，拆完手数没降、牌权也未必抢得到，留着整组走。', 'break-tonghua-for-small-bomb']);
  }
  if (tr.chosen && tr.endgameHeuristicConflict && !cited.has('endgame-5double-6triple')) {
    const h = tr.endgameHeuristicConflict;
    extraRare.push([`对手剩 ${h.n} 张，口诀是"${h.n === 5 ? '逢五出双' : '逢六出三'}"；但按这手要拆${h.brk}，手数账不划算，所以改走当前这手。`, 'endgame-5double-6triple']);
  }
  for (const [text, id] of extraRare) {
    if (cited.size >= MAX_CITE || cited.has(id)) continue;
    const line = cite(text, id, cited);
    if (out.join('').length + line.length <= 620) out.push(line);
  }
  /* 核心句已经占满 620 字时，补一句会挤掉它；对未露脸的稀有局面账改为
   * 在主出牌句尾补挂一个 📖 引用（只多 ~12 字，不加新句），保证技巧页
   * 规则在实战提示里都能露脸，同时核心推理一句不动。 */
  if (cited.size < MAX_CITE) {
    const mainIdx = out.findIndex(l => l.startsWith('所以这一手我出') || l.startsWith('这一手我出'));
    if (mainIdx >= 0) {
      let tagged = 0;
      for (const { f, id } of rareCands) {
        if (tagged >= 2 || cited.size >= MAX_CITE || cited.has(id)) continue;
        const tag = tipTag('', id);
        if (out.join('').length + tag.length > 620) break;
        out[mainIdx] += tag;
        cited.add(id);
        tagged++;
      }
    }
  }
  return polishZeroIn({ lines: out, headline: head || '', why: lines.slice(0, 3).join(' ') });
}

/** 一句话结论（提示条第一行 / 回放"AI 判断"用）：只讲最硬的那条理由 */
export function headlineOf(tr) {
  if (tr.mode === 'pass') return tr.passHeadline || '这手先不要';
  if (!tr.chosen) return '';
  const name = comboText(tr.chosen, tr.lv);
  const f = (tr.facts || [])[0];
  const bits = [];
  if (f?.k === 'finish') bits.push('这一手出完就上岸');
  else if (f?.k === 'up') {
    bits.push((tr.facts || []).some(x => x.k === 'leadSmallest')
      ? '开局先出最小的牌探路'
      : `只能这么压（手数会到 ${f.after}）`);
  }
  else if (f?.k === 'down') bits.push(`手数 ${f.before}→${f.after}`);
  else if (f?.k === 'clearLoose') bits.push(f.all && f.n === 1 ? '先清最散的一张小牌' : `清掉 ${f.n} 张散牌`);
  else if (f?.k === 'feedPartner') bits.push(`送对家一手（他剩 ${f.n} 张）`);
  else if (f?.k === 'oppMust') bits.push(`${seatCn(f.seat)} 只剩 ${f.n} 张，必须顶`);
  /* fix40-B（2026-11-23，用户截图"推荐对Q 却没有任何拆结构提示"）：选中这手
   * 会拆掉理牌组（顺子/连对/同花顺…）时，标题必须直接说出来——用户一眼
   * 要能看到"这手动了结构"，不能只埋在③的明细里。 */
  if (tr.brk) bits.push(`要拆${tr.brk}`);
  /* v0.16 修"外面压不住"：这话只有普通牌型才敢说（从已出的牌看）。
   * 炸弹/同花顺说"外面压不住"是拍脑袋——外面完全可能还有更大的炸（用户实测抓到）。
   * 记牌器只能证明"已出的牌里没有"，不能证明"没出的牌里没有"。
   * 2026-11-17 再收紧（用户截图"顺子宣称外面接不住、三连对宣称接不住"）：
   * ① 自由出牌时 beaterCount 根本没算（强制 0），据此说"接不住"是凭空捏造；
   * ② 顺子/连对/三带二/钢板只会被"更大的同型或炸弹"接住，单张比较序在这里
   *    说了不算——"能压/接不住"的数字只对单张/对子有效。 */
  const hard = tr.chosen && ['bomb', 'tonghua', 'saturn'].includes(tr.chosen.t);
  /* 只有打分时真的记了 safe/unsafe 事实的（单张/对子跟牌）才允许下断言——
   * 数字必须来自真实的算牌，不许凭空说。 */
  const safeFact = (tr.facts || []).find(f => f.k === 'safe');
  const unsafeFact = (tr.facts || []).find(f => f.k === 'unsafe');
  if (!tr.free && safeFact) {
    bits.push(hard ? '先抢一手牌权' : '从已出的牌看，外面接不住');
  } else if (!tr.free && unsafeFact && unsafeFact.n > 0) {
    bits.push(`外面还有 ${unsafeFact.n} 张能压`);
  } else if (hard) {
    bits.push('先抢一手牌权');
  }
  if (!bits.length) bits.push('这是眼下最省的一手');
  return polishZeroCards(`出${name} —— ${bits.join('，')}`);
}

export const __test = { sent, stateLine, goalLine, headlineOf, TIP_REF, cite };
export default { explainDecision, headlineOf, typeCn };
