# App Store Connect「App 隐私」填写口径（iOS）

## 追踪（Tracking）

- 是否使用数据追踪用户？**是**（AdMob 个性化广告 + 效果衡量）
- 已配置 `NSUserTrackingUsageDescription`；首次请求广告前由 AdMob SDK 弹 ATT 授权框；用户拒绝后仍展示非个性化广告。
- 建议在 App Store Connect 勾选：「用于追踪你的数据」→「标识符（设备 ID）」与「使用数据（广告数据）」。

## 收集的数据

| 数据类型 | 是否关联用户身份 | 是否用于追踪 | 用途 |
| --- | --- | --- | --- |
| 标识符 · 设备 ID（IDFA） | 否 | 是 | 第三方广告 |
| 使用数据 · 广告数据（展示/点击） | 否 | 是 | 第三方广告 |
| 诊断 · 崩溃/性能数据（由 Google SDK 处理） | 否 | 否 | 应用功能（可选勾选） |

其余类别（联系信息、健康、财务、位置、敏感信息、通讯录、用户内容、浏览历史、搜索历史、购买记录）均**不收集**。

## 其他审核要点

- 应用无账号系统、无内购、无 UGC、无社交。
- 广告 SDK 声明：App Store Connect 的隐私清单（Privacy Manifest）由 `@capacitor-community/admob` 与 Google Mobile Ads SDK 自带；如 Xcode 提示生成 Privacy Manifest，保留默认即可。
- 出口合规：`Info.plist` 已设 `ITSAppUsesNonExemptEncryption = NO`（仅使用系统 HTTPS）。
- 年龄分级问卷：无暴力/恐怖/成人内容/赌博/现金交易，含广告 → 通常为 4+（部分地区 9+）。
