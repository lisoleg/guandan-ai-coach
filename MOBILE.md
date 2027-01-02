# 移动端构建与上架手册（Android / iOS）

本仓库同时是网页版与 App 源码：用 **Capacitor 8** 把 `index.html` + ES Module 游戏引擎装进原生的 Android / iOS 外壳，用 **Google AdMob** 在封面接入计费广告。

```
index.html + guandan-*.js + coach/*.js + js/*.js
        │  scripts/build-mobile-www.mjs
        ▼
   mobile/www/  ──cap sync──▶  android/  (Gradle 工程)
                            └▶  ios/      (Xcode 工程)
```

## 一、目录说明

| 路径 | 说明 |
| --- | --- |
| `capacitor.config.json` | App ID `com.guandan.aicoach`、`webDir: mobile/www` |
| `js/ads.js` | 封面 Banner / 开屏 App Open / 局间插屏，统一广告位配置与频控 |
| `js/native-shell.js` | 安卓返回键（先关弹层 → 回封面 → 双击退出） |
| `scripts/build-mobile-www.mjs` | 只拷贝运行时文件到 `mobile/www`（不含测试/文档） |
| `scripts/make-mobile-assets.mjs` | 纯 Node 生成 1024 图标与 2732 启动图（无第三方依赖） |
| `scripts/apply-mobile-assets.mjs` | 写入 Android mipmap / drawable 与 iOS xcassets |
| `android/`、`ios/` | 已生成好的原生工程，可直接用 Android Studio / Xcode 打开 |
| `store/` | 隐私政策、商店文案、数据安全与 App 隐私口径、上架清单 |

## 二、常用命令

```bash
npm install                     # 首次：安装 Capacitor 与 AdMob 插件
npm run serve                   # 本地预览网页版：http://localhost:8848
npm run mobile:build-www        # 生成 mobile/www
npm run mobile:sync             # 构建 www + cap sync（改了网页代码后必跑）
npm run mobile:android          # 构建 + 同步 + 打开 Android Studio
npm run mobile:ios              # 构建 + 同步 + 打开 Xcode（需 macOS）
npm run test:mobile             # 移动端外壳/广告/资源/文档探针
node scripts/serve.mjs mobile/www 8849   # 预览将要打进 App 的 www
```

网页预览封面广告占位：`http://localhost:8848/?adtest=1`（仅网页端显示虚线占位条，原生端走 AdMob Banner）。

## 三、广告位与收入

| 广告位 | 触发 | 频控 | 开关 |
| --- | --- | --- | --- |
| 封面 Banner（`banner`） | 封面页（开局设置）底部；开局隐藏、回封面重现 | 常驻封面 | `placements.coverBanner` |
| 开屏（`appOpen`） | 冷启动封面出现后 | 4 小时一次 | `placements.appOpen` |
| 局间插屏（`interstitial`） | 结算页点「下一局」 | 3 分钟一次 | `placements.interstitial` |

- 位置、尺寸：Banner 锚定底部、自适应宽度（`BOTTOM_CENTER` / `ADAPTIVE_BANNER`）。
- 默认 `testMode: true`：全部走 Google 官方测试广告位，**不会产生收入、也不会被判无效流量**。
- 上架前按 `store/release-checklist.md` 换成自己的 AdMob App ID + 3 个广告位 ID 并设 `testMode: false`。
- 广告失败全部吞掉：无网络/无填充时对局照常进行；网页端自动 no-op。
- 收益结算：AdMob 余额满 $100 打款，需填写收款/税务(W-8BEN)信息。

## 四、Android 打包与发布（Google Play）

环境要求：Android Studio（自带 JDK 17/21 + Android SDK 36）。

```bash
npm run mobile:sync
cd android
./gradlew assembleDebug        # 调试包 app/build/outputs/apk/debug/app-debug.apk
./gradlew bundleRelease        # 上架用 AAB（先配置签名，见下）
```

发布签名（推荐用 Android Studio 的 Build → Generate Signed Bundle，或手写配置）：

```bash
keytool -genkey -v -keystore guandan-release.jks -alias guandan -keyalg RSA -keysize 2048 -validity 10000
```

在 `android/` 下新建 `keystore.properties`（已被 `.gitignore` 忽略）：

```properties
storeFile=../guandan-release.jks
storePassword=你的密码
keyAlias=guandan
keyPassword=你的密码
```

`android/app/build.gradle` 已写好条件读取：存在该文件时 release 自动签名；不存在也不影响 debug 构建。

已配置内容：
- `versionCode 120` / `versionName "1.2.0"`（上架前按需递增）
- 竖屏锁定 `android:screenOrientation="portrait"`
- 权限：`INTERNET`、`ACCESS_NETWORK_STATE`、`com.google.android.gms.permission.AD_ID`
- Manifest 中 AdMob App ID（当前为 Google 测试 ID）
- 图标：mipmap-mdpi~xxxhdpi（圆形/方形/自适应前景），启动页：深蓝底 + 居中徽标
- 返回键：由 `App` 插件在 `js/native-shell.js` 中接管

## 五、iOS 打包与发布（App Store）

需要 **macOS + Xcode 16+**（Windows 上只能生成工程、不能编译）。

```bash
npm run mobile:sync
npx cap open ios        # 或 open ios/App/App.xcworkspace
```

- Signing & Capabilities：选择 Team，Bundle ID `com.guandan.aicoach`（需与 App Store Connect 一致）。
- 版本：`MARKETING_VERSION 1.2.0` / `CURRENT_PROJECT_VERSION 1`。
- 已配置 Info.plist：
  - `GADApplicationIdentifier`（当前 Google 测试 App ID）
  - `NSUserTrackingUsageDescription`（ATT 弹窗文案）
  - `SKAdNetworkItems`（AdMob 归因）
  - `ITSAppUsesNonExemptEncryption = NO`
  - iPhone 仅竖屏
- 图标 1024（无透明通道，脚本生成的是不透明底色）与 2732 启动图已替换为自有素材。
- 真机验证 ATT 弹窗、开屏、Banner 与返回逻辑后，Product → Archive → Distribute App。

> 首次在 Xcode 打开会解析 Swift Package（Capacitor + AdMob + App），需要联网拉取依赖；若用 CocoaPods 工作流，先 `cd ios/App && pod install`。

## 六、隐私与合规文件

| 文件 | 用途 |
| --- | --- |
| `store/privacy-policy.html` | 隐私政策公网页（GitHub Pages 托管：`https://lisoleg.github.io/guandan-ai-coach/store/privacy-policy.html`） |
| `store/listing-zh.md` | 商店文案、关键词、截图配文、审核备注 |
| `store/data-safety.md` | Google Play 数据安全填写口径 |
| `store/app-store-privacy.md` | App Store Connect App 隐私口径 |
| `store/release-checklist.md` | 上架前逐项检查（替换生产广告位、签名、后台配置） |

## 七、APK / IPA 编译现状（fix112 更新）

- **Android APK 已实测产出**：`D:\guandan_v03\掼蛋AI陪练_v1.4_fix112_Android.apk`（15 MB，`com.guandan.aicoach`，versionCode 124 / 1.4.0，minSdk 24 / targetSdk 36 / compileSdk 37，debug 签名，可直接安装）。
- 本机实测环境：`D:\Program Files\Android\Android Studio`（Studio 自带 JBR 25 不兼容 Gradle 8.14.3，改用 JDK 24 `D:\AMDDesignTools\2026.1\tps\win64\jre24.0.2_12`）、Android SDK `C:\Users\1\AppData\Local\Android\Sdk`（只有 `android-37.0` 与 build-tools `36.0.0`，故 `variables.gradle` 的 compileSdk 设为 37、targetSdk 保持 36）、`android/gradle.properties` 已加 `android.overridePathCheck=true` 以允许中文项目路径。
- C 盘剩余空间不足时，把 Gradle 缓存与临时目录都放到 D 盘：
  ```bash
  export GRADLE_USER_HOME="D:/guandan_v03/.gradle-home"
  export TMP="D:/guandan_v03/.tmp-build"; export TEMP="$TMP"
  cd android && ./gradlew assembleDebug --no-daemon --console=plain
  ```
  Gradle 8.14.3 发行包可从 `https://mirrors.cloud.tencent.com/gradle/gradle-8.14.3-all.zip` 加速下载；Maven 依赖走 `init.gradle` 里的阿里云镜像。
- **上架发布包**仍需生成正式签名 keystore 并跑 `assembleRelease`（`store/release-checklist.md` 有逐项清单）；当前 APK 是 debug 签名，适合安装试玩，不可直接上架 Google Play。
- **iOS IPA** 只能在 macOS/Xcode 上编译，这是 Apple 的工具链限制；原生工程、签名钩子、图标/启动图、广告位与配置均已就绪。

## 八、零网络 SDK 直连构建（fix115/116，缺省横屏）

只改前端资源与 Manifest 时，无需联网、无需 Gradle、无需 JDK 24，直接跑：

```bash
cd D:/guandan_v03/掼蛋AI陪练_v0.4
npm run mobile:build-www
python build_apk_direct.py
```

`build_apk_direct.py` 使用 Android Studio 自带 JBR（`D:/Program Files/Android/Android Studio/jbr`）+ SDK build-tools 36.0.0：
1. 解析基线 APK 的二进制 `AndroidManifest.xml`，定点改写 `versionCode`/`versionName`/`screenOrientation`；
2. 保留基线 APK 的 `resources.arsc`、`classes*.dex`、AAR 合并清单、JNI 与资源，替换 `assets/public`；
3. 剔除旧 v1 签名块，`zipalign -p -f 4` 对齐后用 `apksigner` v1+v2 重签并自校验（badging/版本/方向/签名）。

产物：`D:/guandan_v03/掼蛋AI陪练_v1.5.7_Android.apk`（1.5.7 / versionCode 132，`sensorLandscape`）。
**边界**：仅适用于前端/Manifest 增量发版；若改动 `MainActivity.java` 或原生依赖，仍需走 Gradle `assembleDebug` 刷新基线 APK。

## 九、老机型 WebView 适配（fix117，华为 Mate7）

Mate7 横屏 CSS 视口约 640×360，系统 WebView 通常停在 Chromium 51~80，不支持 `inset`（87+）、`flex gap`（84+）、`env()`（69+），且老内核 CSSOM 会直接丢弃 `gap` 声明：

- `index.html` 全屏覆盖层一律用 `top/right/bottom/left` 四方向定位，禁止裸 `inset`；
- 所有 `var(--*)` / `env()` 声明先写字面量兜底再写现代值；样式表末尾设 `@media (max-height:400px)` 超矮档（牌 38×52、手牌区 58px、头像 32px、按钮 12px/78px）；
- `js/legacy-compat.js` 用显式 `LEGACY_GAP_MAP` 生成 `> * + *{margin-*:…!important}` 垫片补偿 flex gap，并按可视高锁 `body`；现代内核自动跳过，零注入；
- `node test/probe-v118.mjs` 逐条交叉校验 CSS 与垫片间距表，防止后续改版漂移。


## 十、fix119：刷新历史不丢 + 可点技巧引用 + 拟人接管（1.5.4 / 129）

- **存档**：IndexedDB 为主库、localStorage 仅作尽力镜像（6/3/1 局逐级降级），配额满也不影响落盘；启动 `hydrateArchive()` 合并磁盘与镜像回填，刷新后历史对局仍在。
- **技巧引用**：提示/复盘里的 `（📖《技巧名》）` 可点击跳转到技巧页 `#tip-<id>` 并高亮，文本统一 HTML 转义。
- **接管节奏**：`humanPace` 按牌型区间加抖动（过牌 0.52~0.92s、单张 0.65~1.15s、整组 0.9~1.5s、炸 1.3~2.1s、天王 1.8~2.6s），不再固定 1 秒。
- **技巧覆盖**：34 条 rule 技巧全部在实战提示/双贡局首攻中出现并真实生效；`node test/probe-v119.mjs` 守门，全量闸门 145 关通过。


## 十一、fix120：Mate7 卓易通大屏牌面可读 + 顶栏防裁切（1.5.5 / 130）

- **手牌自适应**：`js/hand-layout.js` 按视口与张数算重叠，取消 900px 宽度上限与 64px 牌宽写死；大屏档 84×116 牌、22/15 角标、每张露出 56px，点数花色全清晰；640×360 超矮档 38×52 牌、露出 22px ≥ 角标宽度。窗口尺寸变化自动重排。
- **顶栏**：支持自动换行，全部按钮 `white-space:nowrap`+不收缩，矮屏紧凑字号，不再出现"作弊"竖排或"接管/音效"被裁。
- **守门**：`node test/probe-v120.mjs` 5/0，全量闸门通过。

## 十二、fix121：Mate7 矮横屏牌桌保底 + 整页可滚（1.5.6 / 131）

- **矮横屏档**（≤520 CSS px 高，Mate7 卓易通 1174×478）：压缩顶栏/头像/出牌区/小牌面，理牌建议单行横滑，提示区限高 55px 内滚且换提示回顶，`#table` 保底 132px；实测牌桌 210px、四个座位全部可见；记牌器收窄限高内滚。
- **可滚兜底**：基础 `overflow:hidden` 与老内核 `body.height=h` 都改为 `height:auto` + `min-height` 保底，内容放不下时整页可纵滚；640×360 超矮档牌桌收口 112px 恰好一屏。
- **守门**：`node test/probe-v121.mjs` 6/0（已挂闸门），`probe-v118` ITEM-M7 同步新契约。

## 十三、fix122：卓易通黑框/全屏（1.5.7 / 132）

- **根因**：Capacitor 8 `SystemBars` 默认 `insetsHandling:'css'` 在 WebView<140 时按系统栏/挖孔 inset 给 decorView 加 padding，卓易通只上报 inset 不画系统栏，于是露出 #303030 主题底色形成四周黑框。
- **修复**：`capacitor.config.json` 设 `plugins.SystemBars = { insetsHandling:'disable', hidden:true, style:'DARK' }`（不再内缩 + 隐藏系统栏）；直连构建把根配置同步进 APK 的 `assets/capacitor.config.json`；520 档收紧开局页以适配全屏 464 高视口。
- **守门**：`node test/probe-v122.mjs` 5/0，全量闸门 151 关全绿。

## 十四、fix123：轮次从第 0 轮起算（1.5.8 / 133）

- **现象**：顶部「第 N 轮」整局多算一轮——开局显示第 1 轮，首墩领出后变第 2 轮。原因是 `play` 用 `trickNo || 1`、`mem` 用 `trickNo + 1` 两套口径，而出牌后 `_teachHook` 必发 `mem` 紧跟 `play`，把显示恒定顶成 `trickNo + 1`；新局 `deal` 也不重置，残留上局轮次。
- **修复**：引擎 `trickNo` 改为 0 起轮索引（新局 `-1` → 首墩领出 `0` → 每墩领出 `+1`，跟牌/过牌不增）；`index.html` 新增 `syncRound()` 统一显示 `max(0, trickNo)`，`deal`/`play`/`mem` 三处调用，删除全部 `+1` 偏移；徽章初始值 `0`。
- **守门**：`node test/probe-v123.mjs` 14/0，`test/probe-round.mjs` 同步 0 起口径（新局 `-1`、首手 `0`、终局 `= 领出墩数 - 1`）。

## 十五、fix124：轮次改回第 1 轮起算 + 移除理牌建议条（1.5.9 / 134）

- **轮次**：按用户"还是应该从第一轮开始"，引擎 `trickNo` 改回领出次数（新局 0 → 首墩领出 1），页面 `syncRound()` 显示 `max(1, trickNo)`：开局即第 1 轮，首墩领出仍第 1 轮，每墩领出 +1；仍统一单一入口、无 `+1` 偏移。`probe-v123`、`probe-round` 同步为第 1 轮口径。
- **移除理牌建议条**：删 `#arrTips` 容器 / `renderArrTips()` / `.sug` chip 样式（保留 `.card.sug` 建议牌角标）/ 520 与大屏档相关规则 / 未再使用的 `wildSuggestions` import；老内核 `LEGACY_GAP_MAP` 同步删项；教学文案去掉"并列出逢人配配法"。
- **守门**：新增 `node test/probe-v124.mjs` 9/0（`ITEM-X1~X9`），`probe-v120`/`probe-v121` 断言同步新契约。


## 十六、fix125：矮横屏"本局结束"对话框显示不全且无法滚动（1.6.0 / 135）

- **现象**：横屏结束页中间面板下半截被切（历史对局/下一局/重新设置看不到），拖不动。
- **根因**：`#overPanel` 绝对定位在 `#table{overflow:hidden}` 内，矮横屏 `#table` 只有 130~250px 高，而面板含三行文字 + 5 个按钮（折 2~3 行）高 200~280px，超出即被裁；面板自身无 `overflow-y`。
- **修复**：基础样式补 `max-height/max-width:calc(100% - 12px)` + `overflow-y:auto` + 惯性滚动 + `overscroll-behavior:contain`；520 档改 `position:fixed` 居中视口、`calc(100vh - 10px)` 限高内滚、`z-index:8`，并收紧标题/说明/按钮；400 档再收紧一档。
- **守门**：新增 `node test/probe-v125.mjs` 5/0（`ITEM-Y1~Y5`）；无头 Chrome 1047×464 / 640×360 实拍确认 5 个按钮完整可见。


## 十七、fix126：最佳组牌优先——顺子拿走一张 Q/A 后对 Q/对 A 不算拆三张（1.6.1 / 136）

- **现象**：跟对9 提示"建议不要"，文案称"能压这手的是对Q，但它要把手上的三个Q拆开"。实际最佳组牌里顺子 10-J-Q-K-A 用掉一张 Q、一张 A，剩下对 Q、对 A 是现成整组，出对Q 手数 8→7。
- **根因**：`pairFromTrioFollow` 按自然张数 ≥3 罚"拆三张"，`trioLocked` 只认硬牌组（同花顺/天王/炸），漏了顺子/连对/钢板/三带二；`trio2PairBorrow` 也按自然张数 `n3===3` 找三头。
- **修复**：`trioLocked` 改为"剩余牌每张都在最佳组牌任一非散张组里即豁免"；新增 `bestTrioRanks` 只认真实三头组（`triple`/`trio2`），`trio2PairBorrow` 接入。
- **顺带**：`coach/explain.js` 回收被 620 护栏裁掉行的幽灵引用名额，并给稀有规则账（如《情况不明，对子先行》）预留 15 字纯引用尾标名额，`probe-v119` 24 局 34 条 rule 恢复全覆盖。
- **守门**：新增 `test/probe-v126.mjs` 6/0（`ITEM-Z1~Z6`）。


## 十八、fix127：首次打开历史回放空白 / 长提示压扁四家牌面 / 明显滚动条（1.6.2 / 137）

- **回放空白根因**：`cardEl()` 硬读全局 `game.level`，首次打开应用未开局时 `game` 为 undefined，`rpRender()` 首张牌即抛异常中断。改为 `opts.level` 优先 + 安全回退，`rpRender` 显式传存档级牌并保护 `game?`。
- **长提示压扁牌面**：`.rp-seat` 默认 `flex-shrink:1`，长建议把 `#rpMid` 撑高后四行缩成 10px 细线。改 `flex:0 0 auto`；520 档回放紧凑四行（34×46 牌）+ `#rpNote` 限高内滚 + `#replay` 整层可滚；CDP 实测 1174×478 长建议步四行各 56~57px 全见。
- **滚动条**：全局明显金色滚动条（10px + `scrollbar-color`），不隐藏任何滚动条。
- **守门**：新增 `node test/probe-v127.mjs` 5/0（`ITEM-Q1~Q5`），Q1 在无 game 沙箱内真实执行 `cardEl`。

## 十九、fix128：敢于拆牌——零拆损判据泛化到全部拆结构罚点（1.6.3 / 138）

- **根因**：fix126 的最佳组牌豁免只挂在"跟对拆三张"一处，其余拆结构罚点（跟单拆对/拆三张、拆连对/钢板跟小牌）不接最佳组牌账——出最佳组牌散张（如同花顺占一张Q时的另一张Q）也被按"拆对/拆三张"罚；且旧 trioLocked 查不出"剩余张所在的组被候选抽走同伴"（三个J出对J剩孤J 误放行）。
- **修复**：新增 `noNewOrphans(cand)` 零拆损判据——候选碰到的最佳组牌组的残余成员，`arrangeHand(剩余牌)` 重排验证归宿；残余为空或各有着落＝没拆任何东西，敢于出。三处罚点统一接入；真拆（真对K出单K剩孤K、真三张Q出对Q剩孤Q）仍罚。trioLocked 废弃。
- **全面扫描**：protect/lookahead/tracker/tactics/arrange/hand-view/tips/explain 逐文件审读，未发现新缺陷。
- **守门**：新增 `node test/probe-v128.mjs` 7/0（`ITEM-Y1~Y7`）；probe-v126 Z6、probe-v64 S3b 静态契约同步升级。

## 二十、fix129：全码深扫——统计双计/话术传参/读牌文案/死分支（1.6.4 / 139）

- **范围**：深扫 brain.js 主打分路径（4574 行全量）、guandan-core/game/teach/partner、js/yield、js/partner-score，确认 4 处真实缺陷。
- **① 体感分双计**（用户可见）：`partnerFeelScore` 的 `missedYield` 双循环各数一遍 → 结算页"该让没让：N 次"虚报两倍、yieldScore 分母被撑大。合并为单循环。
- **② 搭档话术传参错**：`comboTextSafe(best.play.cards, L)` 五处传牌 id 数组，话术恒显示"牌"。统一传 combo 对象。
- **③ 读牌文案与数据源相反**：`readSignals` 信号1 判据是"最后两手都在出同型"（history 无过牌记录），文案却写"连续两轮没跟X"。改为"连续两手都在出X——主力路线"真实口径。
- **④ 死分支**：`judgeMyPlay` 在出牌生效后调用 `teach()`（turn 已移交、必早退），`t.window/t.combo` 点评永不触发。加 `tHasAdvice` 守卫。
- **守门**：新增 `node test/probe-v129.mjs` 8/0（`ITEM-Z1~Z8`）挂 gate.mjs；账本新增 B 层原则 `P-ACCOUNT-SINGLE-COUNT` 与案例 `C-0129-01`。

## 二十一、fix130：多炸敢开路 / 单张经济 / 炸弹账本同源（1.6.5 / 140）

- **① 多炸开路**：`bombInitiative`——≥3 门炸、对手 ≥10 张、炸完手数不涨的四张炸豁免 `hardLeadEarly` −170、记 +30 并接入 must；同花顺不受此豁免。
- **② 单张经济**：`lvWaste` / `lvHoldForRecapture` / `bigLeadEarly` 三条罚分，统一以 `unseenBeaterCount>0` 豁免 fix106「王出完级牌顶牌」正着。
- **③ 账本同源**：`bombLedger` 与 `arrangeHand` 一致，同花顺占走的牌不重复计入四张炸。
- **守门**：新增 `node test/probe-v130.mjs` 5/0（`ITEM-Z1~Z5`）挂 gate.mjs；账本新增 A 层原则 `P-BOMB-INITIATIVE-AND-LEVEL-ECONOMY` 与案例 `C-0130-01`。

## 二十二、fix131：整组资产不可降级拆解 / 对家快走完硬让（1.6.6 / 141）

- **根因**：fix128 的 `noNewOrphans` 只验孤张、不验整组，钢板抽一张 J 后残余 `JJQQQ` 重排成「对 J + 三张 Q」被误判零拆损，`keepLiandui` −150 硬红线被短路；④ 压对家的 soft 让牌又被 `best.s < 30` 阈值卡住，高分拆组候选可压过；`explain.js` 的 `structHit` gap===0 与 `bombBackup` 叠出"拆了钢板组不回来 / 手数不变但清散牌 / 还有同花顺兜底不亏"自相矛盾文案。
- **修复**：`noNewOrphans` 增 `wholeKept`（被碰钢板/三连对残余仍须落在同 kind 整组，或残余为空）；④ 增 `partnerRush && wholeBreak` 硬让（保留 winsNow 与对手 ≤4 张例外）；`explain.js` 两处文案按真实账改正。
- **守门**：新增 `node test/probe-v131.mjs` 7/0（`ITEM-Z1~Z7`）挂 gate.mjs，`probe-v126.mjs` Z6 静态契约同步；账本新增 A 层原则 `P-WHOLE-GROUP-INTEGRITY` 与案例 `C-0131-01`。

## 二十三、fix132：零张文案说「没有了」（1.6.7 / 142）

- **问题**：剩牌归零时提示/解释/复盘里出现「只剩 0 张 / 还剩 0 张」，用户要求改说「没有了」。
- **修复**：新增 `coach/zero-text.js`（`cardsLeftText` / `polishZeroCards` / `polishZeroIn`）；源头修正 `explain.stateLine` 级牌与 A 计数、`guandan-game._teachHook` 对家出完、`brain.js` 无牌可出局面行、`js/yield.js` 搭档已走完、`index.html` 记牌器 0 张；出口 `brain.pack` / `explainDecision` / `headlineOf` / `guandan-game` 复盘 / `setTip` 全链路净化，不动打分与行为。
- **守门**：新增 `node test/probe-v132.mjs` 7/0（`ITEM-Z1~Z7`）挂 gate.mjs；账本新增 B 层原则 `P-ZERO-LEFT-HUMAN-WORDING` 与案例 `C-0132-01`。

## 二十四、fix133：逢人配不单出 / 下家剩1张禁领小单 / 切后台自动续局（1.6.8 / 143）

- **用户反馈**：「左手ai把逢人配当单级牌打不合理，明明可以组炸弹的」「对家明知道下家也就是左手ai只剩一张，还打小单牌也不合理」「切换到其他应用再返回，怎么牌局丢了，好像应用重启了」「对家就剩两张，应该出小对10，争取让对家头游」。
- **① 逢人配单出硬禁**：图1 根因是跟单 A 时用红桃2（逢人配）当单级牌压（修复前固定用例出 `27=★2♥`，文案正是「这手要从同花顺里抽 1 张出来……外面的牌压不住它」）。`guandan-ai.js` ⑩ 对单张逢人配设 `blocked=true` + −260，`coach/brain.js` 新增 `wildSingleWaste`（`keep=false`），两引擎同口径；仅「出完就走」或「对手只剩1张且是外面压不住的封顶单」放行。
- **② 下家剩1张禁送头游**：`controlOf` 在任一活对手只剩 1 张时禁用「之前不要过这一档」读牌捷径，必须按 `mem` 数牌确认真封顶；下家对手剩 1 张时领非封顶单张 `blocked`；fix113「顺手跟小散单」加 `dangerFollowSmall` 守卫，避免绕过残局罚分。对家剩 ≤2 张送小对头游（`partnerFeedPair` / `endgameAdjust` ③）继续保留，仅在下家对手先于对家接牌时不解除封杀。
- **③ 中盘不空烧炸**：禁掉逢人配单出后暴露部分局面 fallback 到炸弹，`brain.js` 补 `after>=3 && oppMin>6` 炸弹 `keep=false`（豁免全炸手牌、3门炸开路、收官/反制），`test-invariants.mjs` 同步 fix130 `bombInitiative` 豁免。
- **④ 中途恢复**：每手 `touchGame` 落盘 `deal+steps`，`packGame` 补跨局状态与三家 AI 水平；`GuandanGame` 新增 `resumeRec` / `_resumeFromArchive(rec)` 静默重放进贡/还贡/出牌/过牌并 `_syncSeen()`，`_aiDrive` 加 `_resuming` 守卫；`index.html` 新增 `resumeLast()` 还原桌面牌/贡牌公示/名次，`hydrateArchive` 完成后自动续上未打完牌局，开局面板另留「继续这局」入口。
- **守门**：新增 `node test/probe-v133.mjs` 7/0（`ITEM-W1~W7`）挂 gate.mjs；账本新增 A 层原则 `P-WILD-SINGLE-NEVER-AND-NEXT-ONE` 与案例 `C-0133-01`。三端版本统一 1.6.8 / 143。

## 二十五、fix134：拆准炸抽单张硬拦 / 双王不单领 / 文案守卫升级（1.6.9 / 144）

- **用户反馈**：「外面还有2，拆了三个A出A不值得，而且推荐文案里也是自我矛盾，又说选A又说不选」「应该出10而不是Q，先清小牌啊」。
- **① 拆准炸抽单张硬拦**：图1 跟单Q 推单A——手上是 AAA + 逢人配（准炸坯子），抽出一张 A 去跟、而这张 A 外面还有级牌2能压。旧账走「拆了还能抢回牌权（trio2LeftBigPair）」轻罚 −50，其实是双输账：炸坯子没了、单张又被压。新增 `quasiTearBeatable` 分支：单张 `unseenBeaterCount>0` 且非「出完就走」时硬拦（keep=false、−1040），解释改讲双输账而非「账划算」。
- **② 同局面贴士打架消除**：`akSplitDefense`（「防守阶段拆对A——单张A比对A好用」）与 ① 的硬拦叙事直接矛盾，收窄生成口径：恰好对子，或三张且无癞子/抽出的单张外面压得住（tearSafe）；压不住的三张拆单由 quasiTearBeatable 管辖，不再生成这条唱反调的贴士。主攻定位（roles.mine='lead'）本来就不生成，口径不变。
- **③ 双王不单领中盘加档**：图2 自由出牌推大王不止单10——「手数一样就出大的」把天王炸当散牌清。`saturnSplit` 在中盘（手数剩 ≥3、其余全是硬组占比 ≥0.5、对手都深）加档到 −320，小单/普通结构先清，双王留收官。
- **④ fix40 文案守卫升级**：图1 ③「我出 A」④「我没有选单A」三处打架的另一根源是守卫比较 `comboText(chosen)`("A") 与带前缀备选名("单A")——永远不相等，同点重复候选（A♠/A♣ 各一条「单A」）照样输出矛盾文案。守卫改为比对裸名与去「单」前缀名；王的 rank 同为 15 不参与点数判重（避免把「单小王 vs 单级牌」误判成重复候选）。
- **守门**：新增 `node test/probe-v134.mjs` 5/0（`ITEM-X1~X5`：图1 精确复现、100 局文案扫描、图2 saturnSplit −320、A8 覆盖保留、强度护栏）挂 gate.mjs；账本新增 A 层原则 `P-BEATEN-ACCOUNT-AND-SATURN-HOLD` 与案例 `C-0134-01`。三端版本统一 1.6.9 / 144。

## 二十六、fix135：对家剩2张不白拆整组跟单 / 让位文案带数字（1.6.10 / 145）

- **用户反馈**：「这里把对8拆了打没价值也拿不到牌权，不要让对家走就好了」。
- **根因**：图1 对家剩 2 张、左手领单7，我拆对子8 出单8，外面还有几十张单牌能压它——白拆整组换一次不占优牌权，还挡在对家前面。但单8 软账 `s=24` 刚好高于 ③ 搭档让牌阈值 15，漏进推荐出牌；且 story ③ 把 `bombBackup`（「反制资产救不回整组，让对家继续走更值」）、`clearLoose`（「先把最碍事那几张清掉」）、`structHit`（「白拆整组换不占优牌权」）三条方向相反的话术全堆进同一段，与「所以这一手我出 8」直接打架。
- **① 硬让规则**：`wasteBreakFollow`——对家剩 ≤2 张、对手领牌、我拆现成整组（`brk`/`structHit`/`pairBreakRisky`/`assetTear`）去跟单张、且 `unseenBeaterCount>0`（拿不到牌权）时，无论软账分数多高都让位；豁免「出完这手自己走完」与「对手 ≤4 张必须抢牌权拦人」。
- **② 口径对齐**：让位通道对家剩牌数改以 `counts[partnerSeat]` 优先（与 goalLine / fix117 同口径），不单靠 `mem.countOf` 防止不同步漏判。
- **③ 文案修真**：`yieldPartner` 支持 `f.reason`，对手领牌而让位给对家时不再写死「桌上是对家的牌」，改给带数字实账：「对家只剩 2 张，出8要拆掉手上的对子8、外面还有 N 张单牌能压它——白拆整组拿不到牌权，还挡在对家前面，让对家顺着走更值」。
- **守门**：新增 `node test/probe-v135.mjs` 4/0（`ITEM-Y1~Y4`：图1 精确复现、对手≤4 拦人豁免、单8 封顶不误拦、对家领牌旧文案保留）挂 gate.mjs；账本新增 A 层原则 `P-NO-WASTEFUL-SPLIT-WHEN-PARTNER-RUSHES` 与案例 `C-0135-01`。三端版本统一 1.6.10 / 145。

## 二十七、fix136：六连反馈（1.6.11 / 146）

- **图2 跟单J 有 K/A 却出级牌2**：`coach/brain.js` 的 `lvTopSingle`（fix106，王出完后级牌单张是全场最大单张 +50）加 `cheaperSingle` 门——中前盘（手牌 >12 张、对家还在场上）跟单张、手里有更便宜的自然牌能压且手数不吃亏时，改记 `lvWaste` −60，级牌留着后面稳拿牌权；残局 / 对家已走完仍走 fix106 封顶拿权。
- **图3 自由领出有散单6却出9**：`singlesForPool` 保持"避开硬牌组 + 由小到大"，另把最小的真散张（`guard.loose`）`looseMin` 强制送进精算池——旧版 3 个名额被顺子里的 3♠4♠5♣ 占满，散单 6♣ 根本没算过。
- **图4 三个10带对Q 烧掉大对**：`structuralHit` / `brokeWhat` 三张整拿、另配一对（换带牌）不算拆结构；领出 `trio2` 同三头带小对留大对（`kickerKeepBig` / `kickerAltBig`），文案说明对Q留着能压对子/跑牌。
- **图1 对家AI开局直接领级牌2**：`guandan-ai.js` 开局（手牌 ≥16）领级牌/王单张 −70（级牌是抢牌权、配炸的本钱，不是孤张）。
- **图6 右手AI 7777 5555 6 对手剩1/2张先出单6**：`bestLead` 在对手 ≤3 张时不再把炸弹从候选池滤掉（旧版滤掉炸弹 → 单6 被 fix133 封杀后 relax 又捡回来）；先炸、再炸、最后出小单即必胜。
- **守门**：新增 `test/probe-v136.mjs` 7/0（ITEM-A1~E1）挂 gate.mjs；账本新增 A 层原则 `P-NO-WASTE-LEVEL-TOP-SMALL-LOOSE-KICKER` 与案例 `C-0136-01`。三端版本统一 1.6.11 / 146。

## 二十八、fix137：封顶单张扩A——拆对A拿牌权/文案不打架（1.6.12 / 147）

- **用户反馈**：「这里a很大，可以考虑出a啊，可能拿到牌权而且还有炸弹收」（手牌 KKKK+AA，跟单8）。
- **根因**：王+级牌都已出完、外面 A 只剩 1 张（同点压不了），单A 是 `unseenBeaterCount=0` 的封顶单张；但 fix106 的「封顶单张拿牌权」豁免只认 `rankOf===lv`（级牌），单A 被 `keepBigPair -180 keep=false` 直接否掉（+ `structHit -30` → `s=-177`），全部候选 `keep=false` → 误走「只有炸弹压得住」的不要通道。
- **修复**：`coach/brain.js` 把口径扩为 `topSingleCtrl`（非王单张、TIER 0、`nb=0`、点数≥A）；A 封顶跟单张时同样 +50 记 `topSingleControl` 并豁免 `keepBigPair` 与 fix57-I；fix136 的 `cheaperSingle` 沿用同口径（中前盘手牌>12 有更便宜牌才降为 `lvWaste −60`，残局拿封顶单张收牌权）。
- **文案**：`coach/explain.js` `whyLines` 在选中封顶单张拿牌权时滤掉 `structHit`/`bombBackup`/`clearLoose`/`flat` 那几句「白拆整组、让对家继续走更值」，并优先渲染 `topSingleControl`（去重），不再出现「我出 A」与「放过去更值」同框。
- **守门**：新增 `test/probe-v137.mjs` 4/0（ITEM-X1~X4：图1 精确复现、文案无矛盾句、王还在外面/级牌还在外面两个边界不误判）挂 gate.mjs；账本新增 A 层原则 `P-TOP-SINGLE-CONTROL-EXTENDS-A` 与案例 `C-0137-01`。三端版本统一 1.6.12 / 147。

## 二十九、fix138：全面代码审查——级牌比较口径 / 顺牌 pass 推断 / 残局两手链（1.6.13 / 148）

用户：「仔细审查代码，修复Bug和进一步完善AI」。逐模块审计后发现 5 类真实 bug（旧代码对照全部复现）：

- **打2时级牌被当最小牌**：`guandan-ai.js` 手写 `o === 15 ? 2 : (o === lv ? 16 : o)` 先命中 15→2，`controlOf` / `leftoverContestable` 漏算级牌 2 → 单A 被误判封顶。全部改走 `orderOfRank(o, level)`。
- **残局两手链把自己手里的牌算成外面能接**：`leftoverContestable` 组对/组三/炸检查用 `mem.left(r, [])` → 改传 `restCards`（剩对A 外面只有单牌被误判"接得住"）。
- **对子级牌重复计数**：`unseenBeaterCount` 对子分支循环 `rr=lv` 已计一次级牌，`if (r<16)` 又计一次 → 循环跳过 `rr===lv`。
- **pass 推断级牌裸 rank**：AI 层 `cannotBeatRecorded` 与教练层 `cannotBeat` 比较级牌用原始 rank（打5 时级牌=5，对手不要过 A 被误推"我的级牌他也接不住"→ 误加 readVoid +26）→ 级牌走 `orderOfRank`。
- **顺子 pass 推断整段失效**：教练层 `cannotBeat` 读 `rank`（顺子为 null）且 `r.len === play.len` 对顺子 `null !== undefined` 恒 false → 改用 `high` 与 `(r.len??null)===(play.len??null)`。
- **复盘 bigCost 自然2 权重**：`guandan-game.js _betterPlay` 打非2时自然2 给 6 分比 A 还贵 → 0.5，与实战 AI `powerCost` 同口径。

守门：新增 `test/probe-v138.mjs` 6/0（ITEM-Z1~Z6）挂 gate；账本 81 原则 / 105 例；快速闸门 60 关、全量闸门 183 关全绿；三端 1.6.13 / 148。

## 三十、fix139：审查补漏——mem.left 越界 / 炸弹封顶比点 / oppMin 排除已走完（1.6.14 / 149）

- `guandan-ai.js` `buildMemory.left` 越界 rank（0/1/2）返回 0（旧版 8-0-0=8 让 `leftoverContestable` 炸弹分支恒判接得住）；`RANKS_3_15` 常量；对子/三张/炸弹分支用 `RANKS_3_15`，炸弹按同张数比点数/多一张。
- `guandan-game.js` 新增 `oppMinOf(hands)` 过滤已走完（0张）的对手，替换三处 `Math.min`；导出 `__test.oppMinOf`。
- `coach/tracker.js` 花色名 2=方块、3=梅花；`guandan-teach.js` memoryTip 删级牌对子重复计数；两处错字「接过不」→「接不住」。
- 守门：`probe-v139.mjs` 7/0。

## 三十一、fix140：牌权赛跑推演——缺口 / 控制牌 / 外面能压 / 推演文案（1.6.15 / 150）

- 新增 `coach/forecast.js`：`raceState` / `forecastPlay` / `controlTally` / `unseenPool`；缺口 `gap=max(0, N-1-C)`。
- `coach/brain.js` 仅 ≤14 张残局接入，keep 候选相对归一化 `-3×差值`，入账 `parts.k='forecast'`；证书 KNOWN 加 forecast。
- `coach/explain.js` `case 'forecast'` + 末尾独立增量行（620 护栏先让位）。
- 守门：`probe-v140.mjs` 5/0；全量 185 关全绿。

## 三十二、fix141：实战 AI 接推演层 + 复盘「大牌早用」级牌口径（1.6.16 / 151）

- `guandan-ai.js` `pick()` 在 ≤14 张残局对全部非 blocked 候选跑 `forecastPlay`，gapAfter 落后最优 -3×差值，附数字 why；`__dbg.last.forecast` 暴露明细。
- `guandan-game.js _judgeStep` 「大牌早用」判据 `rank>=16` → `orderOfRank(rank, level)>=16`（级牌单张不再漏判、自然2 不误报）。
- 守门：`probe-v141.mjs` 6/0；账本 84 原则 / 108 例。

## 三十三、fix142：死准炸孤张不再倒挂最小散单 / explain 回答「为什么不先走单8」/ forecast after 态（1.6.17 / 152）

- `coach/brain.js`：`deadQuasiLoose` +72 只在手上有 ≥2 张更小真散张时才给；trace 新增 `looseAsk`。
- `coach/explain.js`：`deadQuasiLoose` / `quasiLater` 文案；`looseAsk` 行直接回答「为什么不先走最小的散单8」；拆三张 altAsk 让位。
- `coach/forecast.js`：after 态 `seenAfter` 计入刚打出的牌（7K 打对 K → ctrlAfter 2 / gapAfter 0）。
- 守门：`probe-v142.mjs` 6/0；casebook 109 例 / 85 原则。
## 三十四、fix143：残局两手链口径修正 / 同花顺 beater 基准 / 炸弹在外问号 + UI 美化（1.6.18 / 153）

- `guandan-ai.js`：`leftoverContestable` 对子/三张同点成组口径 + trio2 三头基准 + 双王火箭全分支计入。
- `coach/forecast.js`：同花顺 beater 基准用 `high`；新增 `bombsOut`。
- `coach/explain.js`：压不住但有炸时补「N 组炸弹可能在外，未必稳拿」。
- UI：卡面高光/亮边、选中回弹、出牌微旋转、逢人配呼吸光晕、牌桌暗角聚光、提示条金色边条等（老内核字面量兜底不变）。
- 守门：`probe-v143.mjs` 6/0（旧码证伪全挂）；casebook 110 例 / 86 原则。
## 三十五、fix144：全局换肤——黄昏暖金 + 青绿绒面（1.6.19 / 154）

- 牌桌深夜蓝→青绿绒面+黄昏暖光带+暖金圆环；手牌区墨绿绒布；「不出」「不要」改金橙；面板/开局页/工具钮/花色钮全量去深蓝（14 处字面量清零）。
- 纯 CSS、逻辑零改动；probe-v116/v120/v119 全过；老内核字面量兜底不受影响。
## 三十六、fix145：混合配色——浓黄昏光带 + 亮粗金环（1.6.20 / 155）

- 用户选「混合」：A 版（fix144）青绿手牌区/面板保留，牌桌吸收 B 版浓黄昏光带+饱和绒面+暖褐暗角；金环 4px 亮暖金+70px 外发光。
- 纯 CSS 三条声明，逻辑零改动；probe-v116/v120 全过。
## 三十七、fix146：教练方向 Phase 0/1——竞技场+配合度量+复盘配合账（1.6.21 / 156）

- 新增 `test/arena.mjs`（对打竞技场+配合度量）、`test/feed-breakdown.mjs`（喂牌拆解）、`test/audit-teach.mjs`（教学一致性审计）与 `test/baselines/arena-base-1000.json` 基线。
- 复盘页配合对家块升级为带数字明细账（接住率/让牌率/次数），rv-tags 带计数。
- 1000 局基线：头游 51.9%±3.1pp、压对家率 1.7%、让牌率 96.3%、喂牌接住率 8.4%（拆解后：对家剩牌时领大牌能接率仅 25%/6.3%，剩 1-2 档 32.7%——可教规则候选）。
## 三十八、fix147：喂牌三教义落地（1.6.22 / 157）

- R1 喂头游领单：对家剩 1~2 时自由领出强制喂最小单（豁免敌方冲突/无散单），审计遵守率 50%→68.6%。
- R2 六必治改「便宜必治」：oppMin===6 且有零拆非火力跟牌时 pass -30；强度不掉（A/B 400 局 52.8%±4.9pp）。
- 对家冲游窗口防截胡：剩 3~6 领出能用零拆便宜牌接住时必接，喂牌接住率 8.4%→9.3%。
- 审计器 R1 口径修正（敌方冲突/无散单豁免、rankOf 解码）；probe-v147 7/7；casebook 111 例/87 原则。

## 三十九、fix148：教练引擎与实战 AI 三教义同口径（1.6.23 / 158）

- 教练 fix58-2「对家剩2领对子优先」与实战 AI R1「领最小单张」相反——按数据审计口径重写：孤立散单 +42、大牌单张 -55、有散单时对子 -48，无散单豁免。
- 防截胡落地教练侧：对家剩 4~6（ctx.counts 口径）+零拆普通牌 → rushGuard +15，文案带「对家只剩 N 张在冲——接住防截胡」；coop 同步；剩 ≤2 仍让。
- smallPress 文案去自相矛盾（推荐小单不再挂「要么不要」，改「优先上大档」）。
- 坑：对家剩牌判据统一读 ctx.counts（mem 的 partner.left 滞后为 27 时静默失效）。probe-v148 6/0（旧码证伪 3 挂）；casebook 111 例/88 原则（P-COACH-AI-DOCTRINE-LOCK）。
## 四十、fix149：头游级炸弹/同花顺炸完只剩一手必炸（1.6.24 / 159）

- 用户截图（打2、A♠2♠3♠4♠5♠+6♦7♦8♦9♦10♦、桌上左手AI对3）：教练劝「不要，炸弹还有更要紧的用处」，实际炸完只剩 1 手硬牌、拿牌权直接上游。
- 根因：fix55-D hardRestHold（「我剩全是硬牌、对手深，牌权先让对家争」）把 after=1 也 -130 keep=false；桌上是对手的牌，不炸等于交权对手、对家什么也没得到。加 `after > 1` 硬门控，保住 fix55-D 剩 ≥2 手留炸原口径。
- 解释带真数字（「2 手压到 1 手」「下一手直接上游」），兜底 keepBomb fact 带 after，消灭「几 手」模糊账。
- 牌点编码教训：打 2 对应 level=15（rank15 即自然2），不是 level=2；rank16 不存在。probe-v149 4/0（旧码 ITEM-1 必挂）；casebook 111 例/89 原则（P-HEADWIN-BOMB-ONE-HAND）。
## 四十一、fix150：收官零拆接住即一手走完 + 喂牌拆解口径升级（1.6.25 / 160）

- 粗口径「能接没接 46.3%」经上下文拆解（80 局 1700+ 样本）证伪：零拆非火力便宜牌漏接仅约 5.6%，其中绝大多数是队友剩 7+ 不抢牌权、队友剩 ≤2 让头游、对手深时拆结构/烧大牌不值——按教义本就该让，不是病灶。审计器先证伪再信结论，不许拿粗口径当靶子一刀切强跟（fix104 教训）。
- 真病灶（诊断局 n=15）：打6、我 3 张＝红桃5逢人配＋对A、对手领对3，接住后剩逢人配一手直接收官，实战 AI 却因逢人配估值 -2 vs pass 0 放过。修复只在 `best===null`（本来已决定过）时兜底：`oppMin>3`、队友剩≥3、零拆、非王/级牌、接后剩≤2 且 `minHands(rest)===1`，why 带「只剩 1 张就是一手硬牌」数字账。
- 保护：不拆结构、不抢对家剩≤2 头游、不覆盖对手剩≤3「最小代价压住」兜底；教练引擎同场景本来就出对A，无需改动，两套 AI 决策一致。
- feed-breakdown 升级双口径（保留原行历史可比 + 新增「零拆便宜漏接 / 收官错失」）；150 局新旧对比：能接没接 49.4%→48.1%、收官错失 4→6（噪声内，不宣称改善）。probe-v150 5/0（旧码 ITEM-1 必挂）；casebook 111 例/90 原则（P-CLOSEOUT-CHEAP-FOLLOW）。
- **fix150 附带教学口径同步**：`coach/tactics.js` PARTNER_TABLE[2]、tips.js《队友剩牌的送牌表》、brain.js 注释仍写「剩2送小对」，与 fix148 R1「剩2送小单」冲突。统一改为「剩2送小单（领小单能接率 66.7% vs 级牌+ 6.3%）」，`test-tactics.mjs` 旧口径断言同步；probe-v94/v148/v150/test-tips-audit 全绿。
## 四十二、fix151：双逢人配不许凑普通对子 + 禁过时配炸进池（1.6.26 / 161）

- 用户 2027-01-02 实战截图（打4、左手AI 18张含两张 ♥4 逢人配 + JJJJ + ♥5♦5♦5♠K♠K + 对9 + 对7 + Q/10/6；对手领对K/对A）：左手AI 把两张逢人配当「对级牌」甩出，而不去配对9/对7成炸，解释还自相矛盾挂「癞子留着配炸弹，普通牌型别动用它」。
- 双因：① 手里 JJJJ 触发 `guard.hard` → `passScore=-999` 禁过，但 `bestFollow` 的 canBomb 只在「反制/oppMin≤6/手牌≤6」开放，oppMin=11 时炸弹不进池；② `scorePlay` ⑩ 逢人配保养只硬封单张逢人配（fix133），双配凑对子仅 -60 软罚，对级牌 -200 > pass -999 被强选。
- 修复：`scorePlay` 双配凑对子且手里有自然对子可配炸时同口径 `blocked=true -260`（带「配上对9就是4张炸」真数字账）；`bestFollow` 在 `mustContest && builtWildBomb`（≥2 张配且能配出 4 张炸）时放开配炸进池，纯天然炸不开放（保住 probe-v104 S3）；被选中的配炸文案改「手里有硬牌，这墩不能白让：配成 4 张炸直接压住，手数 8→4」，不再自相矛盾。
- 实测新码出「4张炸·5」（只用 1 张配 + 三张5，手数 8→4，还剩 1 张配可再配对9/对7成第二炸），比用户建议更省配。probe-v151 5/0（旧码 ITEM-1/2 必挂：实出「对级牌」）；probe-v104 源码锁同步 5/0。

## 四十三、fix152：Phase 2 统一特征账与线性化证伪实验（1.6.27 / 162）

- 针对「逐个截图改问题没个头」做架构级实验：84 fix / 402 处 brain.js 特判注释，但 fix146→151 宏观指标全在噪声内。
- 建 `coach/value.js`（6 硬线 + 20 维带数字账，parts 恒等总分）、`test/value-fit.mjs`（40 局 2788 步自博弈蒸馏）、`guandan-ai.js` 接入 `opts.lookaheadGain`（默认 0，现役零回归）。
- 蒸馏一致率 73.7%→76.6%；200 局 A/B：叠加统一账复议 45.0%、叠加 3 步前瞻 45.5%、纯 26 维账绕过特判 30.5%（压对家 12.2% vs 现役 1.8%、让牌 74.0% vs 95.9%），对比现役 46.0% 落后 15.5pp。
- 结论：线性特征账不能替代 400 条条件特判，叠加通用层亦无收益；后续主攻方向改为结果真值 + PIMC/自博弈搜索。probe-value 9/9、probe-v152 4/4（旧码 ITEM-1 必挂）、casebook 111 例/92 原则（P-UNIFIED-VALUE-LINEAR-INSUFFICIENT）。

## 四十四、fix153：结果真值采样搜索（PIMC）原型与判决（1.6.28 / 163）

- 接 fix152 证伪结论，把判据从「像不像现役」换成「结果真不真」：新建 `coach/pimc.js`——未知牌池按 `counts` 校验（对不上直接放弃）、mulberry32 确定性采样世界、贪心铺牌推演到有人走完、同一世界集合 paired 比较候选胜率（含「过」）。
- `guandan-ai.js` 加 `opts.pimcSamples / pimcWeight / pimcMaxHands`（默认 0/60/7 零回归），残局手牌 ≤ 上限时对前 4 非 blocked 候选 `s += (wr−0.5)*权重`；候选 `ai-pimc-cand.js`。
- 200 局 A/B 三组：45.0% / 46.5% / 45.5%（±6.9pp）；合并 600 局 45.7%±4.0pp 略低于平手线。改写率：16 样本档 60 局 951 次残局决策仅改写 10 次（1.1%）。
- 根因量化：贪心铺牌队 vs master 队 60 局头游 10/60 = 16.7%——rollout 策略远弱于现役 AI，胜率偏差大于候选差；16~32 样本二项噪声 ±0.09~0.13 与分数差同量级。
- 证伪留档：「残局 + 粗策略 rollout 的 PIMC 直接接入」本形态不成立（瓶颈在 rollout 质量与噪声，不在框架）；下一步同口径换强 rollout（现役 AI 低预算档）或做离线错着挖掘器。probe-v153 5/5（旧码 3/5 必挂）、gate 209 关全绿、稳定性 120/120、CR=0。
