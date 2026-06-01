# LobsterAI 有道后台 API 接口文档

> 创建日期：2026-06-03 | 项目：LobsterAI | 版本：2026.6.1
>
> 本文档列出 LobsterAI 客户端与有道后台之间的**全部 HTTP API 接口**，
> 用于指导自建后台的开发工作。已排除本地 OpenClaw 网关的内部通信。

---

## 一、服务拓扑

```
┌──────────────────────────────┐
│  LobsterAI Electron App      │
│  (src/main/main.ts)          │
│  ↳ fetchWithAuth()           │
│  ↳ net.fetch() + Bearer token│
└────────────┬─────────────────┘
             │ HTTPS
    ┌────────┴────────────────────────┐
    │                                  │
    ▼                                  ▼
┌───────────────────────┐   ┌─────────────────────────┐
│ Server API Base       │   │ Overmind API            │
│ lobstera…er.youdao.com│   │ api-overmind.youdao.com │
│ (主要业务接口)          │   │ (配置下发 / 元数据)       │
└───────────────────────┘   └─────────────────────────┘
```

**Server Base URLs:**

| 环境 | URL | 触发条件 |
|:---|:---|:---|
| Production | `https://lobsterai-server.youdao.com` | 打包版本（`app.isPackaged = true`） |
| Test | `https://lobsterai-server.inner.youdao.com` | 开发模式下或 testMode 开启 |

> **依据：** `src/main/libs/endpoints.ts:28-33`

---

## 二、通用规范

### 2.1 认证方式

所有 Server API 使用 JWT Bearer Token：

```
Authorization: Bearer <accessToken>
```

- **accessToken 有效期：** 2 小时（JWT payload `exp` 字段）
- **refreshToken 有效期：** 30 天
- **存储位置：** SQLite `kv` 表 `auth_tokens` key

> **依据：** `src/main/main.ts` `saveAuthTokens()` / `getAuthTokens()` / `fetchWithAuth()`

### 2.2 刷新机制

| 触发方式 | 说明 |
|:---|:---|
| 被动刷新 | HTTP 401 → 用 refreshToken 调 `/api/auth/refresh` → 重试原请求 |
| 主动刷新 | JWT `exp` 距当前 < 5 分钟 → 后台静默刷新 |
| 启动恢复 | 读取 `auth_tokens` → 调 `refreshOnce('startup')` |

> **依据：** `src/main/main.ts` `refreshOnce()` 函数

### 2.3 Keyfrom 归属追踪

每个 API 请求自动附带 keyfrom 信息：

**Body 请求（POST/PUT）** 注入字段：
```json
{
  "firstKeyfrom": "official",
  "latestKeyfrom": "official",
  "uuid": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
}
```

**Query 请求（GET）** 追加 query params：
```
?firstKeyfrom=official&latestKeyfrom=official&uuid=xxx
```

- `firstKeyfrom`: 首次安装时的渠道标识
- `latestKeyfrom`: 当前渠道标识
- `uuid`: 设备安装 UUID（`crypto.randomUUID()` 生成，持久化于 SQLite `installation_uuid`）

> **依据：** `src/main/main.ts` `buildKeyfromPayload()` / `withKeyfromBody()` / `appendKeyfromQuery()`

### 2.4 统一响应格式

所有 Server API 返回统一 JSON 结构：

```typescript
{
  code: number;    // 0 = 成功，非 0 = 业务错误
  data?: T;        // 成功时的载荷
  message?: string; // 失败时的错误描述
}
```

错误码参考：

| code | 含义 | 客户端行为 |
|:---|:---|:---|
| `0` | 成功 | — |
| `401` | Token 无效/过期（HTTP 层面） | 触发被动刷新 |
| `40204` | 媒体生成配额耗尽 | 显示"配额不足"提示 |

> **依据：** `src/main/main.ts` exchange/refresh/getUser/getQuota 各 handler 的响应解析

### 2.5 Test Mode 开关

| 条件 | Test Mode |
|:---|:---|
| `NODE_ENV === 'development'` | 自动 `true` |
| `app.isPackaged === false` | 默认 `true`（可被 store 覆盖） |
| SQLite `app_config.app.testMode === true` | 显式 `true` |

所有 URL 均区分 test/prod。新建后台时可以忽略此开关，直接用生产模式实现。

> **依据：** `src/main/libs/endpoints.ts:6-14`

---

## 三、Auth 认证接口

### 3.1 登录流程总览

```
用户点击登录
  → GET Overmind /login-url (获取 Portal 页面 URL)
  → shell.openExternal(portalUrl) 打开系统浏览器
  → Portal 页面完成 URS 登录
  → 浏览器重定向到 lobsterai://auth/callback?code=xxx
  → Electron deep link 接收 code
  → POST /api/auth/exchange { authCode: code }
  → 获得 { accessToken, refreshToken, user, quota }
  → 持久化 token + 更新 Redux state
```

---

### 3.2 POST /api/auth/exchange

**用途：** 用一次性 authCode 换取 JWT 令牌和用户信息。

**Request:**
```http
POST /api/auth/exchange
Content-Type: application/json

{
  "authCode": "<portal-返回的-一次性-code>",
  "firstKeyfrom": "official",
  "latestKeyfrom": "official",
  "uuid": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
}
```

**Response (success):**
```json
{
  "code": 0,
  "data": {
    "accessToken": "eyJhbG...<jwt>",
    "refreshToken": "eyJhbG...<jwt>",
    "user": {
      "yid": "user_abc123",
      "nickname": "用户昵称",
      "avatarUrl": "https://...",
      "phone": null,
      "userId": "6"
    },
    "quota": {
      "planName": "免费",
      "subscriptionStatus": "free",
      "freeCreditsTotal": 100,
      "freeCreditsUsed": 0,
      "hasPaidCredits": false
    }
  }
}
```

**Response (failure):**
```json
{
  "code": -1,
  "message": "invalid auth code"
}
```

**User 对象字段：**

| 字段 | 类型 | 说明 |
|:---|:---|:---|
| `yid` | string | 用户唯一标识 |
| `nickname` | string | 昵称 |
| `avatarUrl` | string\|null | 头像 URL |
| `phone` | string\|null | 手机号（当前 exchange 接口可能为 null） |
| `userId` | string | 用户 ID（exchange 返回 string 类型） |

**Quota 对象字段（exchange 返回格式）：**

| 字段 | 类型 | 说明 |
|:---|:---|:---|
| `planName` | string | 套餐名 |
| `subscriptionStatus` | string | `"free"` 或 `"active"` |
| `freeCreditsTotal` | number | 免费额度总量 |
| `freeCreditsUsed` | number | 已使用免费额度 |
| `hasPaidCredits` | boolean | 是否有付费额度 |

> **依据：** `src/main/main.ts` `auth:exchange` handler（L1019-L1055）

---

### 3.3 POST /api/auth/refresh

**用途：** 用 refreshToken 换取新的 accessToken（滚动续期）。

**Request:**
```http
POST /api/auth/refresh
Content-Type: application/json

{
  "refreshToken": "<当前-refreshToken>",
  "firstKeyfrom": "official",
  "latestKeyfrom": "official",
  "uuid": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
}
```

**Response (success):**
```json
{
  "code": 0,
  "data": {
    "accessToken": "eyJhbG...<new-jwt>",
    "refreshToken": "eyJhbG...<new-jwt>"
  }
}
```

> **注：** `refreshToken` 字段为可选 — 如果后台不返回新的 refreshToken，客户端使用原有 refreshToken。

**Response (failure):**
```json
{
  "code": -1,
  "message": "refresh token expired"
}
```

> **依据：** `src/main/main.ts` `refreshOnce()` 函数（L796-L832）

---

### 3.4 POST /api/auth/logout

**用途：** 通知服务器登出（best-effort，失败不阻断客户端清 token）。

**Request:**
```http
POST /api/auth/logout
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "firstKeyfrom": "official",
  "latestKeyfrom": "official",
  "uuid": "xxx"
}
```

**客户端行为：** 无论请求成功与否，都会清除本地 token 并重置 Redux state。

> **依据：** `src/main/main.ts` `auth:logout` handler（L1118-L1138）

---

## 四、用户信息接口

### 4.1 GET /api/user/profile

**用途：** 获取当前用户完整资料。

**Request:**
```http
GET /api/user/profile
Authorization: Bearer <accessToken>
```

**Response (success):**
```json
{
  "code": 0,
  "data": {
    "id": 6,
    "yid": "user_abc123",
    "nickname": "用户昵称",
    "avatarUrl": "https://...",
    "status": 1
  }
}
```

**User profile 字段：**

| 字段 | 类型 | 说明 |
|:---|:---|:---|
| `id` | number | 用户 ID（profile 接口返回 number，与 exchange 的 `userId` string 对应） |
| `yid` | string | 用户唯一标识 |
| `nickname` | string | 昵称 |
| `avatarUrl` | string\|null | 头像 URL |
| `status` | number | 用户状态（1 = 正常） |

> **依据：** `src/main/main.ts` `auth:getUser` handler（L1057-L1088）

---

### 4.2 GET /api/user/quota

**用途：** 获取用户配额信息。

**Request:**
```http
GET /api/user/quota
Authorization: Bearer <accessToken>
```

**Response (success) — 免费用户：**
```json
{
  "code": 0,
  "data": {
    "planName": "免费",
    "subscriptionStatus": "free",
    "freeCreditsTotal": 100,
    "freeCreditsUsed": 25,
    "hasPaidCredits": false
  }
}
```

**Response (success) — 付费用户（可能格式不同）：**
```json
{
  "code": 0,
  "data": {
    "planName": "标准",
    "subscriptionStatus": "active",
    "monthlyCreditsLimit": 5000,
    "monthlyCreditsUsed": 320,
    "hasPaidCredits": true
  }
}
```

**Quota 字段兼容逻辑：** 客户端按优先级尝试多种格式：
1. `freeCreditsTotal`（免费用户）
2. `monthlyCreditsLimit`（包月用户）
3. `dailyCreditsLimit`（日结用户）
4. `creditsLimit`（通用格式）

> **依据：** `src/main/authQuota.ts:54-103` `normalizeAuthQuota()`

---

### 4.3 GET /api/user/profile-summary

**用途：** 获取用户信用额度明细（按来源分类）。

**Request:**
```http
GET /api/user/profile-summary?firstKeyfrom=official&latestKeyfrom=official&uuid=xxx
Authorization: Bearer <accessToken>
```

**Response (success):**
```json
{
  "code": 0,
  "data": {
    "id": 6,
    "nickname": "用户昵称",
    "avatarUrl": "https://...",
    "totalCreditsRemaining": 75,
    "creditItems": [
      {
        "type": "free",
        "label": "免费额度",
        "labelEn": "Free",
        "creditsRemaining": 50,
        "expiresAt": "2026-07-01T00:00:00Z"
      },
      {
        "type": "subscription",
        "label": "订阅额度",
        "labelEn": "Subscription",
        "creditsRemaining": 25,
        "expiresAt": null
      }
    ]
  }
}
```

| 字段 | 类型 | 说明 |
|:---|:---|:---|
| `creditItems[].type` | `"free"`\|`"subscription"`\|`"boost"` | 额度来源类型 |
| `creditItems[].label` | string | 中文标签 |
| `creditItems[].labelEn` | string | 英文标签 |
| `creditItems[].creditsRemaining` | number | 该来源剩余额度 |
| `creditItems[].expiresAt` | string\|null | 过期时间（ISO 8601） |

> **依据：** `src/main/main.ts` `auth:getProfileSummary` handler（L1103-L1116），
> `src/renderer/store/slices/authSlice.ts:24-32` `CreditItem` 接口

---

## 五、模型与提供方接口

### 5.1 GET /api/models/available

**用途：** 获取服务器端可用模型列表（服务端代付模型）。

**Request:**
```http
GET /api/models/available?firstKeyfrom=official&latestKeyfrom=official&uuid=xxx
Authorization: Bearer <accessToken>
```

**Response (success):**
```json
{
  "code": 0,
  "data": [
    {
      "modelId": "deepseek-chat",
      "modelName": "DeepSeek Chat",
      "provider": "deepseek",
      "apiFormat": "openai",
      "supportsImage": false,
      "supportsThinking": false,
      "contextWindow": 65536,
      "costMultiplier": 1.0,
      "description": "DeepSeek 基础对话模型",
      "accessible": true,
      "restrictionHint": null
    },
    {
      "modelId": "gpt-4o",
      "modelName": "GPT-4o",
      "provider": "openai",
      "apiFormat": "openai",
      "supportsImage": true,
      "supportsThinking": true,
      "contextWindow": 128000,
      "costMultiplier": 1.5,
      "accessible": true
    }
  ]
}
```

| 字段 | 类型 | 说明 |
|:---|:---|:---|
| `modelId` | string | 模型唯一标识 |
| `modelName` | string | 显示名称 |
| `provider` | string | 提供方（如 `openai`/`deepseek`/`anthropic`） |
| `apiFormat` | string | API 格式（`openai`/`anthropic`/`gemini`） |
| `supportsImage` | boolean | 是否支持图片输入 |
| `supportsThinking` | boolean | 是否支持思考链路 |
| `contextWindow` | number | 上下文窗口大小（tokens） |
| `costMultiplier` | number | 费用倍率 |
| `description` | string | 描述 |
| `accessible` | boolean | 用户是否有权访问 |
| `restrictionHint` | string\|null | 不可访问时的提示 |

> **注：** 返回的模型被标记为 `isServerModel: true`，通过服务端代付机制调用。与用户在本地配置的 BYOK 模型相互独立。

> **依据：** `src/main/main.ts` `auth:getModels` handler（L1152-L1193），
> `src/renderer/services/auth.ts:216-235` `loadServerModels()`

---

## 六、媒体生成接口

### 6.1 GET /api/media/{type}/models

**用途：** 获取可用的图像/视频生成模型列表。

`{type}` = `images` | `videos`

**Request:**
```http
GET /api/media/images/models
Authorization: Bearer <accessToken>
```

**Response (success):**
```json
{
  "code": 0,
  "data": [
    {
      "modelId": "dall-e-3",
      "modelName": "DALL-E 3",
      "description": "高精度图像生成"
    }
  ]
}
```

> **依据：** `src/main/main.ts` `media:getModels` handler（L1345-L1360）

---

### 6.2 POST /api/media/{type}/generate

**用途：** 提交图像/视频生成任务。

`{type}` = `images` | `videos`

**Request:**
```http
POST /api/media/images/generate
Authorization: Bearer <accessToken>
Content-Type: application/json

{
  "modelId": "dall-e-3",
  "prompt": "一只在太空漫步的龙虾",
  "params": { ... }
}
```

**Response (success):**
```json
{
  "code": 0,
  "data": {
    "taskId": "task_abc123",
    "status": "pending"
  }
}
```

**Response (quota exhausted):**
```json
{
  "code": 40204,
  "message": "Media generation quota exhausted"
}
```

> **依据：** `src/main/main.ts` cowork media generation 工具处理逻辑（L1246-L1318）

---

### 6.3 GET /api/media/{type}/tasks/{taskId}

**用途：** 查询生成任务状态。

**Response (success — processing):**
```json
{
  "code": 0,
  "data": {
    "taskId": "task_abc123",
    "status": "processing",
    "progress": 60
  }
}
```

**Response (success — completed with images):**
```json
{
  "code": 0,
  "data": {
    "taskId": "task_abc123",
    "status": "succeeded",
    "resultUrls": ["https://cdn.example.com/result_1.png"],
    "quotaRemaining": 45
  }
}
```

**Response (success — completed with video):**
```json
{
  "code": 0,
  "data": {
    "taskId": "task_vid123",
    "status": "succeeded",
    "resultUrls": ["https://cdn.example.com/result.mp4"],
    "quotaRemaining": 3
  }
}
```

| 字段 | 类型 | 说明 |
|:---|:---|:---|
| `status` | string | `"pending"`\|`"processing"`\|`"succeeded"`\|`"failed"` |
| `progress` | number | 进度百分比（0-100） |
| `resultUrls` | string[] | 生成结果 URL |
| `quotaRemaining` | number\|null | 剩余配额 |

> **依据：** `src/main/main.ts` media task polling 逻辑（L1320-L1343）

---

### 6.4 POST /api/media/videos/tasks/{taskId}/cancel

**用途：** 取消视频生成任务。

**Request:**
```http
POST /api/media/videos/tasks/{taskId}/cancel
Authorization: Bearer <accessToken>
```

**Response (success):**
```json
{
  "code": 0,
  "message": "task cancelled"
}
```

> **依据：** `src/main/main.ts` `cowork:media:cancel` handler（L1390-L1401）

---

## 七、HTML 分享接口

### 7.1 POST /api/html-shares

**用途：** 上传 HTML 文件作为可分享的页面。

**Request (multipart/form-data):**
```http
POST /api/html-shares
Authorization: Bearer <accessToken>
Content-Type: multipart/form-data

accessMode=public
title=我的作品
entryFile=index.html
sourceSha256=<sha256-hash>
archive=<@file.zip;type=application/zip>
[clientSourceKey=<optional>]
[sessionId=<optional>]
[artifactId=<optional>]
```

**Response (success):**
```json
{
  "code": 0,
  "data": {
    "shareId": "share_abc123",
    "url": "https://lobsterai-server.youdao.com/s/abc123/",
    "accessMode": "public",
    "shareCode": "1234",
    "status": "active",
    "updatedAt": "2026-06-03T10:00:00Z"
  }
}
```

> **依据：** `src/main/libs/htmlShare/htmlShareClient.ts` `uploadHtmlShare()`（L68-L108）

---

### 7.2 PUT /api/html-shares/{shareId}

**用途：** 更新已有分享的内容。

**Response (success):**
```json
{
  "code": 0,
  "data": {
    "shareId": "share_abc123",
    "url": "https://...",
    "updatedAt": "2026-06-03T11:00:00Z"
  }
}
```

> **依据：** `src/main/libs/htmlShare/htmlShareClient.ts` `updateHtmlShare()`

---

### 7.3 GET /api/html-shares/source

**用途：** 按来源查找已有分享。

**Request:**
```http
GET /api/html-shares/source?sourceType=htmlFile&clientSourceKey=xxx
Authorization: Bearer <accessToken>
```

> **依据：** `src/main/libs/htmlShare/htmlShareClient.ts` `getHtmlShareBySource()`

---

### 7.4 GET /api/html-shares/{shareId}

**用途：** 获取分享详情。

> **依据：** `src/main/main.ts` html-shares get handler

---

### 7.5 DELETE /api/html-shares/{shareId}

**用途：** 删除分享。

> **依据：** `src/main/main.ts` html-shares delete handler

---

## 八、Overmind 配置下发接口

这些接口**无需认证**（无 `Authorization` header），用于下发配置元数据和 Portal 页面 URL。

**Base URL:** `https://api-overmind.youdao.com`

### 8.1 GET /openapi/get/luna/hardware/lobsterai/{env}/update

**用途：** 检查应用更新。

**Path param:** `{env}` = `test` | `prod`

**Response:**
```json
{
  "code": 0,
  "data": {
    "version": "2026.6.1",
    "url": "https://download.youdao.com/...",
    "releaseNotes": "..."
  }
}
```

> **依据：** `src/renderer/services/endpoints.ts:12-13`

---

### 8.2 GET /openapi/get/luna/hardware/lobsterai/{env}/login-url

**用途：** 获取 Portal 登录页 URL（支持动态下发）。

**Response:**
```json
{
  "code": 0,
  "data": {
    "value": "https://c.youdao.com/dict/hardware/octopus/lobsterai-portal.html#/login"
  }
}
```

客户端行为：先尝试此 Overmind 接口；失败则 fallback 到硬编码的 Portal URL。

> **依据：** `src/renderer/services/auth.ts:86-100` `fetchLoginUrl()`，
> `src/renderer/services/endpoints.ts:37-40`

---

### 8.3 GET /openapi/get/luna/hardware/lobsterai/{env}/skill-store

**用途：** 获取技能商店数据。

> **依据：** `src/renderer/services/endpoints.ts:27-29`

---

### 8.4 GET /openapi/get/luna/hardware/lobsterai/{env}/kit-store

**用途：** 获取 Kit 商店数据。

> **依据：** `src/renderer/services/endpoints.ts:31-33`

---

### 8.5 GET /openapi/get/luna/hardware/lobsterai/{env}/mcp-marketplace

**用途：** 获取 MCP 市场数据。

> **依据：** `src/main/main.ts` MCP marketplace URL 引用

---

## 九、Portal 页面 URL（前端路由，非 API）

客户端通过 `shell.openExternal()` 打开系统浏览器访问这些 URL。

| 用途 | URL 模板 |
|:---|:---|
| 登录 | `{portalBase}/login` |
| 定价 | `{portalBase}/pricing` |
| 个人中心 | `{portalBase}/profile` |
| 充值 | `{portalBase}/` |
| 邀请 | `{portalBase}/invitation` |
| 任务详情 | `{portalBase}/profile/detail?tab=tasks` |

**Portal Base:**
- Production: `https://c.youdao.com/dict/hardware/octopus/lobsterai-portal.html#`
- Test: `https://c.youdao.com/dict/hardware/cowork/lobsterai-portal.html#`

> **依据：** `src/renderer/services/endpoints.ts:43-49`，
> `src/main/libs/endpoints.ts:47-52`

---

## 十、自建后台最小接口集

如果你要完全取代有道后台，**至少需要实现**以下接口：

### 必须实现（MUST — 无此接口客户端无法启动/登录）

| # | 接口 | 说明 |
|:---|:---|:---|
| 1 | `POST /api/auth/exchange` | 用 authCode 换 JWT token + 用户信息 |
| 2 | `POST /api/auth/refresh` | 用 refreshToken 换新 accessToken |
| 3 | `GET /api/user/profile` | 获取用户资料 |
| 4 | `GET /api/user/quota` | 获取用户配额 |

### 建议实现（SHOULD — 缺失会导致对应功能不可用）

| # | 接口 | 说明 |
|:---|:---|:---|
| 5 | `GET /api/models/available` | 服务端模型列表（无此接口时用户只能 BYOK） |
| 6 | `POST /api/auth/logout` | 服务端登出（可降级为客户端仅清本地 token） |

### 可选实现（MAY — 特定功能需要）

| # | 接口 | 说明 |
|:---|:---|:---|
| 7 | `GET /api/user/profile-summary` | 信用额度明细 |
| 8-12 | `/api/media/*` 系列 | 媒体生成（图像/视频） |
| 13-17 | `/api/html-shares/*` 系列 | HTML 页面分享 |
| 18-22 | Overmind `/openapi/*` 系列 | 更新检测/登录 URL/商店等配置下发 |

### JWT 设计建议

```json
// accessToken payload
{
  "sub": "user_abc123",
  "exp": 1717423200,    // 2小时
  "iat": 1717416000
}

// refreshToken payload
{
  "sub": "user_abc123",
  "exp": 1720015200,    // 30天
  "iat": 1717416000,
  "type": "refresh"
}
```

客户端在 JWT payload 中只需要 `exp` 字段（用于主动刷新计时），不需要额外字段。

---

## 十一、关键代码位置索引

| 功能 | 文件路径 |
|:---|:---|
| 服务端 URL 配置 | `src/main/libs/endpoints.ts` |
| 渲染进程 URL 配置 | `src/renderer/services/endpoints.ts` |
| Auth 流程（main） | `src/main/main.ts` (`auth:*` IPC handlers) |
| Auth 流程（renderer） | `src/renderer/services/auth.ts` |
| Token 存储 | `src/main/main.ts` `saveAuthTokens()` / `getAuthTokens()` |
| fetchWithAuth | `src/main/main.ts` `fetchWithAuth()` 函数 |
| Token 刷新逻辑 | `src/main/main.ts` `refreshOnce()` 函数 |
| Quota 标准化 | `src/main/authQuota.ts` `normalizeAuthQuota()` |
| Keyfrom 归因 | `src/main/libs/keyfromAttribution.ts` |
| 安装 UUID | `src/renderer/services/installationId.ts` |
| 用户/配额 Redux types | `src/renderer/store/slices/authSlice.ts` |
| Preload API 桥接 | `src/main/preload.ts` `auth` 命名空间 |
| HTML 分享客户端 | `src/main/libs/htmlShare/htmlShareClient.ts` |
| 启动缓存预热 | `src/main/libs/startupCacheWarmup.ts` |
| 媒体生成工具处理 | `src/main/main.ts` (cowork media generation section) |

---

> 文档依据 100% 来自仓库源代码，所有接口均有文件路径可追溯。