// 进贡 / 还贡 / 抗贡 规则回归
import { GuandanGame } from '../guandan-game.js';
import { makeDeck, mkCard, rankOf, suitOf, isJoker } from '../guandan-core.js';

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('✓', name); } catch (e) { fail++; console.log('✗', name, '-', e.message); } };

const fresh = () => {   // 造一个干净牌局（27×4），不自动开局
  const g = new GuandanGame({ level: 2, skill: 'normal', onEvent: () => {} });
  const deck = makeDeck();
  g.hands = [deck.slice(0, 27), deck.slice(27, 54), deck.slice(54, 81), deck.slice(81, 108)];
  g.finished = []; g.lastRank = null; g.pendingReturn = []; g.log = [];
  g.phase = '出牌'; g.turn = 0;
  return g;
};

// ① 单下：只由末游向头游进贡，进贡后由贡牌者（下游）先出（官方规则）
{
  const g = fresh();
  g.lastRank = [0, 1, 2]; g.finished = [0, 1, 2];       // 0/1 不同队 → 单下，末游=3
  g.hands[3] = g.hands[3].filter(c => suitOf(c) !== 5); // 移除大王，避免抗贡
  g._tribute();
  const line = g.log.join(' | ');
  t('单下：只有末游(3)进贡给头游(0)', () => {
    if (!/左手AI 进贡 .* 给 你/.test(line)) throw new Error(line);
    if (/你 进贡/.test(line)) throw new Error('头游不该进贡：' + line);
  });
  t('单下：进贡后由贡牌者（下游3）先出', () => { if (g.turn !== 3) throw new Error('turn=' + g.turn); });
}

// ② 双下：两家各进贡，大的给头游、小的给二游；贡大牌者先出
{
  const g = fresh();
  g.lastRank = [0, 2, 1]; g.finished = [0, 2, 1];       // 0/2 同队 → 双下，输方=1、3
  g.hands[1] = g.hands[1].filter(c => suitOf(c) !== 5); // 合计大王<2，避免抗贡
  g.hands[3] = g.hands[3].filter(c => suitOf(c) !== 5);
  g._tribute();
  const line = g.log.join(' | ');
  t('双下：输方两家都进贡', () => {
    if (!/进贡/.test(line)) throw new Error(line);
    const gifts = (line.match(/进贡/g) || []).length;
    if (gifts < 2) throw new Error('进贡次数=' + gifts + '：' + line);
  });
  t('双下：大的贡牌给头游(0)', () => {
    const m = g.log.filter(x => x.includes(' 进贡 ')).map(l => l.match(/(.+) 进贡 .* 给 (.+)/));
    if (m[0][2] !== '你') throw new Error('第一笔收贡方=' + m[0][2] + '：' + line);
  });
  t('双下：进贡方与收贡方不是同一人', () => {
    for (const l of g.log.filter(x => x.includes(' 进贡 '))) {
      const m = l.match(/(.+) 进贡 .* 给 (.+)/);
      if (m && m[1] === m[2]) throw new Error('自进贡：' + l);
    }
  });
  t('双下：贡大牌者先出（非头游自己）', () => { if (g.turn !== 1 && g.turn !== 3) throw new Error('turn=' + g.turn); });
}

// ③ 抗贡：输方手握两张大王 → 不进贡
{
  const g = fresh();
  g.lastRank = [0, 1, 2]; g.finished = [0, 1, 2];
  g.hands[3] = g.hands[3].filter(c => !isJoker(c)).concat([mkCard(15, 5, 0), mkCard(15, 5, 1)]); // 两张大王
  g._tribute();
  t('抗贡：手握双王不进贡', () => { if (!g.log.some(l => l.includes('抗贡'))) throw new Error(g.log.join('|')); });
  t('抗贡：由上游先出', () => { if (g.turn !== 0) throw new Error('turn=' + g.turn); });
}

// ④ 还贡：人类收贡 → 必须由 UI 还一张（未还之前不能进入出牌）
{
  const g = fresh();
  g.lastRank = [0, 1, 2]; g.finished = [0, 1, 2];
  g.hands[3] = g.hands[3].filter(c => !isJoker(c)).concat([mkCard(15, 5, 0), mkCard(15, 5, 1)]); // 先保证不抗贡的另一局
  g.hands[3] = g.hands[3].filter(c => !(isJoker(c) && suitOf(c) === 5)).concat([mkCard(14, 0, 0)]);
  g._tribute();
  const mine = (g.pendingReturn || []).filter(p => p.to === 0);
  t('还贡：头游是人类时进入进贡阶段等待还贡', () => { if (g.phase !== '进贡' || !mine.length) throw new Error('phase=' + g.phase); });
  const opts = g.returnOptions();
  t('还贡：有合法还贡选项', () => { if (!opts.length) throw new Error('空'); });
  const before = g.hands[0].length;
  g.chooseReturn(opts[0]);
  t('还贡：还出后回到出牌阶段', () => { if (g.phase !== '出牌') throw new Error('phase=' + g.phase); });
  t('还贡：还出后手牌 -1', () => { if (g.hands[0].length !== before - 1) throw new Error('len=' + g.hands[0].length); });
}

// ⑤ 连局：nextGame 后不会有"自己给自己进贡"
{
  const g = fresh();
  g.lastRank = [2, 0, 1]; g.finished = [2, 0, 1];       // 对家头游、二游是你 → 双下（对手赢）
  g.hands[1] = g.hands[1].filter(c => suitOf(c) !== 5);
  g.hands[3] = g.hands[3].filter(c => suitOf(c) !== 5);
  g._tribute();
  t('连局：无自进贡日志', () => {
    for (const l of g.log.filter(x => x.includes(' 进贡 '))) {
      const m = l.match(/(.+) 进贡 .* 给 (.+)/);
      if (m && m[1] === m[2]) throw new Error(l);
    }
  });
  t('连局：先出者是贡牌者（输方 1 或 3）', () => { if (g.turn !== 1 && g.turn !== 3) throw new Error('turn=' + g.turn); });
}

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
