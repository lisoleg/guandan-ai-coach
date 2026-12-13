/**
 * probe-v92.mjs —— 牌例账本机制自证（2026-12-14）
 *
 * 一个"审计器"如果只会输出漂亮话就没有意义。这里喂四种账本给它：
 *   真账本 → 通过；A 层挂 open → 必须红；证据条目撒谎 → 必须红；
 *   C 层同原则满 3 例 → 必须打升级信号、但不得判失败（否则闸门红的含义被稀释）。
 */
import { execFileSync } from 'child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const BOOK = join(HERE, 'cases', 'casebook.json');
const base = JSON.parse(readFileSync(BOOK, 'utf8'));
const tmp = mkdtempSync(join(tmpdir(), 'casebook-'));

let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); console.log(`✅ ${name}`); pass++; }
  catch (e) { console.log(`❌ ${name}\n     ${e.message}`); fail++; }
}
const eq = (a, b, m) => { if (a !== b) throw new Error(`${m}：实际 ${a}，期望 ${b}`); };
const has = (s, sub, m) => { if (!String(s).includes(sub)) throw new Error(`${m}：输出里没有「${sub}」`); };

/* 跑审计器，返回 {code, out} */
function runBook(obj, n) {
  const p = join(tmp, `book${n}.json`);
  writeFileSync(p, JSON.stringify(obj, null, 2));
  try {
    const out = execFileSync(process.execPath, [join(HERE, 'casebook.mjs')], {
      encoding: 'utf8', env: { ...process.env, CASEBOOK: p },
    });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status ?? 1, out: (e.stdout || '') + (e.stderr || '') };
  }
}
const clone = () => JSON.parse(JSON.stringify(base));

check('S1 真账本：通过，并报出分层汇总（例数跟着账本走，不写死）', () => {
  const r = runBook(base, 1);
  eq(r.code, 0, '真账本不该失败');
  const m = r.out.match(/牌例账本：(\d+) 例（A (\d+) \/ B (\d+) \/ C (\d+)）/);
  if (!m) throw new Error(`汇总行格式变了：${r.out.split('\n')[0]}`);
  eq(Number(m[1]), base.cases.length, '汇总例数与账本不符');
  eq(Number(m[2]) + Number(m[3]) + Number(m[4]), base.cases.length, 'A+B+C 分层加起来不等于总例数');
  has(r.out, '账本自洽', '结论行');
});

check('S2 A 层挂 open → 必须红，且点明"容忍度为 0"', () => {
  const b = clone();
  const c = b.cases.find(x => x.layer === 'A');
  c.status = 'open'; delete c.fix; c.evidence = [];
  const r = runBook(b, 2);
  eq(r.code, 1, 'A 层挂账必须判失败');
  has(r.out, '容忍度为 0', '失败理由');
});

check('S3 fixed 的证据条目撒谎 → 必须红（证据腐烂要被抓住）', () => {
  const b = clone();
  b.cases[0].evidence = [{ file: 'test/probe-v91.mjs', item: 'B1-zzz' }];
  const r = runBook(b, 3);
  eq(r.code, 1, '不存在的证据条目必须判失败');
  has(r.out, '找不到', '失败理由');
});

check('S4 C 层同原则满 3 例 → 打升级信号，但不判失败', () => {
  const b = clone();
  const c0 = b.cases.find(x => x.layer === 'C');
  for (const n of [2, 3]) {
    const c = JSON.parse(JSON.stringify(c0));
    c.id = `C-0092-0${n}`;
    c.say = `同原则第 ${n} 例`;
    b.cases.push(c);
  }
  const r = runBook(b, 4);
  eq(r.code, 0, 'C 层满 3 例是"该改规则了"，不是"不可交付"');
  has(r.out, '已满 3 例', '升级信号');
});

check('S5 evidence 文件不存在 → 必须红', () => {
  const b = clone();
  b.cases[1].evidence = [{ file: 'test/probe-v001.mjs', item: 'X1' }];
  const r = runBook(b, 5);
  eq(r.code, 1, '证据文件不存在必须判失败');
  has(r.out, '不存在', '失败理由');
});

console.log(`\nprobe-v92：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
