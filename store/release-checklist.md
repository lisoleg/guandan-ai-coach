# 上架前检查清单（Release Checklist）

## 一、广告位换成生产 ID（必做，否则没有收入）

1. 在 [AdMob 控制台](https://apps.admob.com/) 创建应用（Android 与 iOS 各建一个，或一个应用下两个平台），记录 **App ID**（`ca-app-pub-XXXXXXXX~YYYYYYYY`）。
2. 创建 3 个广告位：**Banner（封面）**、**App Open（开屏）**、**Interstitial（局间插屏）**，记录 **广告位 ID**（`ca-app-pub-XXXXXXXX/ZZZZZZZZ`）。
3. 修改 `js/ads.js` 的 `AD_CONFIG`：
   - `testMode: false`
   - `prod.android.*` / `prod.ios.*` 填入上述 3 个广告位 ID（占位 `0000…` 会被跳过、不发请求）
4. 修改原生 App ID：
   - Android：`android/app/src/main/AndroidManifest.xml` 的 `com.google.android.gms.ads.APPLICATION_ID`
   - iOS：`ios/App/App/Info.plist` 的 `GADApplicationIdentifier`
5. 运行 `npm run mobile:sync` 重新同步网页资源。

> 测试期保持 `testMode: true` + 官方测试 App ID，避免“无效流量”封号；上架包必须用生产 ID。

## 二、签名与版本号

- Android：
  - 生成上传密钥：`keytool -genkey -v -keystore guandan-release.jks -alias guandan -keyalg RSA -keysize 2048 -validity 10000`
  - 在 `android/keystore.properties`（不要提交到 git，已加忽略请自建）写：
    ```properties
    storeFile=../guandan-release.jks
    storePassword=***
    keyAlias=guandan
    keyPassword=***
    ```
  - `cd android && ./gradlew bundleRelease` → `android/app/build/outputs/bundle/release/app-release.aab`
- iOS：Xcode 打开 `ios/App/App.xcworkspace`（或 `ios/App` Swift Package 工程），Signing 选自己的 Team，版本 `1.2.0`，Archive → 上传 App Store Connect。

## 三、商店后台

- Google Play：创建应用 → 填 `store/listing-zh.md` → 内容分级问卷 → 广告声明“是” → 数据安全按 `store/data-safety.md` → 上传 AAB → 内部测试 → 正式发布。
- App Store Connect：新建 App → 隐私政策 URL（`https://lisoleg.github.io/guandan-ai-coach/store/privacy-policy.html`）→ App 隐私按 `store/app-store-privacy.md` → 截图 6.7"/6.5" 各 3 张起 → 提交审核（附审计备注见 `store/listing-zh.md`）。
- 国内安卓商店（华为/小米/OPPO/vivo/应用宝）：需要**软件著作权证书**与**ICP 备案/联网备案**方可上架；且需注意 Google Play 服务在部分国内设备不可用，建议另外接入穿山甲/优量汇/百度联盟适配层（本包仅集成 AdMob）。

## 四、合规自检

- [ ] 隐私政策 URL 公网可访问（GitHub Pages 已托管，或换自己的域名）
- [ ] 应用内可看到广告标识“广告”
- [ ] ATT 弹窗说明文案已填（iOS）
- [ ] 首次启动为测试广告（开发阶段），上架包已换生产 ID
- [ ] 图标、启动图非默认 Capacitor 素材
- [ ] 返回键行为正常（封面双击退出、牌局返回封面、弹层先关弹层）
- [ ] 断网可正常对局（广告失败不阻塞）

## 五、收入预期说明

- AdMob 结算门槛：余额满 **100 美元** 后按月打款；需在 AdMob 填写收款信息与税务信息（美国税表 W-8BEN）。
- Banner 单价低（eCPM 通常几元人民币量级），**封面 Banner + 开屏 + 局间插屏**组合更现实；开屏/插屏频控已内置避免伤留存。
- `AD_CONFIG.placements` 可逐个开关广告位；首发建议先全开观察留存，必要时关掉局间插屏。
