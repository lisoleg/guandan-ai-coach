/* probe-v69.mjs —— 2026-12-06 用户 11 条截图反馈的规则锁
 * A(img9/img10)：拆炸候选不再享受"还有炸弹能炸回来"幻账
 * C(img6)：水平分弱牌补偿门槛 55 + 名次权重随牌力浮动
 * D(img1/img7)：记牌首句加"对家没出大王→手上多半没大王"
 */
import { readFileSync } from 'node:fs';
const brain = readFileSync(new URL('../coach/brain.js', import.meta.url), 'utf8');
const explain = readFileSync(new URL('../coach/explain.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); console.log(`  ✓ ${name}`); pass++; }
  catch (e) { console.log(`  ❌ ${name}: ${e.message}`); fail++; }
}

console.log('A img9/img10：拆炸候选不吃 bombBackup 幻账');
check('A1 拆炸时禁用 bombBackup 的窄闸门存在', () => {
  if (!/const tearAsset = !!split \|\| !!bombRisk;/.test(brain))
    throw new Error('缺 tearAsset 判定');
  if (!/TIER\(p\) === 0 && !isFree && !tearAsset/.test(brain))
    throw new Error('拆炸候选仍可能吃到 bombBackup');
});

console.log('C img6：牌力评分权重');
check('C1 弱牌补偿门槛 55', () => {
  if (!/weakAdj = pw && pw\.score < 55/.test(html)) throw new Error('门槛未提到 55');
});
check('C2 名次分随牌力打折', () => {
  if (!/rankBlame = pw \? Math\.min\(1, 0\.55/.test(html)) throw new Error('缺 rankBlame');
});
check('C3 名次权重随牌力浮动', () => {
  if (!/rankW = pw \? 0\.32/.test(html)) throw new Error('缺 rankW 浮动');
});

console.log('D img1/img7：对家大王记牌推断');
check('D1 brain 计算 partnerBigOut', () => {
  if (!/let partnerBigOut = false;/.test(brain)) throw new Error('缺 partnerBigOut 计算');
  if (!/log\?\.partnerPlays ?.*partnerSeat/.test(brain)) throw new Error('未从对家出牌记录判断');
});
check('D2 explain 讲出对家没大王', () => {
  if (!/tr\.partnerBigOut === false/.test(explain)) throw new Error('stateLine 未用 partnerBigOut');
  if (!/对家到现在没出过大王/.test(explain)) throw new Error('缺"对家没出大王"文案');
});

console.log(`\nprobe-v69：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
