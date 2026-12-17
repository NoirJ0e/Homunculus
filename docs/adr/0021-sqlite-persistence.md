# 21. 持久化换成 SQLite：一个库文件取代 JSON 目录

- 状态：Accepted
- 日期：2026-12-17
- 关系：**取代** [ADR-0012]「JSON 按 campaign 分目录」与 [ADR-0016] 卡库目录的落盘布局（不动它们的领域决策）；**放弃** [ADR-0004] / [ADR-0012] 里「目录日后用 git 包起来做 canonicity」的路——canonicity 将来用表建模；规则系统 id 的约定见 [ADR-0019] 第二次修订。

## 背景

现在所有持久数据都是 `data/` 下一个实体一个 JSON：`campaigns/<id>/{bible,meta,roster,exceptions,prep,scenario,ledger,pause}.json` + `souls/`、`sheets/`；`players/<id>/{profile.json, cards/<cardId>/{meta,soul,sheet}.json, writing/*.json}`；`devices/<hash>.json`；`scenarios/<id>/{book,vN}.json`；`rooms/<campaign>/<scene>.jsonl`（房间记录，追加写）。12 个 `File*` 适配器实现 `src/ports/` 的同步接口（房间的 `RoomStore` 在 `scene-hub.ts`），单文件写是「临时文件 + rename」原子的（#119）。

单文件够用，但已经露出这些问题：

- **一次操作写多个文件，没有事务**：卡库存卡连写 3 个文件，书改版先写 `vN.json` 再改 `book.json`；中途崩溃留下半套。
- **靠全量扫描查**：按 id 找写本任务要扫所有玩家目录；数一个玩家的设备要读每个设备文件；列书的版本会把每个 `vN.json`（含整本团本）解析一遍。
- **结构演进没有版本**：靠启动时跑的手写迁移（`migrateShelf`）和读时兼容旧字段。
- **房间记录无上限**：首次访问把整份 jsonl 读进内存。

数据量很小（本机 2.3MB），单进程、单用户、只监听本机（[ADR-0014]）。

## 决策

### 用 SQLite，一个库文件

`<dataDir>/homunculus.db`。驱动用 **better-sqlite3**（成熟、同步）；`node:sqlite` 零依赖但 Node 22 上仍是 experimental，留作升级 Node 后的备选，两者 API 接近，切换成本低。

**不选 Postgres**：所有存储接口都是同步的，异步驱动要把 10 余个接口连同 runtime 的调用方全改成 `Promise`；单用户、本机部署也用不上它。真要多进程或远程多人部署时再议。

**不上 ORM**：预编译 SQL，边界上用 zod / 已有的读时归一化（如 `readSheet`）校验。

### 接口不变，适配器换

每个 `File*` 换成同名接口的 `Sqlite*` 实现，签名不变、仍是同步的；业务层不动。`Memory*` 实现保留给测试和假后端，和 `Sqlite*` 共用一套接口测试（`:memory:` 库）。

### 表：文档表 + 索引列

深嵌套、按系统各异的结构（团本、账本、卡面、灵魂、`RefereeSnapshot`）整块存 JSON TEXT 列，不拆字段；只把要查、要关联的拆成列：

| 表 | 主键 / 索引列 | JSON 列 |
|---|---|---|
| `players` | `id` | profile |
| `devices` | `token_hash` → `player_id` | — |
| `cards` | `id`；`owner_id`、`system`、`created_at`、`supplements` | meta、soul、sheet |
| `books` | `id`；`owner_id`、`visibility`、`system`、`supplements`、`created_at` | book |
| `book_versions` | `(book_id, version)`；`updated_at` | scenario、report |
| `campaigns` | `id`；`owner_id`、`system`、`supplements` | setup、prep |
| `campaign_seats` | `(campaign_id, actor_id)` | roster entry、soul、sheet |
| `campaign_state` | `(campaign_id, kind)`，kind ∈ scenario / ledger / pause / exceptions | 内容 |
| `writing_jobs` | `id`；`owner_id`、`state`、`since` | job |
| `room_events` | `(room, id)` | event（可空：只记 id 的事件） |

`system` 存带版本的规则系统 id，`supplements` 存补充规则 id 的 JSON 数组（[ADR-0019] 第二次修订）。读卡仍过 `readSheet`，新旧格式的卡照样兼容。

### 连接与演进

- `journal_mode=WAL`、`foreign_keys=ON`、`busy_timeout`。
- 一次操作写多处（存卡、改版、入座）用 `db.transaction()`。
- 结构版本用 `PRAGMA user_version` + 一个按序执行的迁移数组；不再写读时兼容旧字段的分支（读时归一化卡面除外，那是规则系统的事）。

### 旧数据导入

启动时把旧 `data/` 的 JSON 一次性导进库，可重复执行（已导的跳过），导完把旧目录改名备份（`data/.pre-sqlite/`）。`migrateShelf` 并入导入后删除。claim-code 进 `players` 表。

### 不进库的

- **trace**（`traces/<campaign>/<run>.{jsonl,md}`）：给人看的流水账，继续写文件。

## 推进顺序

1. 建 `src/adapters/store/sqlite/`：连接、设置、迁移数组。
2. 按收益逐个接口加 `Sqlite*`：卡库与书架（需要事务）→ 写本任务与设备（全量扫描）→ 按团的那几样 → 房间记录（`since` 改查 `WHERE room=? AND id>?`，顺带解决无上限）。
3. 旧数据导入。
4. `main.ts` 换掉所有 `File*`，删 `layout.ts` 与 `File*` 适配器。

## 备选

- **保持 JSON 目录**：能直接 `cat` / 手改，但事务、查询、演进三个问题都只能继续手补。否决。
- **Postgres**：见上，异步改造代价大、运维负担，现阶段用不上。否决。
- **ORM（Drizzle 等）**：类型化 schema 与迁移有吸引力，但表少、大部分是 JSON 列，收益不抵依赖。暂不。

## 后果

- 多处写入有事务；按 owner / 状态 / 房间查询走索引。
- 没法再直接 `cat` 数据排查：用 `sqlite3` 命令行，或补一个 `scripts/db-dump.ts` 导出 JSON。
- 直接检查数据文件的测试（pause-store、shelf、prep-recovery、layering、room-store）要改成只断言接口结果。
- [ADR-0004] 的 git fork/merge 路线关闭；将来做 canonicity 时，分支用表建模（如 soul 加 branch 列），不靠目录。
- 多机：库文件可整个拷走，但不要放在同步盘上跑（WAL 的 `-wal` / `-shm` 文件会被拆开同步）。
