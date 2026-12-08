// 猎杀：三个X带对Y 但 cards 里 X 不足三张（或 trio2 只有 4 张）
import { GuandanGame } from '../guandan-game.js';
import { legalPlays, rankOf, isJoker, isWildCard } from '../guandan-core.js';

let bad = 0, checked = 0, wildTrio2 = 0;
for (let g = 0; g < 80; g++) {
  const game = new GuandanGame({ levelIdx: g % 13, auto: true, autoMs: 0 });
  console.error(`局${g} 级${game.level} 开始`);
  let guard = 0;
  while (!game.isOver() && guard++ < 30000) {
    if (game.phase === '出牌' && game.turn !== 0) game.aiStep();
    else if (game.phase === '出牌' && game.turn === 0) {
      if (!(game.last && game.lastPlayer !== 0) && game.passHuman().ok) continue;
      const cands = legalPlays(game.hands[0], game.last, game.level);
      if (cands && cands.length) game.playHuman(cands[0].cards);
    } else break;
  }
  const tl = game.buildTimeline();
  for (const st of tl) {
    if (st.kind !== 'play') continue;
    checked++;
    const c = st.combo;
    if (c.t !== 'trio2') continue;
    const wilds = st.cards.filter(x => isWildCard(x, game.level)).length;
    if (wilds) wildTrio2++;
    const nTrio = st.cards.filter(x => !isJoker(x) && rankOf(x) === c.trio).length;
    const nWild = wilds; // 王不能当癞子，wild 只可能是红桃级牌
    const nPair = st.cards.filter(x => !isJoker(x) && rankOf(x) === c.pair).length;
    if (st.cards.length !== 5 || nTrio + (nWild ? 0 : 0) < 3 - 0 && nTrio < 3) {
      // 上面条件写复杂了，直接打印所有可疑
    }
    if (st.cards.length !== 5 || nTrio < 3 || nPair < 2) {
      /* 癞子（红桃级牌）顶三头/带牌是合法的——先补三头、再补带牌，
       * 两处缺口加起来超过癞子张数才是真异常（2026-11-23 口径修正）。 */
      const needTrio = Math.max(0, 3 - nTrio);
      const needPair = Math.max(0, 2 - nPair);
      if (needTrio + needPair > wilds) {
        bad++;
        console.log(`[局${g}] 级${game.level} combo=${JSON.stringify(c)} cards=${JSON.stringify(st.cards)} trio实${nTrio} pair实${nPair} 癞子${wilds} 总${st.cards.length}`);
      }
    }
  }
}
console.log(`共检查 ${checked} 手出牌（trio2 含癞子 ${wildTrio2} 手），异常 ${bad} 手`);
