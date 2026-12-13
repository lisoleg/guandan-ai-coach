/**
 * casebook.mjs —— 牌例账本审计（fix92，2026-12-14）
 *
 * 为什么要有它：用户每轮发来的截图里，A 层（数字/规则错）值得当场修，C 层（风格偏好）
 * 当场修就是在给一套本来合理的打分反复化妆——改到最后谁也说不出"再改还有没有收益"。
 * 这份账本把"没有尽头"变成可结算的问题：
 *
 *   ① A/B 层不许挂账：status 为 open 的 A/B 案例一律判失败（容忍度为 0，修完才准交付）
 *   ② fixed 案例必须留证据：证据文件要真实存在，且条目名要能在该探针里按源码文本找到
 *      （证据腐烂比没有证据更危险——探针改名/删项后账本还在说"已修"）
 *   ③ C 层同原则满 3 例 → 打印"升级信号"：这时候改规则才不是拍脑袋
 *
 * 判定：只有 ①② 与 schema 错误会影响退出码；③ 是提示，不阻断交付
 * （否则闸门会因为"待办积累"变红，而闸门红的含义必须是"不可交付"）。
 */
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
/* CASEBOOK 覆盖只给 probe-v92 做负向自证用（喂坏账本，看审计器会不会真的红） */
const BOOK = process.env.CASEBOOK ? process.env.CASEBOOK : join(HERE, 'cases', 'casebook.json');

const LAYERS = new Set(['A', 'B', 'C']);
const STATUS = new Set(['fixed', 'open', 'deferred']);
let fail = 0;
const bad = (m) => { console.log(`❌ ${m}`); fail++; };
const note = (m) => console.log(`   ${m}`);

if (!existsSync(BOOK)) {
  bad(`找不到案例库 ${BOOK}`);
  process.exit(1);
}
let book;
try {
  book = JSON.parse(readFileSync(BOOK, 'utf8'));
} catch (e) {
  bad(`casebook.json 不是合法 JSON：${e.message}`);
  process.exit(1);
}

/* ---------- schema ---------- */
const principles = new Map();
if (!Array.isArray(book.principles) || !book.principles.length) bad('principles 为空');
else for (const p of book.principles) {
  if (!p.id || !p.layer || !p.title) bad(`principle 字段不全：${JSON.stringify(p).slice(0, 60)}`);
  if (!LAYERS.has(p.layer)) bad(`principle ${p.id} 的 layer 非法：${p.layer}`);
  if (principles.has(p.id)) bad(`principle ${p.id} 重复定义`);
  principles.set(p.id, p);
}

const cases = Array.isArray(book.cases) ? book.cases : [];
if (!cases.length) bad('cases 为空');
const ids = new Set();
for (const c of cases) {
  const tag = c.id || '(无 id)';
  for (const k of ['id', 'date', 'layer', 'principle', 'say', 'expect', 'status']) {
    if (!c[k]) bad(`案例 ${tag} 缺字段 ${k}`);
  }
  if (ids.has(c.id)) bad(`案例 id 重复：${tag}`);
  ids.add(c.id);
  if (!LAYERS.has(c.layer)) bad(`案例 ${tag} 的 layer 非法：${c.layer}`);
  if (!STATUS.has(c.status)) bad(`案例 ${tag} 的 status 非法：${c.status}`);
  const p = principles.get(c.principle);
  if (!p) bad(`案例 ${tag} 引用了不存在的原则 ${c.principle}`);
  else if (p.layer !== c.layer && c.status !== 'fixed') {
    /* 允许"当初按 C 层入账、修完证明是 B 层"的反悔，但未修的不许错层挂着 */
    bad(`案例 ${tag} 层级 ${c.layer} 与原则 ${c.principle}（${p.layer} 层）不一致`);
  }

  /* ② 证据不许腐烂 */
  if (c.status === 'fixed') {
    if (!c.fix) bad(`案例 ${tag} 标 fixed 但没写 fix（修了什么）`);
    if (!Array.isArray(c.evidence) || !c.evidence.length) bad(`案例 ${tag} 标 fixed 但没有证据`);
  }
  for (const ev of c.evidence || []) {
    if (!ev.file) { bad(`案例 ${tag} 的证据缺 file`); continue; }
    const abs = join(ROOT, ev.file);
    if (!existsSync(abs)) { bad(`案例 ${tag} 的证据文件不存在：${ev.file}`); continue; }
    if (!ev.item) continue;
    const src = readFileSync(abs, 'utf8');
    const esc = ev.item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    /* 条目名必须出现在断言调用里，不能只出现在注释或字符串其它位置 */
    if (!new RegExp(`check\\(\\s*'${esc}`).test(src)) {
      bad(`案例 ${tag} 的证据条目在 ${ev.file} 里找不到：${ev.item}`);
    }
  }

  /* ① A/B 层不许挂账 */
  if (c.status === 'open' && (c.layer === 'A' || c.layer === 'B')) {
    bad(`案例 ${tag} 是 ${c.layer} 层却还挂着 open——A/B 层容忍度为 0，修完再交付`);
  }
}

/* ---------- ③ C 层升级信号 ---------- */
const cCount = new Map();
for (const c of cases) {
  if (c.layer !== 'C') continue;
  const k = c.principle;
  cCount.set(k, (cCount.get(k) || 0) + 1);
}
const promote = [];
for (const [k, n] of cCount) {
  if (n >= 3) promote.push(`原则 ${k}（${principles.get(k)?.title || ''}）已满 ${n} 例`);
}

/* ---------- 汇总 ---------- */
const byLayer = { A: 0, B: 0, C: 0 };
const byStatus = { fixed: 0, open: 0, deferred: 0 };
for (const c of cases) { if (byLayer[c.layer] !== undefined) byLayer[c.layer]++; byStatus[c.status]++; }
const openAB = cases.filter(c => c.status === 'open' && (c.layer === 'A' || c.layer === 'B')).length;

console.log(`牌例账本：${cases.length} 例（A ${byLayer.A} / B ${byLayer.B} / C ${byLayer.C}）`
  + `，已修 ${byStatus.fixed}、未决 ${byStatus.open}、已知取舍 ${byStatus.deferred}；原则 ${principles.size} 条`);
if (promote.length) {
  for (const m of promote) note(`升级信号：${m} → 可以改规则了（别只改分数，要能说清代价）`);
} else {
  const near = [...cCount.entries()].filter(([, n]) => n === 2).map(([k]) => k);
  note(near.length
    ? `升级信号：暂无；接近的是 ${near.join('、')}（各 2 例，再 1 例就够）`
    : '升级信号：暂无；C 层任何原则都没到 3 例，此时改打分属于化妆');
}
if (openAB) note(`未修的 A/B 案例 ${openAB} 例——这是闸门红的原因，不是"待优化项"`);

if (fail) {
  console.log(`\n${fail} 项不符合账本约定`);
  process.exit(1);
}
console.log('账本自洽：A/B 无挂账、证据可回查、C 层未到升级门槛');
