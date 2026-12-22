# 掼蛋 AI 陪练 v1.2（网页 + Android + iOS）

一个纯前端的掼蛋教学引擎。它不只告诉你"出什么"，还要把**为什么**说清楚——每一步都带账：手数从几手到几手、外面还有几张能压、对家还差几张、这一手拆了什么资产值不值。

## 为什么重写解释层

绝大多数棋牌 AI 的"解释"是事后另写一遍：先算出一个分数，再另写一段话去圆它。两套实现描述同一个决策，必然漂移——你看到的话和程序实际的判断不一致，于是只能靠一条条挑错来修。

本项目把打分过程直接做成账本，解释层只读这份账，从结构上消掉漂移的可能。

## 三个核心机制

| 机制 | 位置 | 做法 |
|---|---|---|
| **决策证书** | `coach/brain.js` | 100+ 处打分从 `s += 常数` 改成 `add('类目', 分数)`，连同后处理阶段走 `bump()` 入账。恒等式：**Σ账目 + 残差 = 总分**。解释层不再自己写理由，而是翻译这份账 |
| **不变量剪枝** | `coach/brain.js` 后处理块 | 资产级成本从"软罚分"升级为"硬否决"：命中即 `keep=false`，任何加分都翻不了案。见下表 G1–G6 |
| **性质检验** | `test/test-invariants.mjs` | 随机发牌（随机级牌 / 13~27 张手牌 / 随机场上牌型）断言不变量，替代"按截图补规则"。规则可以继续加，但每条都要过这个门 |

### 六条不变量

| 编号 | 名字 | 拦截什么 |
|---|---|---|
| G1 | `bigBombEarly` | 开局就烧大炸（同花顺 / 天王 / ≥5 张 / 4 张≥Q），只换一次牌权却把收官资产打光 |
| G2 | `assetTear` | 为跟**单张或对子**拆真炸、拆同花顺（三张整组走不在此列，那是正着） |
| G3 | `emptyBombEnd` | 残局空放炸，打完手里还留 ≥2 手要靠牌权走 |
| G4 | `closeOut`（正向） | 剩最后一手时整组走完，不需要牌权 |
| G5 | `onlyFollow`（正向） | 唯一能压的合法一手且不亏手数，空过等于白送牌权 |
| G6 | `handsBlowup` | 手数真实增量 ≥3 手去换一次牌权 |

## 手数地基

手数账（"这一手降没降手数"）建立在一个容易算错的量上，这里踩过三个坑，都已修并有测试锁定：

- `minHands()` 曾用 `if (!anchor)` 判"没有锚牌"，而牌 id 编码是 `deck*108 + suit*15 + (rank-3)`——**第一副牌 ♣3 的 id 恰好是 0**，被当成"没有牌"，整手退回 `ceil(n/4)` 粗估。
- `estimateHands()` 曾让每张癞子无条件省一手（`n -= Math.min(wild, n)`），9 张带 2 张癞子被算成 1 手（精确 3 手）。现改为三笔分账：补顺缺位 / 配单张省 1 手 / 塞进现成组零成本。
- 连对、钢板曾按数值相邻判连续，而 2 的编码是 `rank 15`，于是 `K-A-2` 被当成三连对。现按真实牌序窗口 `[2,3,…,A]` 取相邻点数。

`test/test-invariants.mjs` 的 **I4** 守住这条线：随机 6~8 张手牌（精搜必然算完的规模），断言估算值 ≥ 精确值且误差 ≤2 手。

## 快速开始

纯静态，ES 模块，需要一个静态服务器（不能直接双击 `index.html`）：

```bash
python -m http.server 8088
# 打开 http://127.0.0.1:8088
```

## 手机 App（Android / iOS）与封面计费广告

- 网页版在线试玩：<https://lisoleg.github.io/guandan-ai-coach/>
- 原生外壳：Capacitor 8（`android/`、`ios/` 工程已生成，包名 `com.guandan.aicoach`，版本 1.2.0）
- 封面计费广告：`js/ads.js` 接入 Google AdMob——封面 Banner（底部自适应）、开屏 App Open（4 小时频控）、局间插屏（3 分钟频控）；默认 `testMode: true` 走官方测试位，上架前按 `store/release-checklist.md` 换生产 ID
- 图标与启动图：`scripts/make-mobile-assets.mjs` 纯 Node 生成（无第三方依赖），`scripts/apply-mobile-assets.mjs` 写入双端
- 返回键：`js/native-shell.js`（先关弹层 → 回封面 → 双击退出）
- 隐私政策：<https://lisoleg.github.io/guandan-ai-coach/store/privacy-policy.html>
- 完整构建/签名/上架步骤：`MOBILE.md`；商店文案与合规口径：`store/`

```bash
npm install                # 安装 Capacitor 与 AdMob 插件
npm run serve              # 网页预览（?adtest=1 可看封面广告占位）
npm run mobile:sync        # 构建 mobile/www 并同步到 android/ios
npm run mobile:android     # 打开 Android Studio
npm run mobile:ios         # 打开 Xcode（需 macOS）
npm run test:mobile        # 移动端探针（广告/工程/资源/文档）
```

## 测试

```bash
node test/gate.mjs          # 快速闸门：核心套件 + 不变量 + 证书 + 源码换行，约 40s
node test/gate.mjs --full   # 全量：再加 60 个探针与 80 局头对头强度，8~10 分钟
```

| 套件 | 内容 |
|---|---|
| `test/test-core.mjs` | 牌型判定与互压规则 |
| `test/test-tactics.mjs` | 战术与牌力评估 |
| `test/test-invariants.mjs` | 随机对局性质检验（I1–I5） |
| `test/test-certificate.mjs` | 决策证书自洽、覆盖度、类目受控 |
| `test/probe-v*.mjs` | 逐条历史反馈的回归探针（60 个） |
| `test/test-ai-strength.mjs` | 新版 vs 旧版 80 局头对头（头游率 / 队伍胜率 / 平均名次 / 后悔值） |

`gate.mjs` 的定位是交付闸门：一个改动是否算完成，不看"还有没有人挑出毛病"，而看闸门是否全绿、强度是否劣于基线、新增的"绝不"规则有没有进性质检验。

## 目录结构

```
index.html              界面（含复盘与提示面板）
guandan-core.js         牌型、合法出牌枚举、手数估算
guandan-game.js         对局流程与状态机
guandan-teach.js        手数精搜（minHands）
guandan-ai.js           基础 AI 与托管
guandan-partner.js      对家记忆与配合推断
guandan-log.js          记牌与出牌日志
coach/brain.js          打分与决策（含不变量后处理块、决策证书）
coach/explain.js        解释层（facts/why → 中文，账本行、备选对照、技巧页引用）
coach/tactics.js        牌力与结构分析（同花顺/炸弹双口径）
coach/tips.js           技巧页条目
test/                   闸门、探针、性质检验
掼蛋AI陪练技术实现报告.md  完整设计文档与逐版变更清单
```

## 当前边界

- 打分权重仍是手调的。决策证书已就位，下一步是用自对弈数据校准权重，把"规则"降级成"特征"，权重由数据决定。
- 中盘的二阶模拟（lookahead）尚未实现。
- 这两件做完之前，规则仍可能因为新局面而需要调整——但每次调整都必须先过闸门、并让性质检验变绿，而不是靠单张截图。

## 版本

| 版本 | 主要变化 |
|---|---|
| fix73 | 资产级成本改为候选剪枝；新增随机性质检验；发现并修复手数锚牌 bug |
| fix74 | `estimateHands` 癞子分账修正；新增 I4 |
| fix75 | 决策证书（账本 + 残差恒等）；交付闸门 `gate.mjs` |
| fix76 | 手数亏损方向真实计量（`handsDelta`）；新增 G6 `handsBlowup`、`paybackBigPair`；连对/钢板牌序修正；新增 I5 |

详见 `掼蛋AI陪练技术实现报告.md`。
