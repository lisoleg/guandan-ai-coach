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

## 七、为什么仓库里没有编译好的 APK / IPA

- Android 打包需要本机安装 JDK + Android SDK 36 + Gradle 依赖；本环境未安装 SDK，无法在交付包里直接产出可安装包。
- iOS 只能在 macOS/Xcode 上编译，这是 Apple 的工具链限制。
- 原生工程、签名钩子、图标/启动图、广告位与全部配置均已就绪；在装有 Android Studio / Xcode 的机器上按上面两条命令即可产出上架包。
