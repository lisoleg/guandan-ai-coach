/**
 * gate.mjs —— 交付闸门（2026-12-08）
 *
 * 为什么要有它：这个项目的规则是"发现一处补一处"，补到后面没人能保证改动是净收益。
 * 闸门把"改动必须付账"固化成一条命令：任何打分/规则/文案改动，只有同时过下面四关
 * 才算可以交付，任何一关失败就打回。
 *
 *   ① 核心回归（test-core / tactics / open / v10 / explain / tip-refs）
 *   ② 结构不变量（随机 200 局：不烧最大炸 / 不拆真炸同花顺出小牌 / 残局不空炸 / 手数不乐观）
 *   ③ 决策证书（账目 + 残差 = 总分，覆盖度 ≥55%，类目受控）
 *   ④ 源码卫生（探针按源码文本匹配，源码被改成 CRLF 会让探针假失败）
 *   ⑤ --full 追加：全量探针 + 80 局强度
 *
 * 用法：
 *   node test/gate.mjs            # 快速闸门（约 40s）
 *   node test/gate.mjs --full     # 全量闸门（探针 + 强度，约 8~10 分钟）
 */
import { execFileSync } from 'child_process';
import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const FULL = process.argv.includes('--full');
const rows = [];

function run(label, file) {
  const t0 = Date.now();
  let out = '', ok = true, retried = false;
  const once = () => {
    try {
      out = execFileSync(process.execPath, [join(HERE, file)], { encoding: 'utf8', timeout: 600000 });
      return true;
    } catch (e) {
      out = (e.stdout || '') + (e.stderr || '');
      return false;
    }
  };
  ok = once();
  /* 计时类断言（"单次决策 < 120ms"）在机器抖动时会假失败——复跑一次仍失败才算真失败。
   * 确定性失败复跑同样失败，所以这一步不会掩盖真问题。 */
  if (!ok) { retried = true; ok = once(); }
  const bad = (out.match(/❌/g) || []).length;
  if (bad) ok = false;
  const fails = out.split('\n').filter(l => l.includes('❌')).slice(0, 4);
  rows.push({ label, ok, bad, ms: Date.now() - t0, retried, fails });
  return ok;
}

/* ④ 源码卫生：探针里有按源码文本匹配的断言，源码必须是 LF（brain.js 等原本就是 LF） */
const LF_ONLY = ['coach/brain.js', 'coach/explain.js', 'coach/tactics.js', 'coach/tips.js', 'guandan-teach.js'];
let lfOk = true, lfBad = [];
for (const f of LF_ONLY) {
  const buf = readFileSync(join(ROOT, f));
  if (buf.includes('\r\n')) { lfOk = false; lfBad.push(f); }
}
rows.push({ label: '源码换行（LF）', ok: lfOk, bad: lfBad.length, ms: 0 });

/* ① 核心回归 */
for (const f of ['test-core.mjs', 'test-tactics.mjs', 'test-open.mjs', 'test-v10.mjs',
  'test-explain.mjs', 'test-tip-refs.mjs']) run(f.replace('.mjs', ''), f);
/* ② 结构不变量 */
run('不变量（随机 200 局）', 'test-invariants.mjs');
/* ③ 决策证书 */
run('决策证书', 'test-certificate.mjs');
/* ③b 牌型枚举完备性 / 手数账独立复核（fix89 新增：独立校验器暴力反验，
 * 不靠引擎自证——枚举漏一手就是 AI 看不见的合法出法，手数虚低就是幻账） */
run('枚举完备性（独立校验器）', 'audit-enum-v89.mjs');
run('手数精确复核（子集DP）', 'audit-hands-v89.mjs');
/* ③c 行为硬约束（fix90 新增）：不校验"分打得好不好"，只校验玩家能直接看到的
 * 硬线——建议必须合法、不许压对家炸、对手 1 张不许领单张、对手 2 张不许领对子。
 * 改打分/阈值时最容易被无意踩坏的就是这几条（本轮第一版把硬规则提前就误伤了
 * "跟单A 握双王"，当场被探针抓住）。随机源固定，避免偶发假失败。 */
run('行为硬约束（审计）', 'audit-behavior-v90.mjs');
/* ③d 炸弹账本自洽（fix91 新增）：牌力/定位/提示三处曾各算一套炸弹数，
 * 玩家数得出 1 条同花顺却被告知 3 个炸弹。账本必须与 countBombs 同数、
 * 分解平、配不重复计、文案点名——这是"数字对不对"的唯一出口。 */
run('炸弹账本（审计）', 'audit-ledger-v91.mjs');
/* ③e 牌例账本（fix92）：用户每张截图先入账分层。A/B 层挂 open 一律红（容忍度 0），
 * fixed 案例的证据条目必须在探针源码里真实存在（防证据腐烂），C 层同原则满 3 例
 * 才打"可以改规则"的升级信号——这是"没有尽头"的结算口，不给它结果就只能一直化妆。 */
run('牌例账本（审计）', 'casebook.mjs');
/* ③f 技巧页 × 引擎（fix93）：技巧页声称"每条都对应引擎规则"。逐条核对发现
 * 3 条对不上（没做/纯经验/说明文）——玩家照技巧页预期 AI 行为会落空，属 A 层错。
 * 这关把"哪条真在生效"变成可校验：rule 必须被提示引用，advice/doc 不许冒充规则，
 * 且牌力公式的数字必须与 tactics.handPower 源码常量逐项相同。 */
run('技巧页一致（审计）', 'audit-tips-v93.mjs');
/* ③g 技巧落地第二轮（fix94）：这一轮教训是"先证伪再动手"——
 * 本想把送牌表 3/4/5 档补进提示，探针差分打出 +40 才发现 tactics.endgameAdjust
 * 早就有整套（+18）与 6~10 惯用型（+8），再写一遍就是重复加分。所以那个探针
 * 现在是回归锁（差分必须正好 18/8）；真正的缺口是"双贡局首攻出单张"——全项目
 * 都没有进贡状态，那条技巧被'开局最小牌探路'冒名引用（假引用）。另外把
 * "每一笔加减都记账"从注释变成断言：所有候选 restScore 必须恒为 0。 */
run('技巧落地第二轮（fix94）', 'probe-v94.mjs');
/* ③h 实战反馈第三轮（fix95）：三个A锁在三张里被 fix80 的 dumpTinyTrio2 当成
 * "还能收牌权的独立大牌"，于是先抛 44477 白扔一对7。probe-v80 S6 只测了
 * "完全没大牌"，漏掉"有大牌但锁死"的中间态；这里补盲区，并锁住 C 层博弈
 * 分歧（先小炸诱敌）不被误当 bug 硬改。 */
run('实战反馈第三轮（fix95）', 'probe-v95.mjs');
/* ③i 技巧到位第四轮（fix96）：fix95 修了"三个A锁三张仍当回收牌"；这关锁住
 * 同类的第二处——recapturePair 把同花顺里的 ♥A 和散 ♠A 当"对A能收"。
 * 另外给 TIP_REF 的 7 组重复 key 加 @@OVERRIDE 卫生锁，防覆盖顺序反转。 */
run('技巧到位第四轮（fix96）', 'probe-v96.mjs');
/* ③j 八图反馈（fix97）：图1 炸弹账本漏算 A2345/23456 同花顺（枚举器认、
 * 账本不认）→ probe-v97；图3 页面"第几轮牌"提示 → probe-round。 */
run('八图反馈账本（fix97）', 'probe-v97.mjs');
run('轮次提示（fix97）', 'probe-round.mjs');
/* ③k 对局存档 + 新旧建议对比（fix98）：用户"每一局都保存下来能重新复盘"
 * +"回放页把 AI 当时建议完整显示，并给出最新代码的建议对比，看 AI 有没有进步"。
 * 这关锁住：判定快照完整、JSON 往返不丢、**同一版代码重算必须复现当时建议**
 * （不然对比全是假差异）、无 localStorage 时降级、以及页面接线不被静默删掉。 */
run('对局存档与对比（fix98）', 'probe-archive.mjs');
/* ③l 两张新截图（fix99）：图1 残局"封顶同型"没算硬牌收官（KKK+777 让出
 * KKK77 留单7）；图2 炸弹候选被粗排挤出精算池 + 劝不要理由取了加分句 +
 * pass 路径不交代炸账（"我有两个炸弹，应该考虑拿炸弹换牌权"）。 */
run('两张新截图（fix99）', 'probe-v99.mjs');
run('六张截图/回放反馈（fix100）', 'probe-v100.mjs');
run('压对家：不拿炸/同花顺压对家普通牌（fix101）', 'probe-v101.mjs');
run('技巧落地审计：枪不打四/逢五必管/读牌避实击虚/技巧页覆盖（fix102）', 'probe-v102.mjs');
run('实战AI逢五必管：对手剩5张领牌必须跟（fix103）', 'probe-v103.mjs');
run('实战AI同类门槛审计：同花顺进池+硬牌红线不拆炸（fix104）', 'probe-v104.mjs');
run('六图反馈：拆结构账/同点三头/残局领对/理牌两顺（fix105）', 'probe-v105.mjs');
run('十一图反馈：级牌收牌权/对家归因/喂牌窗口/重组三带二（fix106）', 'probe-v106.mjs');
run('功能诉求：不要也逐手点评/IndexedDB主库/回放重算（fix107）', 'probe-v107.mjs');
run('代码审计：拆真炸硬门槛/最佳组牌/N步前瞻（fix108）', 'probe-v108.mjs');
run('第二轮审计：比较序/读牌/AI声明/炸完不送小单（fix109）', 'probe-v109.mjs');
run('移动端外壳：Capacitor 双端工程/封面 AdMob 广告/图标/上架材料（fix110）', 'test-mobile.mjs');
run('六图反馈：牌力均值归一/逐轮波动收敛/图3~6决策（fix111）', 'probe-v111.mjs');
run('四图反馈：牌账不重配/不压对家大王/级牌逼王/拆同花顺组钢板（fix112）', 'probe-v112.mjs');
run('九图反馈：不拆活炸/全炸先开/对家小牌跟走/按底部组牌/刷新回放（fix113）', 'probe-v113.mjs');
run('拆顺子多出单牌：回收大对须出牌前后独立成对（fix114）', 'probe-v114.mjs');
run('横屏适配/必赢级牌压阵/零网络直连构建（fix115/116）', 'probe-v116.mjs');
run('三图反馈：不拆钢板/假抽样残局收敛/不挡对家窗口（fix117）', 'probe-v117.mjs');
run('Mate7 老 WebView 兼容与超矮屏适配（fix117）', 'probe-v118.mjs');
run('存档回填/📖可点跳转/拟人节奏/技巧全覆盖（fix119）', 'probe-v119.mjs');
run('Mate7 卓易通大屏牌面可读/顶栏防裁切（fix120）', 'probe-v120.mjs');
run('Mate7 矮横屏牌桌保底/整页可滚/记牌器限高（fix121）', 'probe-v121.mjs');
run('卓易通黑框/全屏：关闭 SystemBars 内边距并隐藏系统栏（fix122）', 'probe-v122.mjs');
run('轮次从第 1 轮起算（统一 trickNo 口径、去掉 +1 偏移）（fix123/124）', 'probe-v123.mjs');
run('轮次回到第 1 轮起算 + 移除理牌建议条（fix124）', 'probe-v124.mjs');
run('矮横屏本局结束对话框显示不全/不可滚：限高内滚+视口居中（fix125）', 'probe-v125.mjs');
run('最佳组牌优先：顺子拿走一张Q/A时对Q/对A不算拆三张（fix126）', 'probe-v126.mjs');
run('首次打开历史回放空白/长提示压扁四家牌面/明显滚动条（fix127）', 'probe-v127.mjs');
run('敢于拆牌：零拆损判据泛化到跟单拆对/拆三张/连对钢板（fix128）', 'probe-v128.mjs');
run('全码深扫：体感分双计/搭档话术传参/读牌文案纠偏/死分支守卫（fix129）', 'probe-v129.mjs');
run('多炸敢开/级牌节约/慢慢来/炸弹账本按最佳组牌（fix130）', 'probe-v130.mjs');
run('拆钢板压对家/整组保全/文案自洽（fix131）', 'probe-v131.mjs');
run('零张文案说「没有了」不说「只剩0张」（fix132）', 'probe-v132.mjs');
run('逢人配不单出/下家剩1张禁领小单/对家剩2送头游/中途恢复（fix133）', 'probe-v133.mjs');

run('拆准炸抽单张硬拦/双王不单领/文案守卫（fix134）', 'probe-v134.mjs');

run('对家剩2张不白拆整组跟单/让位文案（fix135）', 'probe-v135.mjs');

run('跟单不烧级牌/最小散单进池/三带二带小对/实战AI不领级牌不送单（fix136）', 'probe-v136.mjs');

run('封顶单张扩A：拆对A拿牌权/文案不打架（fix137）', 'probe-v137.mjs');

run('级牌比较口径/顺牌pass推断/残局两手链（fix138）', 'probe-v138.mjs');

run('mem.left越界/炸弹封顶/oppMin排除已走完/文案错字/花色映射（fix139）', 'probe-v139.mjs');

run('牌权赛跑推演——缺口/控制牌/外面几张能压/推演文案（fix140）', 'probe-v140.mjs');

run('实战AI接推演层/复盘大牌早用级牌口径（fix141）', 'probe-v141.mjs');

run('死准炸孤张不再倒挂最小散单/looseAsk解释/forecast after态（fix142）', 'probe-v142.mjs');
run('残局两手链口径/同花顺beater基准/炸弹在外问号（fix143）', 'probe-v143.mjs');
run('R1喂头游领单/便宜必治/防截胡三靶（fix147）', 'probe-v147.mjs');
run('教练引擎与实战AI三教义同口径（fix148）', 'probe-v148.mjs');
run('头游级炸弹/同花顺炸完只剩一手必炸（fix149）', 'probe-v149.mjs');
run('收官零拆接住即一手走完（fix150）', 'probe-v150.mjs');
run('双逢人配不许凑普通对子/对手握硬牌禁过时配炸进池（fix151）', 'probe-v151.mjs');
run('统一特征账本不变量与数字账（fix152）', 'probe-value.mjs');
run('多步前瞻接入护栏与默认零回归（fix152）', 'probe-v152.mjs');
run('结果真值采样搜索 PIMC 不变量与默认关闭（fix153）', 'probe-v153.mjs');

/* ⑤ 全量 */
if (FULL) {
  const probes = readdirSync(HERE).filter(f => f.startsWith('probe-') && f.endsWith('.mjs')
    && f !== 'probe-feng.mjs' && f !== 'probe-notes.mjs');   // 这两个是长跑诊断脚本，不是探针
  let failed = 0;
  for (const f of probes) if (!run(f, f)) failed++;
  rows.push({ label: `全量探针（${probes.length} 个）`, ok: failed === 0, bad: failed, ms: 0 });
  run('强度 80 局', 'test-ai-strength.mjs');
}

const fail = rows.filter(r => !r.ok);
const pad = (s, n) => s + ' '.repeat(Math.max(0, n - [...s].length));
console.log('\n闸门结果');
for (const r of rows) {
  console.log(` ${r.ok ? '✅' : '❌'} ${pad(r.label, 30)} ${r.bad ? `${r.bad} 项失败` : '通过'}${r.retried ? '（复跑后）' : ''}${r.ms ? `  ${r.ms}ms` : ''}`);
  if (!r.ok && r.fails) for (const l of r.fails) console.log(`      ${l.trim()}`);
}
if (fail.length) {
  console.log(`\n闸门：不通过（${fail.length} 关失败）——先修完再谈交付`);
  if (lfBad.length) console.log(`  换行被改成 CRLF 的文件：${lfBad.join(', ')}（用 LF 写回）`);
  process.exit(1);
}
console.log(`\n闸门：PASS（${rows.length} 关全绿${FULL ? '，含全量探针与强度' : '，快速模式'}）`);
