# LobsterAI 架构逆向分析

> 生成日期：2026-06-03 | 仓库：netease-youdao/LobsterAI | 版本：2026.6.1
>
> 基于环节 1（PROJECT_HEALTH_REPORT.md）+ 环节 2（MVP_RUNBOOK.md）+ 源码阅读

---

## 一、架构图（Mermaid）

```mermaid
graph TB
    subgraph "入口层 Entry Layer"
        A1["Electron Main Process<br/>src/main/main.ts<br/>窗口管理 + IPC Hub（188 通道）"]
        A2["Preload Bridge<br/>src/main/preload.ts<br/>contextBridge.exposeInMainWorld()"]
        A3["React Renderer<br/>src/renderer/main.tsx → App.tsx<br/>Redux + Tailwind + react-markdown"]
    end

    subgraph "业务层 Business Layer"
        B1["CoworkEngineRouter<br/>src/main/libs/agentEngine/coworkEngineRouter.ts<br/>引擎路由 + 事件转发（9 种流事件）"]
        B2["OpenClawRuntimeAdapter<br/>src/main/libs/agentEngine/openclawRuntimeAdapter.ts<br/>WebSocket → CoworkRuntime 适配（6,804 行）"]
        B3["Cowork Service（渲染进程）<br/>src/renderer/services/cowork.ts<br/>IPC 封装 + Redux 状态同步"]
        B4["ScheduledTask Engine<br/>src/scheduledTask/cronJobService.ts<br/>CRON 调度 → OpenClaw cron.* API"]
        B5["IM Gateway Manager<br/>src/main/im/imGatewayManager.ts<br/>微信/企微/钉钉/飞书/QQ/Telegram/Discord/POPO/NIM/Bee"]
    end

    subgraph "数据层 Data Layer"
        C1["SQLite Store<br/>src/main/sqliteStore.ts（26,317 行）<br/>kv / cowork_sessions / cowork_messages / cowork_config / agents / mcp_servers / user_memories / subagent_runs"]
        C2["Cowork Store<br/>src/main/coworkStore.ts（84,921 行）<br/>会话 CRUD + 消息分页 + 子代理追踪"]
    end

    subgraph "引擎适配层 Engine Adapter Layer"
        D1["CoworkRuntime Interface<br/>src/main/libs/agentEngine/types.ts<br/>14 methods + 9 events — 引擎无关契约"]
        D2["Config Sync<br/>src/main/libs/openclawConfigSync.ts<br/>LobsterAI config → OpenClaw gateway config"]
        D3["Engine Manager<br/>src/main/libs/openclawEngineManager.ts<br/>进程生命周期：install → start → monitor → restart（最多 5 次）"]
    end

    subgraph "外部依赖 External Dependencies"
        E1["OpenClaw Gateway<br/>localhost:18789（WebSocket）<br/>vendor/openclaw-runtime/current/"]
        E2["LLM Providers<br/>src/shared/providers/constants.ts<br/>19 providers：OpenAI/DeepSeek/Qwen/Anthropic/Gemini/..."]
        E3["IM Channels（OpenClaw Plugins）<br/>DingTalk/WeCom/Lark/WeChat/POPO/NIM/Bee/Email"]
        E4["OpenClaw Extensions<br/>openclaw-extensions/（3 个本地插件）<br/>ask-user-question / media-generation / mcp-bridge"]
    end

    subgraph "静态资源 Assets"
        F1["Skills<br/>SKILLs/（docx/xlsx/pptx/web-search/...）"]
        F2["Patches<br/>patches/（34 个 .patch 文件）"]
        F3["Docs<br/>docs/（架构图 + 更新日志）"]
    end

    A1 -->|"utilityProcess / spawn"| D3
    A1 -->|"ipcMain.handle()"| A2
    A2 -->|"window.electron.*"| A3
    A3 -->|"IPC invoke"| B3
    B3 -->|"CoworkIpcChannel"| B1
    B1 -->|"implements CoworkRuntime"| B2
    B1 -.->|"delegates cron.* API"| B4
    B1 -.->|"channel session routing"| B5
    B2 -->|"WebSocket JSON-RPC"| E1
    D1 -->|"type constraint"| B2
    D2 -->|"writes config YAML"| E1
    D3 -->|"spawns + manages"| E1
    E1 -->|"API calls"| E2
    E1 -->|"channel plugins"| E3
    E1 -.->|"extension protocol"| E4
    B1 -->|"session CRUD"| C2
    C2 -->|"better-sqlite3"| C1
    B5 -->|"message dispatch"| C2
    B4 -->|"task run tracking"| C1
```

**图例：**
- **实线箭头** = 直接调用/依赖
- **虚线箭头** = 间接/代理关系
- 所有节点标注了**实际文件夹路径**

---

## 二、模块边界表

| 文件夹 | 职责 | 关键文件 | 对外暴露的接口 | 内部依赖 | 外部依赖 |
|:---|:---|:---|:---|:---|:---|
| `src/main/` | Electron 主进程：窗口管理、IPC 中枢（188 通道）、SQLite 存储、Agent 引擎生命周期、IM 网关管理 | `main.ts`、`preload.ts`、`sqliteStore.ts`（26K 行）、`coworkStore.ts`（85K 行）、`skillManager.ts` | `contextBridge` API（`window.electron.*`）→ 渲染进程 | `src/common/`、`src/shared/`、`src/scheduledTask/` | `electron`、`better-sqlite3`、`electron-log` |
| `src/renderer/` | React 18 渲染进程：UI 组件、Redux Store、服务层、Artifact 渲染系统 | `App.tsx`、`main.tsx`、`store/slices/coworkSlice.ts`、`services/cowork.ts`、`services/api.ts` | 无（仅消费 IPC，不对外暴露接口） | `src/common/`、`src/shared/`、`@reduxjs/toolkit` | `react`、`react-markdown`、`mermaid`、`tailwindcss`、`katex` |
| `src/common/` | 跨进程共享模块：错误分类、系统消息类型、OpenClaw Session 补丁类型、会话标题生成 | `coworkErrorClassify.ts`、`coworkSystemMessages.ts`、`openclawSession.ts`、`sessionTitle.ts` | TypeScript 类型 + 工具函数 → `src/main/` + `src/renderer/` 双向消费 | — | 无外部依赖 |
| `src/shared/` | 共享类型定义 + 常量注册表：Provider 定义、IPC 频道名、Kit/Agent/Browser 配置类型 | `providers/constants.ts`（19 个 LLM Provider）、`cowork/constants.ts`、`agent/constants.ts`、`platform/` | `as const` 对象 + 派生类型 → 主进程 + 渲染进程双向消费 | — | 无外部依赖 |
| `src/scheduledTask/` | 定时任务模块：CRON 解析、任务调度、交付路由、数据迁移 | `cronJobService.ts`、`constants.ts`（ScheduleKind/PayloadKind/DeliveryMode/OriginKind 等）、`migrate.ts`、`types.ts` | `CronJobService` → OpenClaw `cron.*` API；IPC 频道 → 渲染进程设置面板 | `src/main/libs/openclawChannelSessionSync.ts` | `cron-parser`、`cronstrue` |
| `src/ipcHandlers/` | IPC 处理器模块：将 `ipcMain.handle()` 逻辑拆分到独立模块 | `scheduledTask.ts`、`nimQrLogin.ts` | IPC handler 注册函数 → `src/main/main.ts` 导入并调用 | `src/main/` | `electron` |
| `src/openclawSession/` | OpenClaw 会话策略模块：会话 key 管理、策略常量和存储 | `constants.ts`、`store.ts` | `OpenClawSessionIpc` 频道 → 渲染进程 | `src/main/coworkStore.ts` | — |
| `src/openclawSessionPolicy/` | OpenClaw 会话保活策略：心跳间隔、超时、清理规则 | `constants.ts`、`store.ts` | `OpenClawSessionPolicyIpc` → 渲染进程设置面板 | `src/main/` | — |
| `src/skills/` | 技能安全扫描：Prompt 注入审计、安全规则检测 | `skillSecurityScanner.ts`、`skillSecurityRules.ts`、`skillSecurityTypes.ts` | 安全扫描结果 → SkillManager | `src/main/skillManager.ts` | — |
| `SKILLs/` | 技能扩展定义：Office 文档生成、Web 搜索、视频生成、邮件 | `docx/`、`xlsx/`、`pptx/`、`web-search/`、`imap-smtp-email/` | OpenClaw Skill 规范 → OpenClaw 引擎 | — | OpenClaw runtime（执行宿主） |
| `openclaw-extensions/` | OpenClaw 本地扩展插件：用户提问 UI、媒体生成桥、MCP 协议桥 | `ask-user-question/`、`lobster-media-generation/`、`mcp-bridge/` | OpenClaw Extension 协议 → OpenClaw Gateway | — | OpenClaw Gateway API |
| `scripts/` | 构建/打包/安装脚本：OpenClaw 引擎构建流水线（15 个脚本）、Git 准备、Python 运行时、图标生成 | `run-build-openclaw-runtime.cjs`、`apply-openclaw-patches.cjs`、`ensure-openclaw-version.cjs` | `npm run` 命令 → 开发者 CLI | — | `go`、`git`、`bash`、`7zip` |
| `patches/` | OpenClaw 上游补丁：bug 修复 + 功能增强（34 个 .patch） | `openclaw-cron-skip-missed-jobs.patch` 等 | `apply-openclaw-patches.cjs` 在构建时自动应用 | — | OpenClaw 源码 |
| `docs/` | 架构文档 + 更新日志（9 个文件） | `architecture_v2_en.png`、`2026-05-26-*.md` | — | — | — |
| `tests/` | 测试辅助工具：大数据库生成脚本 | `sqlite-backup/generate-large-db.cjs` | — | — | — |
| `resources/` | 应用图标 + 平台资源（Windows .ico、macOS .icns） | 图标文件 | Electron Builder → 打包产物 | — | — |
| `public/` | 静态资源（logo） | `logo.png` | Vite → 渲染进程 | — | — |
| `.github/` | CI/CD 工作流 | GitHub Actions 配置 | — | — | GitHub Actions |
| `.husky/` | Git hooks（commitlint + lint-staged） | `pre-commit` | — | — | `husky`、`lint-staged` |

**依据：**
- 目录结构扫描（`Get-ChildItem src -Depth 1`、各子目录文件列表）
- `src/main/main.ts` IPC handler 统计（188 个 `ipcMain.handle()`）
- `src/main/sqliteStore.ts` 表定义（11 个 `CREATE TABLE`）
- `src/shared/providers/constants.ts` Provider 注册表（19 个 Provider）

---

## 三、改不动的核心列表

### 1. IPC 桥接契约

- **文件：** `src/main/preload.ts:27-80`
- **为什么不能动：** `contextBridge.exposeInMainWorld('electron', {...})` 定义了渲染进程与主进程之间的所有合法通信入口。修改任何方法签名（增删参数、改名），所有对应的 `window.electron.*` 调用方（遍布 `src/renderer/` 数百处）全部静默失效——Electron 的 contextBridge 不会报编译错误。
- **非动不可时：** 需同步修改 `preload.ts` 暴露签名 + `main.ts` 中对应 `ipcMain.handle()` 处理器 + 所有渲染进程调用点。建议 grep `window.electron.` 统计所有使用方后再改。

### 2. CoworkRuntime 接口契约

- **文件：** `src/main/libs/agentEngine/types.ts:86-119`
- **为什么不能动：** 这是引擎无关抽象层的唯一契约。`CoworkEngineRouter`、`OpenClawRuntimeAdapter`、渲染进程的 `coworkService` 三方都依赖此接口。删除或修改事件/方法签名会导致路由层编译失败 + 流事件无法到达 UI。
- **非动不可时：** 需同步修改 `CoworkEngineRouter.bindRuntimeEvents()`（9 个事件绑定）、`OpenClawRuntimeAdapter` 实现、`coworkService` 消费端。建议新增可选方法（`?`）而非修改已有签名。

### 3. 数据库表定义

- **文件：** `src/main/sqliteStore.ts:67-164`
- **为什么不能动：** 11 个 `CREATE TABLE IF NOT EXISTS` 定义了所有持久化数据的 schema。`coworkStore.ts`（85K 行）的 CRUD 操作、`migrate.ts` 的迁移逻辑都依赖这些表结构。改列名/类型/约束 → 已有用户数据损坏或查询崩溃。
- **非动不可时：** 写迁移脚本（参照 `src/scheduledTask/migrate.ts` 模式），追加新列/新表而非修改已有列，并在 `initializeTables()` 中执行。

### 4. Provider 注册表常量

- **文件：** `src/shared/providers/constants.ts:17-55`
- **为什么不能动：** `ProviderName` / `OpenClawProviderId` 是 19 个 LLM 提供商的唯一标识源。`openclawConfigSync.ts` 用它映射 API key → OpenClaw provider ID，UI 设置面板用它渲染提供商列表。删除或改名一个常量 → 对应提供商配置静默丢失 + 所有用户需重新配置。
- **非动不可时：** 新增 Provider 按文件注释的三步流程（ProviderName → OpenClawProviderId → PROVIDER_DEFINITIONS），不删不改已有条目。

### 5. IPC 频道名常量

- **文件：** `src/shared/cowork/constants.ts`（CoworkIpcChannel）、`src/scheduledTask/constants.ts`（IpcChannel）、`src/shared/agent/constants.ts`（AgentIpcChannel）等
- **为什么不能动：** IPC 频道名是 `ipcMain.handle('cowork:session:start', ...)` 和 `ipcRenderer.invoke('cowork:session:start', ...)` 之间的唯一匹配键。这些常量遵循 AGENTS.md 的 "String Literal Constants" 规范——所有频道名定义在 `as const` 对象中。改名 → 主进程 handler 与渲染进程 invoke 静默断开。
- **非动不可时：** 全局搜索替换频道常量引用（主进程 `main.ts` + 渲染进程 `services/` + `preload.ts`），确保两端完全一致。

### 6. CoworkEngineRouter 事件绑定

- **文件：** `src/main/libs/agentEngine/coworkEngineRouter.ts:132-169`（`bindRuntimeEvents` 方法）
- **为什么不能动：** 9 个 `runtime.on(...)` 绑定将引擎的 WebSocket 流事件转发给渲染进程。每个绑定内做了 `sessionEngine.set()` / `requestEngine.set()` 状态追踪。删除/错序/漏绑一个事件 → 对应流类型（message/permission/error/complete 等）无法到达 UI，用户看不到 Agent 响应。
- **非动不可时：** 新增引擎时在 constructor 中调用 `bindRuntimeEvents('new-engine', newRuntime)` 而非修改现有 OpenClaw 绑定。

### 7. 引擎进程生命周期管理

- **文件：** `src/main/libs/openclawEngineManager.ts`（启动/重启/端口扫描/健康检查/崩溃恢复）
- **为什么不能动：** `startGateway()` 方法串联了二进制发现（dev `vendor/` vs prod `Resources/cfmind`）→ 端口分配（18789 起扫描）→ 进程 spawn（Win `utilityProcess` vs 其他平台 `child_process`）→ 启动超时（300s）→ 崩溃重试（最多 5 次）→ 日志轮转。改动任何一环可能导致引擎无法启动或反复崩溃。
- **非动不可时：** 新增引擎应写独立的 Manager 类（如 `FooAgentManager`），在 `main.ts` 的 `bootstrapOpenClawEngine` 旁新增对应的 bootstrap 函数，不修改 OpenClaw 的 lifecycle 逻辑。

### 8. 主进程启动时序

- **文件：** `src/main/main.ts:1163`（`app.on('ready', ...)`）
- **为什么不能动：** `app.on('ready')` 回调内依次初始化：窗口创建 → OpenClaw 引擎 bootstrap → IM 网关 → 定时任务迁移 → IPC handler 注册 → 系统托盘。这个顺序有隐式依赖（如 IPC handler 必须在 preload 加载前注册，引擎必须在线才能处理 cron 迁移）。打乱顺序 → 启动白屏或功能静默失败。
- **非动不可时：** 新增初始化步骤追加到回调末尾，不插入已有步骤之间。如需前置，用 `await` 显式声明依赖关系。

### 9. 定时任务迁移逻辑

- **文件：** `src/scheduledTask/migrate.ts`
- **为什么不能动：** 负责将旧版本定时任务数据格式迁移到当前 OpenClaw 引擎格式（`migrateScheduledTasksToOpenclaw` / `migrateScheduledTaskRunsToOpenclaw`）。迁移失败 → 用户所有定时任务（每日摘要、报告生成等）静默丢失。
- **非动不可时：** 写新的迁移函数，保留旧迁移逻辑（幂等性保证），新增版本号检查避免重复迁移。

### 10. 鉴权 Token 存储与刷新

- **文件：** `src/main/sqliteStore.ts`（`auth_tokens` key）、`src/renderer/services/api.ts`（`fetchWithAuth` / token refresh）
- **为什么不能动：** Token 存储使用 SQLite `kv` 表 + `auth_tokens` key，刷新逻辑使用 `refreshToken` → `POST /api/auth/refresh` 模式。修改存储 key 名或 refresh 协议 → 所有已登录用户被迫重新认证。
- **非动不可时：** 新增 auth provider 时扩展 `kv` 表新增 key，不改现有 `auth_tokens` 键名和 refresh 端点契约。
