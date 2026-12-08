import { GuandanGame } from '../guandan-game.js';
import { legalPlays } from '../guandan-core.js';
for (let g = 0; g < 3; g++) {
  const game = new GuandanGame({ levelIdx: 3, auto: true, autoMs: 0 });
  let guard = 0;
  while (!game.isOver() && guard++ < 20000) {
    if (game.phase !== '出牌') break;
    if (game.turn !== 0) { if (!game.aiStep()) break; continue; }
    const t = game.teach();
    const txt = (t.story || []).join('');
    if (txt.length > 620) console.log(`[long ${txt.length}] ${txt}\n`);
    const last = (game.last && game.lastPlayer !== 0) ? game.last : null;
    const cs = legalPlays(game.hands[0], last, game.level);
    if (cs && cs.length) game.playHuman(cs[0].cards);
    else if (!game.passHuman().ok) break;
  }
}
