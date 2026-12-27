/* probe-v122（2026-12-28，fix122 · 卓易通"四周黑框/不能全屏"防复发）
 *
 * 根因：Capacitor 8 核心插件 SystemBars 默认 insetsHandling='css'。在 WebView < 140 的设备上
 * （卓易通容器内新旧 WebView 不一）它会按 systemBars|displayCutout 的 inset 给 decorView 加
 * padding；而卓易通的系统栏由鸿蒙自己画、Android 侧只上报 inset（实测 top 118 / left 112 /
 * bottom 51 px），于是 WebView 被内缩成 2322×911，露出 AppCompat 深色主题底色 #303030 的四周黑框。
 * 修复：configuration 里 SystemBars.insetsHandling='disable'（不再内缩 WebView）+ hidden=true
 * （隐藏状态栏/导航栏，全屏沉浸），并让直连构建把根 capacitor.config.json 同步进 APK。
 *
 * 用法：node test/probe-v122.mjs
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cfgText = readFileSync(join(ROOT, 'capacitor.config.json'), 'utf8');
const cfg = JSON.parse(cfgText);
const androidCfgText = readFileSync(join(ROOT, 'android/app/src/main/assets/capacitor.config.json'), 'utf8');
const builder = readFileSync(join(ROOT, 'build_apk_direct.py'), 'utf8');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const css = html.slice(html.indexOf('<style>') + 7, html.indexOf('</style>'));
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const assert = (c, m) => { if (!c) throw new Error(m || 'assert'); };

check('ITEM-W1 SystemBars 关闭内边距且隐藏系统栏（全屏沉浸）', () => {
  const sb = cfg.plugins && cfg.plugins.SystemBars;
  assert(sb, 'capacitor.config.json 缺 plugins.SystemBars 配置');
  assert(sb.insetsHandling === 'disable',
    `insetsHandling 应为 disable（否则旧 WebView 会被系统栏/挖孔 inset 内缩出黑框），实际 ${sb.insetsHandling}`);
  assert(sb.hidden === true, 'hidden 应为 true（隐藏状态栏/导航栏，否则顶部仍有状态栏条）');
  assert(/cap\.plugins|SystemBars/.test(cfgText), '配置未落入文件');
});

check('ITEM-W2 Android 工程 assets 配置与根配置一致（Gradle 构建不回退）', () => {
  const a = JSON.stringify(cfg.plugins.SystemBars);
  const b = JSON.stringify(JSON.parse(androidCfgText).plugins?.SystemBars || {});
  assert(a === b, `Android assets 的 SystemBars 配置漂移：${b}`);
  assert(JSON.parse(androidCfgText).appId === cfg.appId, 'appId 不一致');
});

check('ITEM-W3 直连构建脚本把 capacitor.config.json 同步进 APK', () => {
  assert(/CAP_CONFIG\s*=\s*ROOT\s*\/\s*"capacitor\.config\.json"/.test(builder), '未定义 CAP_CONFIG');
  assert(/assets\/capacitor\.config\.json/.test(builder), '未替换 APK 内 assets/capacitor.config.json');
  // 必须先从旧 APK 中剔除旧配置，再写入新配置，避免重复 entry
  const skip = builder.indexOf('n == "assets/capacitor.config.json"');
  const put = builder.indexOf('zout.writestr(zi, CAP_CONFIG.read_bytes())');
  assert(skip > 0 && put > skip, '应先跳过旧配置再写入新配置');
});

check('ITEM-W4 全屏后短横屏开局页不溢出（520 档同步收紧 #setup）', () => {
  const block = css.match(/@media\s*\(max-height:520px\)\s*\{([\s\S]*?)\n\}/);
  assert(block, '缺 520 矮横屏档');
  const m = block[1].match(/#setup\{([^}]*)\}/);
  assert(m && /gap:10px/.test(m[1]) && /padding:18px 30px/.test(m[1]),
    '520 档未收紧 #setup（全屏 CSS 视口约 1047×464 时底部说明会溢出）');
});

check('ITEM-W5 不把安全区靠固定内边距在原生侧补偿（修复不引入新裁切）', () => {
  // 页面侧用环境变量兜底即可；不再要求 body 固定 padding，避免和 disable 后的真全屏冲突
  assert(/viewport-fit=cover/.test(html), 'viewport meta 缺 viewport-fit=cover');
  assert(!/insetsHandling["']?\s*[:=]\s*["'](css|native)/.test(cfgText), '禁止回退到 css/native 内边距模式');
});

console.log(`\nprobe-v122：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
