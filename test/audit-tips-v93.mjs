/**
 * audit-tips-v93.mjs —— 技巧页 × 引擎 一致性审计（2026-12-14，fix93）
 *
 * 起因：技巧页开头写着"所有 id 与引擎里实际生效的规则一一对应"。逐条核对发现
 * 3 条对不上（炸完送小单没做、单十双九是纯经验、牌力公式是说明文）。玩家照着
 * 技巧页去预期 AI 行为会落空——**这是 A 层（事实）错，不是"没做到位"**。
 *
 * 这关做两件事：
 *   ① 覆盖：每条技巧的 engine 等级必须合法；rule 必须被 explain.js 引用（真在生效），
 *      advice/doc 必须**不**被引用（不许冒充规则）。
 *   ② 数字不漂：技巧页《牌力分是怎么算出来的》里的基准分、每手权重、散张罚分、
 *      主攻/助攻分界线，必须与 tactics.handPower 源码常量逐项相同——面板改了数字
 *      而说明没改，就是玩家当场能抓到的"AI 说的和算的不一样"。
 */
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { TIPS, tipEngine } from '../coach/tips.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
let fail = 0;
const bad = (m) => { console.log(`❌ ${m}`); fail++; };

/* ---------- ① 覆盖 ---------- */
const ex = readFileSync(join(ROOT, 'coach', 'explain.js'), 'utf8');
const stat = { rule: 0, advice: 0, doc: 0 };
for (const t of TIPS) {
  const e = tipEngine(t.id);
  if (!(e in stat)) { bad(`${t.id}：engine=${e} 非法（只允许 rule/advice/doc）`); continue; }
  stat[e]++;
  const cited = ex.includes(`'${t.id}'`);
  if (e === 'rule' && !cited) bad(`${t.id}（${t.title}）标 rule，但提示从不引用它——引擎里没有对应规则`);
  if (e !== 'rule' && cited) bad(`${t.id}（${t.title}）标 ${e}，却被提示引用——要么改成 rule，要么撤掉引用`);
}

/* ---------- ② 牌力公式数字不许漂 ---------- */
const src = readFileSync(join(ROOT, 'coach', 'tactics.js'), 'utf8');
const num = (re, name) => {
  const m = src.match(re);
  if (!m) { bad(`tactics.handPower 里找不到 ${name}（正则 ${re}）——审计器要跟着改`); return null; }
  return Number(m[1]);
};
const base = num(/let score = (\d+);/, '基准分');
const perHand = num(/score \+= \(expHands - hands\) \* ([\d.]+)/, '手数权重');
const expA = num(/const expHands = ([\d.]+) \* len/, '手数均值系数');
const expB = num(/len \+ ([\d.]+)\);/, '手数均值常数');
const refHardA = num(/const refHard = ([\d.]+) \* Math\.pow/, '硬组参考系数');
const refHardB = num(/Math\.pow\(x, ([\d.]+)\)/, '硬组参考指数');
const refCaps = num(/const refCaps = ([\d.]+) \* x/, '封顶参考系数');
const wHard = num(/score \+= \(hardEff - refHard\) \* ([\d.]+)/, '硬组权重');
const wCaps = num(/score \+= \(caps - refCaps\) \* ([\d.]+)/, '封顶权重');
const wBig = num(/score \+= \(bigScore - 0\.6 \* len\) \* ([\d.]+)/, '强牌权重');
const loosePen = num(/score -= loose \* ([\d.]+)/, '小孤张罚分');
const singlePen = num(/singles - loose\) \* ([\d.]+)/, '大牌单张罚分');
const cap8 = num(/Math\.min\((\d+) \+ bombs \* 4/, '散张≥8 封顶基数');
const cap6 = num(/score = Math\.min\(score, (\d+) \+ bombs \* 3\)/, '散张≥6 封顶基数');
const leadLine = num(/score >= (\d+) \? 'lead'/, '主攻线');
const midLine = num(/score >= (\d+) \? 'mid'/, '助攻线');

const tip = TIPS.find(t => t.id === 'power-detail');
if (!tip) bad('找不到 power-detail 条目');
else {
  const want = [
    [base, `基线 ${base} 分`, '基准分'],
    [perHand, `每少一手 +${perHand}`, '手数权重'],
    [expA != null && expB != null ? 1 : null, `E(n)=${expA}n/(n+${expB})`, '手数均值公式'],
    [refHardA != null && refHardB != null ? 1 : null, `${refHardA}(n/27)^${refHardB}`, '硬组参考均值'],
    [refCaps, `${refCaps}n/27`, '封顶参考均值'],
    [wHard, `每多一组 +${wHard}`, '硬组权重'],
    [wCaps, `每个 ±${wCaps}`, '封顶权重'],
    [wBig, `每 1 分 +${wBig}`, '强牌权重'],
    [loosePen, `每张 −${loosePen}`, '小孤张罚分'],
    [singlePen, `孤张 −${singlePen}`, '大牌单张罚分'],
    [cap8, `${cap8}+炸×4`, '散张≥8 封顶'],
    [cap6, `${cap6}+炸×3`, '散张≥6 封顶'],
    [leadLine, `${leadLine} 分以上判主攻`, '主攻线'],
  ];
  for (const [v, text, name] of want) {
    if (v == null) continue;                    // 源码侧已报错
    if (!tip.text.includes(text)) bad(`《${tip.title}》说"${text}"，源码是 ${v}（${name} 漂了）`);
  }
  const band = `${midLine}~${leadLine - 1}`;
  if (midLine != null && leadLine != null && !tip.text.includes(band))
    bad(`《${tip.title}》助攻区间应写 "${band}"（源码 mid=${midLine}、lead=${leadLine}）`);
}

/* ---------- 汇总 ---------- */
console.log(`技巧页：${TIPS.length} 条（rule ${stat.rule} / advice ${stat.advice} / doc ${stat.doc}）`);
if (stat.advice || stat.doc) {
  const names = TIPS.filter(t => tipEngine(t.id) !== 'rule').map(t => `${t.title}（${tipEngine(t.id)}）`);
  console.log(`  非规则条目：${names.join('、')}`);
}
console.log(`牌力公式：基准 ${base}、每手 ${perHand}、散张 −${loosePen}/−${singlePen}、封顶 ${cap8}/${cap6}、主攻线 ${leadLine}、助攻线 ${midLine}`);

if (fail) { console.log(`\n${fail} 项不一致`); process.exit(1); }
console.log('技巧页与引擎一致：rule 全部在生效、经验条目不冒充规则、牌力数字逐项对得上');
