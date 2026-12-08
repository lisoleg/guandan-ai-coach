/* 接风探针：某家出完最后一手、其余全过 → 应由其对家接风（(seat+2)%4）。
 * 2026-11-14 用户反馈："右手AI走完没人接应该是左手AI接风"。 */
import { GuandanGame } from '../guandan-game.js';
import { mkCard } from '../guandan-core.js';

const C = (r, s) => mkCard(r, s, 0);

function mkGame() {
  const g = new GuandanGame({ levelIdx: 1, auto: false, onEvent: () => {} });
  g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
  return g;
}

let fail = 0;
function check(name, cond, extra = '') {
  console.log(`${cond ? '✓' : '✗'} ${name}${extra ? '  ' + extra : ''}`);
  if (!cond) fail++;
}

// 场景A：右手AI(3)出完最后一手，0/1/2 全过 → 左手AI(1) 接风
{
  const g = mkGame();
  g.hands[3] = [C(7, 0), C(7, 1)];
  g.hands[0] = [C(4, 0)]; g.hands[1] = [C(4, 1)]; g.hands[2] = [C(4, 2)];
  g.turn = 3; g.last = null; g.passCount = 0;
  g._apply(3, { t: 'pair', rank: 7, cards: [C(7, 0), C(7, 1)] });
  g._pass(0); g._pass(1); g._pass(2);
  check('A: 右手AI出完+全过 → 左手AI接风', g.turn === 1, `turn=${g.turn}`);
  check('A: 右手AI已记名次', g.finished.includes(3), `finished=${g.finished}`);
}

// 场景B：右手AI(3)出完，左手AI(1)压住 → 牌权继续按座次走（下家=2），不接风
{
  const g = mkGame();
  g.hands[3] = [C(7, 0), C(7, 1)];
  g.hands[1] = [C(9, 0), C(9, 1), C(8, 1)];   // 多留一张，压完不走完
  g.hands[0] = [C(4, 0)]; g.hands[2] = [C(4, 2)];
  g.turn = 3; g.last = null; g.passCount = 0;
  g._apply(3, { t: 'pair', rank: 7, cards: [C(7, 0), C(7, 1)] });
  g._apply(1, { t: 'pair', rank: 9, cards: [C(9, 0), C(9, 1)] });
  check('B: 左手AI压住 → 下家(2)行动', g.turn === 2 && g.lastPlayer === 1, `turn=${g.turn} lastPlayer=${g.lastPlayer}`);
}

// 场景C：我(0)出完、对家(2)没出完 → 亮牌 + 全过后对家(2)接风
{
  const g = mkGame();
  g.hands[0] = [C(10, 0), C(10, 1)];
  g.hands[2] = [C(5, 0), C(5, 1), C(6, 0)];
  g.hands[1] = [C(4, 1)]; g.hands[3] = [C(4, 2)];
  g.turn = 0; g.last = null; g.passCount = 0;
  g._apply(0, { t: 'pair', rank: 10, cards: [C(10, 0), C(10, 1)] });
  g._pass(1); g._pass(2); g._pass(3);
  check('C: 我出完+全过 → 对家接风', g.turn === 2, `turn=${g.turn}`);
  check('C: 我出完对家没出完 → 亮牌', g.revealPartner === true);
}

// 场景D：我(0)出完且左右手AI也已走完 → 活着的对家(2)接风
{
  const g = mkGame();
  g.finished = [1, 3];
  g.hands[0] = [C(6, 1)]; g.hands[2] = [C(6, 0)]; g.hands[1] = []; g.hands[3] = [];
  g.turn = 0; g.last = null; g.passCount = 0;
  g._apply(0, { t: 'single', rank: 6, cards: [C(6, 1)] });
  g._pass(2);
  check('D: 对家是唯一活人且没压 → 对家接风', g.turn === 2, `turn=${g.turn} finished=${g.finished}`);
}

console.log(fail === 0 ? '接风探针全部通过' : `接风探针 ${fail} 项失败`);
process.exit(fail === 0 ? 0 : 1);
