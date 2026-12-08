/**
 * test/story-probe.mjs —— 人话推理走查（不入测试套件，人工看文案）
 * 用法：node test/story-probe.mjs [局数] [每局采样数]
 */
import { GuandanGame } from '../guandan-game.js';
import { legalPlays } from '../guandan-core.js';

const G = +(process.argv[2] || 2);
const K = +(process.argv[3] || 6);
let shown = 0;

for (let gi = 0; gi < G; gi++) {
  const game = new GuandanGame({ levelIdx: gi % 13, auto: true, autoMs: 0 });
  let guard = 0, seen = 0;
  console.log(`\n════════ 第 ${gi + 1} 局（级牌 ${game.level}）════════`);
  while (!game.isOver() && guard++ < 30000) {
    if (game.phase !== '出牌') break;
    if (game.turn !== 0) { if (!game.aiStep()) break; continue; }
    const t = game.teach();
    if (seen++ % Math.max(1, Math.floor(6 / K)) === 0 && shown < K * G) {
      shown++;
      console.log(`\n— ${game.hands[0].length} 张手牌` + (game.last ? `｜桌上：${game.lastPlayer === 0 ? '我' : ['你', '右手AI', '对家', '左手AI'][game.lastPlayer]} 的 ${game.last.t}` : '｜自由领出'));
      console.log('  结论：', t.text);
      for (const l of t.story || []) console.log('   ·', l);
      console.log('  协作：', (t.coop || []).slice(0, 2).join(' / '));
    }
    const last = (game.last && game.lastPlayer !== 0) ? game.last : null;
    const cs = legalPlays(game.hands[0], last, game.level);
    if (cs && cs.length) game.playHuman(cs[0].cards);
    else if (!game.passHuman().ok) break;
  }
  console.log(`  → 结果：${game.finished.map(s => ['你', '右手', '对家', '左手'][s]).join(' > ')}`);
}
