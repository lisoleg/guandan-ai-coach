// 决定性实验：复现"右手AI 三个K带对10 只显示4张"
// 用户局面的已知事实：
//   - 打2（level=15），右手AI 首攻后第二手跟打（左手AI 先领出5张，你跟5张，右手AI 第三个行动）
//   - 右手AI 出牌前手牌 27 张（由回放 22 张快照 + 5 张出牌反推）：
//     大王, 2♠, 2♥×2(双癞子), 2♣, K♦, K♣, Q♥, Q♦, Q♣, J♠, 10♠, 10♥,
//     8♠, 8♥, 7♦, 7♣, 6♠, 6♥, 6♦, 6♣, 5♣, 5♦, 4♠, 4♦, 4♥, 3♣
//   - 它出了"三个K带对10"，回放条里只有 K♦ K♣ 10♠ 10♥ 四张（癞子2♥不见了）
import { mkCard, enumerateCombos, legalPlays, comboText } from '../guandan-core.js';

const level = 15;   // 打2
const hand = [
  mkCard(15, 5, 0),                       // 大王
  mkCard(15, 0, 0),                       // 2♠
  mkCard(15, 1, 0), mkCard(15, 1, 1),     // 2♥ ×2（两张癞子！）
  mkCard(15, 3, 0),                       // 2♣
  mkCard(13, 2, 0), mkCard(13, 3, 0),     // K♦ K♣（只有两张自然K！）
  mkCard(12, 1, 0), mkCard(12, 2, 0), mkCard(12, 3, 0),   // Q♥ Q♦ Q♣
  mkCard(11, 0, 0),                       // J♠
  mkCard(10, 0, 0), mkCard(10, 1, 0),     // 10♠ 10♥
  mkCard(8, 0, 0), mkCard(8, 1, 0),       // 8♠ 8♥
  mkCard(7, 2, 0), mkCard(7, 3, 0),       // 7♦ 7♣
  mkCard(6, 0, 0), mkCard(6, 1, 0), mkCard(6, 2, 0), mkCard(6, 3, 0),  // 6×4
  mkCard(5, 3, 0), mkCard(5, 2, 0),       // 5♣ 5♦
  mkCard(4, 0, 0), mkCard(4, 2, 0), mkCard(4, 1, 0),      // 4♠ 4♦ 4♥
  mkCard(3, 3, 0),                        // 3♣
];
console.log('手牌数 =', hand.length);

// ① 全手枚举：三个K带对10 的候选里，癞子参与情况
const all = enumerateCombos(hand, null, level);
const trioK = all.filter(c => c.t === 'trio2' && c.trio === 13 && c.pair === 10);
console.log('\n== 全手枚举 {trio:K, pair:10} 候选 ==');
for (const c of trioK) console.log(`  ${comboText(c, level)} cards(${c.cards.length}) = [${c.cards.join(',')}]`);

// ② 模拟 _findCombo：AI decide 选了 5 张的候选后，用子集重算
//    用户局面：左手AI 领出（last ≠ null），三个K能压、三个10带对K压不了
const subset5 = [40, 55, 27, 7, 22];   // K♦=40, K♣=55, 2♥=27(癞子), 10♠=7, 10♥=22
console.log('\n== 子集重算 _findCombo（last=顺子/小对等，三个K能压的场景） ==');
// 试 last：一个 trio2 trio=10 的上一手（10<13，K trio 能压，10 trio 不能）
const fakeLast = { t: 'trio2', trio: 10, pair: 5, cards: [7, 20, 47, 3, 18] };
const cands = legalPlays(subset5, fakeLast, level);
console.log('候选数 =', cands.length);
for (const c of cands) console.log(`  ${comboText(c, level)} (${c.cards.length}张) cards=[${c.cards.join(',')}]`);
cands.sort((a, b) => b.cards.length - a.cards.length);
const exact = cands.filter(c => c.cards.length === subset5.length);
const chosen = exact[0] || cands[0];
console.log('\n_findCombo 返回:', chosen ? `${comboText(chosen, level)} cards(${chosen.cards.length}) = [${chosen.cards.join(',')}]` : 'null');
console.log(chosen && chosen.cards.length !== 5 ? '!!! cards 不足 5 张 —— 复现成功' : 'cards = 5 张，未复现（癞子在）');
