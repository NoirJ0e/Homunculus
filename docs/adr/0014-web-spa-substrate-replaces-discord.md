# 14. 基底换成 Web SPA（Vite+ / React / Tailwind），Discord 废弃

- 状态：Accepted
- 日期：2026-12-02
- 关系：**取代** [ADR-0010] 的 Discord 拓扑部分（webhook 人格分身、多真 bot 池、gateway 真人等待）；**取代** [ADR-0011] 的 bot-as-admin 与频道 topic 路由（skill 注入「每个 role 只有它的工具」原则保留）；**修订** [ADR-0012] 与 [ADR-0013] 的控制面载体（slash 命令 → Web 控件，原则不变）。内核决策 [ADR-0002/0003/0004/0005/0007/0008/0009] 不动。

## 背景

v2 内核（确定性引擎 + MCP 裁判 + Agent SDK 驱动）已 live 验证，产品方向与架构定义不变。但 Discord 作为基底处处受限：
人格只能靠 webhook / 多 bot token 伪装；场景只能映射成 thread；路由塞在 channel topic 里；控制面只能是 slash 命令；
开团要 bot 当管理员去开 Category/频道/webhook；双进程会重复执行 interaction。为了「风味级映射」付出的适配复杂度（`src/adapters/discord/` ≈2.5k 行）已经超过它带来的便利。

端口隔离当初做对了：`engine/`、`domain/`、`genesis/` 与 `SubstratePort`（出）/`HumanInboxPort`（入）不知道 Discord。耦合只在 runtime 层的几个文件里（`dispatcher`、`push-inbox`、`table-assembly`、`runners`、`aidm-cast`、`config`）。

## 决策

- **基底 = 本地 Web SPA**：React + Tailwind，前后端统一用 **Vite+ 工具链**（`vp` 统管 dev/build/test/lint，`vp migrate` 迁移现有 vitest 测试）。
- **传输 = SSE 出 + HTTP POST 入**，映射到既有两个端口：`SubstratePort.emit` → 推 SSE；`HumanInboxPort` 由 POST 进来的 `HumanTurn` 喂。不上 WebSocket。后端用 Node 原生 `http`，暂不引框架。
- **v1 单人本地**：一个真人 + AI 队友，无账号、无多人同桌。多人日后另立 ADR。
- **Discord 构造的替身**：
  | Discord                                              | Web                                                                                                 |
  | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
  | Category/频道 + topic 路由（concierge 开）           | URL 路由 `/c/:campaign/s/:scene`；concierge 只聊出战役 seed 并调 genesis，不再有 discord-admin 工具 |
  | webhook 人格 / 多 bot 池                             | 前端按 `actorId` 渲染名字与头像                                                                     |
  | thread = 场景 / 开卡子场景                           | 场景 tab；开卡、审卡为侧栏面板                                                                      |
  | slash 命令（`/check` `/roll` `/approve` `/pause` …） | 按钮与表单（如检定卡片上的「掷骰：普通/优势/劣势」）                                                |
  | `@bot` 协商（#57）                                   | 输入框 `@` 提及                                                                                     |
- **保留的原则**：自由文字 = 内容、控件 = 控制（[ADR-0012]）；每个 actor 自己扣扳机、无 AIDM 代掷（[ADR-0013]）；真人沉默 → 溢出一轮后 hold（[ADR-0003]）；每个 role 只有它的工具（[ADR-0011]）。
- **Discord adapter 直接删除**，留在 git 历史；不并行维护双基底。

## 备选

- **保留 Discord 并行双基底**：否决——为一个要废弃的基底继续付适配与验收成本。
- **WebSocket**：否决（v1）——出入两个方向恰好对应两个端口，SSE + POST 更简单、可直接 curl 调试。
- **Next.js 等全栈框架**：否决——本地单用户 SPA 不需要 SSR；后端是长活 Agent SDK 进程，不适合 serverless 形态。

## 后果

- 删除 `src/adapters/discord/`、`ports/discord-admin.ts`、`agent-sdk/discord-admin-mcp.ts`、`scripts/diag-discord.ts`、`scripts/spike-concierge-provision.ts`，依赖去掉 `discord.js`。
- runtime 层改为只依赖端口与自有类型：`dispatcher` 的路由键从 channelId 变成 (campaignId, sceneId)；`config` 不再需要 `DISCORD_*` env；`table-assembly` 去掉 bot 池 / webhook substrate 分支。
- 双进程重复执行 interaction 的隐患随 gateway 消失。
- #46 剩余 HITL 验收（战斗、拖延→时钟、≥2 里程碑到高潮、暂停）改在 Web 基底上做。
- CONTEXT.md 架构骨架顶层由「Discord（基底）」改为「Web SPA（基底）」。

## 修订记录

- 2026-12-12（#72/#73）：监听地址可配。`HOST` 环境变量，默认仍是 `127.0.0.1`。绑到非回环地址（推荐 Tailscale IP）时启动打印警告：没有鉴权，只应暴露在私网上。仍然只有一个真人；鉴权和多人以后另立 ADR。
