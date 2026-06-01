# Spec: 替换有道后台为自建后台

> 创建日期：2026-06-04 | 目标仓库：LobsterAI | 当前版本：2026.6.1
>
> 基于 BACKEND_API_SPEC.md（环节 3 产物）+ ARCHITECTURE_ANALYSIS.md + 参考建议书

---

## 1. 目标与范围

### 目标

将 LobsterAI 客户端从依赖**网易有道后台**（`lobsterai-server.youdao.com`）切换为依赖**自建后台**，
实现用户认证、配额管理、模型列表的完全自主可控。

### 范围（In Scope）

| # | 改造项 | 说明 |
|:---|:---|:---|
| 1 | 替换 Server API Base URL | `lobsterai-server.youdao.com` → 自建域名 |
| 2 | 替换认证方式 | OAuth Portal + deep link → 自建用户名密码登录 + JWT |
| 3 | 替换 Overmind 配置接口 | `api-overmind.youdao.com` 全部 → 自建或硬编码 fallback |
| 4 | 适配用户资料 / 配额 / 模型接口 | 保持客户端调用契约不变，后端实现自建 |
| 5 | 新增登录 UI（可选） | 如果不用系统浏览器 OAuth，需在客户端内嵌登录表单 |

### 本阶段不做（Out of Scope）

| # | 不做的具体事项 | 原因 |
|:---|:---|:---|
| 1 | **不开发管理后台 Web UI**（对话管理、订单、财务、营销看板等） | 本阶段只替换客户端依赖的 API，管理后台是独立的 Phase 2 工作 |
| 2 | **不实现媒体生成 API**（图像/视频生成任务提交、状态轮询、取消） | Phase 2 扩展功能，MVP 阶段不影响客户端核心路径 |
| 3 | **不实现 HTML 分享 API**（上传、更新、查询、删除分享页面） | Phase 2 扩展功能，当前标记为 testMode only |
| 4 | **不实现基于消费的计费/扣费系统**（token 计量 → 额度消耗实时扣减） | MVP 阶段用固定配额模式，计费引擎需单独设计 |
| 5 | **不实现邮件/短信通知系统**（绑定、验证码、消息推送） | 自建后台 MVP 可暂跳过通知模块 |
| 6 | **不修改 Electron 主进程启动时序**（`app.on('ready', ...)` 回调内部步骤编排） | 改不动核心 #8，启动顺序有隐式依赖，乱序会导致白屏或引擎静默失败 |
| 7 | **不修改 OpenClaw 引擎生命周期管理**（`openclawEngineManager.ts` 的 spawn/monitor/restart 逻辑） | 改不动核心 #7，引擎进程管理与后台替换无关 |
| 8 | **不迁移已有用户数据**（从有道后台迁移到自建后台） | 本阶段面向全新部署，数据迁移需单独设计 ETL 流程 |

---

## 2. 现状与动机

### 当前架构（依赖有道后台）

```
LobsterAI 客户端
  │
  ├── POST /api/auth/exchange ──────→ lobstera…er.youdao.com
  ├── POST /api/auth/refresh ────────→ lobstera…er.youdao.com
  ├── GET  /api/user/profile ────────→ lobstera…er.youdao.com
  ├── GET  /api/user/quota ──────────→ lobstera…er.youdao.com
  ├── GET  /api/models/available ────→ lobstera…er.youdao.com
  ├── GET  /openapi/.../login-url ───→ api-overmind.youdao.com
  └── GET  /openapi/.../update ──────→ api-overmind.youdao.com
```

### 问题

1. **认证依赖第三方 OAuth Portal**：用户必须通过有道 URS 系统登录，自建部署无法使用
2. **配额/模型数据不可控**：后台由有道运维，无法自定义配额策略或模型列表
3. **Overmind 配置下发不可控**：登录 URL、更新检测 URL 强行指向有道域名
4. **keyfrom 归因数据外泄**：每次 API 调用附带渠道标识和安装 UUID 发往有道服务器

### 改造后目标架构

```
LobsterAI 客户端
  │
  ├── POST /api/auth/login ──────────→ 自建后台 (JWT 签发)
  ├── POST /api/auth/refresh ────────→ 自建后台 (JWT 刷新)
  ├── GET  /api/user/profile ────────→ 自建后台 (用户资料)
  ├── GET  /api/user/quota ──────────→ 自建后台 (配额查询)
  ├── GET  /api/models/available ────→ 自建后台 (模型列表)
  └── (Overmind 全部走硬编码 fallback 或自建)
```

---

## 3. 改造策略

### 策略：最小侵入 — URL 替换 + 认证方式切换

核心思路：**客户端 API 契约不变，只改服务端地址和认证流程**。

| 改造点 | 策略 | 理由 |
|:---|:---|:---|
| Server Base URL | 修改两个 `endpoints.ts` 中的 `getServerApiBaseUrl()` 返回值 | 最小改动，所有 `fetchWithAuth()` 调用自动切换 |
| 认证方式 | OAuth deep link → 自建用户名密码登录（客户端内置表单或 CLI 输入） | `auth.ts:fetchLoginUrl()` → 直接返回自建 login 页面 |
| Overmind 配置 | 全部走 `catch` 分支 fallback → 修改 fallback 为自建值 | 不改 Overmind 请求逻辑，只改 fallback 常量 |
| keyfrom 归因 | 保留 body/query 注入逻辑不动，值改为空或自建标识 | `buildKeyfromPayload()` 的 `resolveCurrentKeyfrom()` 已有 `DefaultKeyfrom.Official` fallback |
| Token 存储 | **绝不动** `saveAuthTokens()` / `getAuthTokens()` 的 key 名和 SQLite 路径 | 改不动核心 #10 |
| IPC 频道 | **绝不动** `auth:*` IPC channel 注册名和后端 → 前端的事件名称 | 改不动核心 #5 |

---

## 4. 受影响文件清单

### 修改（7 个文件）

| # | 文件 | 行范围 | 修改类型 | 修改内容 |
|:---|:---|:---|:---|:---|
| 1 | `src/main/libs/endpoints.ts` | L28-33 | **修改** | `getServerApiBaseUrl()` 返回值从 `lobsterai-server.youdao.com` / `lobsterai-server.inner.youdao.com` 改为自建域名（如 `localhost:3000` 或 `api.my-lobster.com`）。删除 testMode 的条件分支 — 自建后台无 test/prod 区分。 |
| 2 | `src/renderer/services/endpoints.ts` | L12-49 | **修改** | 所有 Overmind URL（`update`、`update-manual`、`login-url`、`skill-store`、`kit-store`）改为自建端点或保留硬编码 fallback。Portal Base URL 改为自建前端页面地址。 |
| 3 | `src/renderer/services/auth.ts` | L86-100 | **修改** | `fetchLoginUrl()` 方法：删除 Overmind 动态获取登录 URL 的逻辑，改为直接返回自建登录页面 URL 或触发客户端内置登录表单。 |
| 4 | `src/main/main.ts` | L3973-3999 | **修改** | `auth:exchange` handler：当前接收 `{ authCode }` 调用 `/api/auth/exchange`。改为接收 `{ username, password }` 调用 `/api/auth/login`（自建后台签发 JWT）。响应格式保持 `{ code, data: { accessToken, refreshToken, user, quota } }` 。 |
| 5 | `src/main/main.ts` | L3047-3061 | **修改** | `refreshOnce()` 函数：refresh 端点 URL 自动跟随 `getServerApiBaseUrl()`，无需额外改动。确认 `/api/auth/refresh` 的 request body 格式不变（`{ refreshToken }`）。 |
| 6 | `src/main/main.ts` | L4012-4043 | **修改** | `auth:getUser` handler：profile 和 quota 端点自动跟随新 base URL，无需改 URL 拼接逻辑。确认响应格式保持不变。 |
| 7 | `src/main/main.ts` | L4134-4181 | **修改** | `auth:getModels` handler：模型列表端点自动跟随新 base URL。确认响应中的 `modelId`/`modelName`/`provider`/`apiFormat` 字段被自建后台返回。 |
| 8 | `src/renderer/store/slices/authSlice.ts` | L6-15 | **修改** | `UserProfile` 接口：当前 `yid` / `nickname` / `avatarUrl` 字段。如果自建后台返回不同的字段名（如 `id` 代替 `yid`），需适配映射。**建议保持字段名不变以最小化改动。** |
| 9 | `src/main/main.ts` | L3020-3026 | **可选修改** | `buildKeyfromPayload()`：当前注入 `firstKeyfrom` / `latestKeyfrom` / `uuid`。可保留不动（自建后台忽略这些字段），或简化为只发送 `uuid`。 |
| 10 | `src/main/main.ts` | L4082-4108 | **可选修改** | `auth:logout` handler：当前调用 `/api/auth/logout`。可保留（自建后台实现 logout 端点无效化 token），或改为仅清除本地 token 不调远端。 |

### 新建（0 个文件）

本阶段不新增文件。自建后台代码放在独立仓库，不在本 repo 内。

> **说明：** 如果没有自建后台独立仓库的计划，需要新建 `src/main/libs/` 下的自建后台适配层。但根据参考建议书，后台使用独立 NestJS 项目，故此处不新建。

### 删除（0 个文件）

本阶段不删除文件。所有 OAuth Portal 相关代码保留但走不到（`fetchLoginUrl()` 直接返回新 URL，不再调 Overmind 也不 fallback 到 Portal）。

---

## 5. 不动的核心（二次声明）

以下条目来自 `ARCHITECTURE_ANALYSIS.md` 环节 3「改不动的核心列表」。本次改造**可能擦边但绝不动**：

| # | 文件 | 为什么绝不动 | 本次改造擦边点 |
|:---|:---|:---|:---|
| 1 | `src/main/main.ts` L2945-2949 | Token 存储 key 名 `auth_tokens` 和 SQLite 路径。改名 → 所有已登录客户端需重新认证。 | 改造 #4（exchange → login）会写入 token，但存储逻辑**不动**。 |
| 2 | `src/main/libs/agentEngine/coworkEngineRouter.ts` L132-169 | 9 个 `runtime.on(...)` 事件绑定。删除/错序 → Agent 响应无法到达 UI。 | 本次不涉及引擎路由。 |
| 3 | `src/main/libs/openclawEngineManager.ts` 整体 | 引擎进程 spawn/monitor/restart 链路。 | 本次不涉及引擎管理。 |
| 4 | `src/main/main.ts` app.on('ready') 回调（L8772 行文件的启动区） | 启动时序有隐式依赖，乱序 → 白屏或功能静默失败。 | 本次不增删启动步骤。 |
| 5 | `src/shared/*/constants.ts` 中所有 `as const` IPC 频道名 | 改名 → 主进程与渲染进程 invoke 静默断开。 | `auth:*` 频道名保持 `auth:exchange` 等不变，只改 handler 内部逻辑。 |
| 6 | `src/main/preload.ts` 中 `electron.auth.*` 方法签名（L48-L68） | 改签名 → 渲染进程 `auth.ts` 调用失败。 | preload 暴露的 `login()` / `exchange()` / `getUser()` 签名保持不动。`login()` 内部改为接收 `username/password` 通过现有 `exchange` 通道传递，而非改 preload 签名。 |

---

## 6. 验收标准

| # | 验收项 | 验证方法 | 成功标志 |
|:---|:---|:---|:---|
| 1 | **自建后台启动成功** | `curl http://localhost:3000/api/auth/login -X POST -d '{"username":"test","password":"test"}'` | 返回 `{ code: 0, data: { accessToken: "...", refreshToken: "...", user: {...}, quota: {...} } }` |
| 2 | **客户端编译通过** | `cd LobsterAI && npm run build` | Vite 构建成功，0 个 TS 类型错误 |
| 3 | **客户端启动不报 server 连接错误** | `npm run electron:dev`，观察终端日志 | 无 `[Auth] exchange failed` 或 `fetch failed` 类错误 |
| 4 | **登录流程完** 整 | 在客户端登录界面输入用户名密码 → 点击登录 | Redux DevTools 显示 `auth/setLoggedIn` action，`isLoggedIn: true`，`user` 和 `quota` 非空 |
| 5 | **Cowork 对话可发送** | 登录后进入 Cowork 界面，输入消息发送 | 消息成功发送到 Agent 引擎，终端无 401/403 错误 |
| 6 | **模型列表正常加载** | 打开设置 → 模型选择器 | 显示自建后台返回的模型列表（非空） |
| 7 | **Token 刷新正常** | 等待 5 分钟（或手动将 accessToken 的 exp 设为过去）→ 发起新请求 | 终端日志出现 `[Auth] token refresh succeeded (reason: passive)`，请求正常完成 |
| 8 | **登出后登录态清除** | 点击登出按钮 | Redux DevTools 显示 `auth/setLoggedOut`，`isLoggedIn: false`，SQLite `auth_tokens` key 被清除 |

---

## 7. 风险与回滚

| # | 风险 | 怎么发现 | 怎么回滚 |
|:---|:---|:---|:---|
| 1 | **自建后台未就绪时客户端启动崩溃** | 客户端启动后终端出现 `fetch failed` / `ECONNREFUSED` 错误，Electron 窗口可能白屏 | 在 `src/main/main.ts` 的 `refreshOnce('startup')` 调用处增加 try-catch，捕获连接失败 → 跳过静默失败，允许离线模式启动。回滚：注释掉新 URL，恢复 `getServerApiBaseUrl()` 的有道域名 |
| 2 | **JWT 签名算法或 payload 格式不匹配** | 登录后 `auth:getUser` 返回 401，客户端进入无限刷新循环 | 检查自建后台 JWT 的 `exp` 字段为 Unix timestamp（秒），`sub` 包含用户标识。客户端在 L3069-3077 解析 `tokens.accessToken.split('.')[1]` 取 payload → 如果格式不对会静默失败进入 5 分钟主动刷新路径。回滚：后端与客户端对齐 JWT 格式 |
| 3 | **模型列表返回字段缺失导致 UI 崩溃** | 模型选择器列表为空或出现 undefined modelName | 客户端在 `auth.ts:216-235` `loadServerModels()` 中 mapping 字段：`modelId` → `id`，`modelName` → `name`，`apiFormat` → `serverApiFormat`。自建后台返回的字段名必须完全匹配。回滚：在 `loadServerModels()` 中加空值防御，或自建后台对齐字段名 |
| 4 | **quota 响应格式与 normalizeAuthQuota() 不兼容** | 配额显示为 0 或 "免费" 错误归类 | `authQuota.ts:54-103` 尝试 4 种 quota 格式 fallback。如果自建后台返回第 5 种格式，`normalizeAuthQuota()` 会 fallback 到 else 分支返回原始 raw 对象，可能导致 UI 显示异常。回滚：自建后台使用 4 种已支持格式之一（推荐 `freeCreditsTotal` 格式） |
| 5 | **Overmind fallback 触达新的硬编码 URL 但页面不存在** | 客户端点击"注册"/"忘记密码"/"充值" 链接时跳转到 404 | 这些 Portal URL 由 `endpoints.ts` 的 `getPortalLoginUrl()` / `getPortalPricingUrl()` 等方法生成。改为自建 URL 后需确保对应页面存在。回滚：暂时指向 `about:blank` 或简单的静态提示页 |

---

> **估计工作量：** 客户端改动 1 天（7 个文件、约 30 行修改），自建后台 MVP（4 接口 + 用户表 + JWT）3 天，联调 1 天。**合计 5 天。**
>
> 所有文件路径均为仓库根目录相对路径，行号基于当前版本 `main.ts`（8,772 行）。