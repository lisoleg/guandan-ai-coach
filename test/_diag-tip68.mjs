/** 临时诊断（diag-/_- 前缀不进交付包）：复刻 test-tip-refs 实战抽样，打印违规原文 */
import { GuandanGame } from '../guandan-game.js';
import { legalPlays } from '../guandan-core.js';
const BAD = /\bundefined\b|\bnull\b|NaN|\[object/i;
const SEEDS = [20261206, 20261207, 20261208];
let n = 0;
for (const seed of SEEDS) {
  const game = new GuandanGame({ levelIdx: 3, auto: true, autoMs: 0, seed });
  let guard = 0;
  while (!game.isOver() && guard++ < 20000) {
    if (game.phase !== '出牌') break;
    if (game.turn !== 0) { if (!game.aiStep()) break; continue; }
    const t = game.teach();
    if (t.story) {
      const txt = t.story.join('');
      if (BAD.test(txt) || txt.length > 620) {
        console.log(`\n[seed=${seed} len=${txt.length}] BAD=${BAD.test(txt)}`);
        t.story.forEach((s, i) => console.log(`  ${i + 1}. ${s}`));
        n++;
      }
    }
    const last = (game.last && game.lastPlayer !== 0) ? game.last : null;
    const cs = legalPlays(game.hands[0], last, game.level);
    if (cs && cs.length) game.playHuman(cs[0].cards);
    else if (!game.passHuman().ok) break;
  }
}
console.log(`\n违规 ${n} 手`);
