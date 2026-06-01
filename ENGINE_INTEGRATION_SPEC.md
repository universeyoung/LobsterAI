# OpenClaw Engine Integration Spec

> 项目：LobsterAI | 版本：2026.6.1 | 生成日期：2026-06-03
>
> 本文档分析 LobsterAI 为接入 OpenClaw 引擎所做的工作，梳理各层抽象边界，
> 为将来接入其他开源 Agent 引擎提供参考。

---

## 一、Proposal

### What & Why

LobsterAI 的核心能力依赖一个外部 Agent 引擎来执行 AI 任务（代码执行、工具调用、
文件操作等）。项目选择了 OpenClaw 作为引擎，但架构上预留了引擎切换能力。

本 spec 梳理 LobsterAI 与 OpenClaw 之间的**所有集成点**，抽象出通用接口层与
引擎特定层的边界，使后续引擎替换工作有清晰的可参照清单。

### Scope

- **In scope:** 代码层面的集成接口、构建管道、配置同步、IPC 通信、补丁系统
- **Out of scope:** OpenClaw 引擎内部实现、UI 层实现细节、非引擎相关的业务逻辑

---

## 二、Specs

### Requirement 1: Engine-Agnostic Runtime Contract

LobsterAI SHALL define an abstract engine interface (`CoworkRuntime`) that
decouples the UI layer from any specific engine implementation.

#### Scenario: New engine implements the contract
- GIVEN a developer wants to integrate engine "FooAgent"
- WHEN they implement the `CoworkRuntime` interface
- THEN the UI layer works without modification

**Contract location:** `src/main/libs/agentEngine/types.ts`

```typescript
// The CoworkRuntime interface — the single contract any engine must fulfill
export interface CoworkRuntime {
  // --- Events (engine → UI via EventEmitter) ---
  on('message',         (sessionId, message, beforeMessageId?) => void);
  on('messageUpdate',   (sessionId, messageId, content, metadata?) => void);
  on('sessionStatus',   (sessionId, status) => void);
  on('contextUsageUpdate', (sessionId, usage) => void);
  on('contextMaintenance', (sessionId, active) => void);
  on('permissionRequest', (sessionId, request) => void);
  on('complete',        (sessionId, claudeSessionId) => void);
  on('error',           (sessionId, error) => void);
  on('sessionStopped',  (sessionId) => void);

  // --- Methods (UI → engine) ---
  startSession(sessionId, prompt, options?): Promise<void>;
  continueSession(sessionId, prompt, options?): Promise<void>;
  stopSession(sessionId): void;
  stopAllSessions(): void;
  respondToPermission(requestId, result): void;
  isSessionActive(sessionId): boolean;
  getSessionConfirmationMode(sessionId): 'modal' | 'text' | null;

  // --- Optional methods ---
  patchSession?(sessionId, patch): Promise<void>;
  getContextUsage?(sessionId): Promise<CoworkContextUsage | null>;
  compactContext?(sessionId): Promise<{compacted, reason?, usage?}>;
  getForkCompactionSummary?(sessionId, beforeCreatedAt?): Promise<...>;
  deleteSubagentSession?(parentSessionId, runId): Promise<boolean>;
  onSessionDeleted?(sessionId): void;
}
```

**依据：** `src/main/libs/agentEngine/types.ts:86-119`

---

### Requirement 2: Engine Router (Adapter Pattern)

LobsterAI SHALL use a `CoworkEngineRouter` that wraps a single `CoworkRuntime`
implementation and manages session-to-engine mapping. The router acts as a
facade — the rest of the application only talks to the router, never directly
to an engine adapter.

#### Scenario: Router dispatches session to correct engine
- GIVEN a cowork session is in progress
- WHEN the engine type is configured as "openclaw"
- THEN the router delegates all calls to `OpenClawRuntimeAdapter`

**Router location:** `src/main/libs/agentEngine/coworkEngineRouter.ts`

```typescript
// Constructor takes ONE runtime + an engine resolver function
constructor(deps: RouterDeps) {
  this.runtime = deps.openclawRuntime;        // ← swap point
  this.bindRuntimeEvents('openclaw', deps.openclawRuntime); // ← tag name
}

// Adding a second engine requires:
// 1. Pass it as a second dependency
// 2. Bind its events with a different tag
// 3. Route sessionEngine map by engine type in startSession/continueSession
```

**引擎类型定义：** `src/main/libs/agentEngine/types.ts:7`
```typescript
export type CoworkAgentEngine = 'openclaw';
//                              ^^^^^^^^^  add | 'foo-agent' here
```

**依据：** `src/main/libs/agentEngine/coworkEngineRouter.ts:22-30`, `types.ts:7`

---

### Requirement 3: OpenClaw Runtime Adapter

LobsterAI SHALL implement `CoworkRuntime` for OpenClaw in a dedicated adapter
class that handles all engine-specific protocol details.

**Adapter location:** `src/main/libs/agentEngine/openclawRuntimeAdapter.ts`

**Complexity:** ~6,804 lines

**Key responsibilities:**

| Responsibility | Lines (approx) | Description |
|:---|:---|:---|
| Gateway WebSocket client | ~400 | Connect, auth, reconnect to OpenClaw gateway |
| Stream event parsing | ~800 | Parse `chat.*` and `agent.*` WebSocket events |
| Permission handling | ~300 | Transform OpenClaw permission model → UI model |
| Session lifecycle | ~500 | start/continue/stop session via gateway API |
| History sync | ~600 | Extract conversation history from gateway |
| Context compaction | ~400 | Trigger and handle context window compaction |
| Subagent tracking | ~300 | Track child agent runs in a session |
| Message transformation | ~500 | Convert gateway messages → CoworkMessage format |
| Media generation | ~400 | Handle image/video generation flows |
| Bridge messages | ~200 | Forward condensed context between forked sessions |

**依据：** `src/main/libs/agentEngine/openclawRuntimeAdapter.ts` (全文件 6,804 行)

---

### Requirement 4: Engine Lifecycle Manager

LobsterAI SHALL manage the engine process lifecycle through a dedicated manager
class that handles binary location, process spawning, health monitoring, and
graceful restart.

**Manager location:** `src/main/libs/openclawEngineManager.ts`

**Engine state machine:**
```
not_installed → installing → ready → starting → running
                                              ↘ error (retryable)
```

**Binary discovery:**
```
开发环境: vendor/openclaw-runtime/current/
生产环境: Resources/cfmind/
```

**Process spawning:**
- Windows: `electron.utilityProcess` (better performance for ESM bundles)
- macOS/Linux: `child_process.spawn`

**Health management:**
- Default gateway port: 18789
- Boot timeout: 300s
- Max restart attempts: 5 (delays: 3s, 5s, 10s, 20s, 30s)
- Token-based authentication (auto-generated)

**Gateway ready timeout:** 60s (accounts for model-pricing bootstrap + plugin loading)

**依据：** `src/main/libs/openclawEngineManager.ts:45-56` (phase type),
`:66-68` (port/timeout constants), `candidateRoots` (binary discovery)

---

### Requirement 5: Config Synchronization

LobsterAI SHALL translate its own cowork configuration model into the engine's
native config format and write it to the engine's config directory before every
session start.

**Sync location:** `src/main/libs/openclawConfigSync.ts`

**Mapped config categories:**

| LobsterAI Config | OpenClaw Config | Description |
|:---|:---|:---|
| Provider API keys | `providers.*.apiKey` | LLM provider credentials |
| Model selections | `models.*` | Default model + per-agent overrides |
| Agent profiles | `agents.*` | System prompts, tool permissions |
| IM channels | `channels.*` | WeChat/WeCom/DingTalk/Feishu/QQ/Telegram/Discord/POPO/NIM/Bee/Email |
| Execution mode | `sandbox.mode` | local / sandbox / auto |
| Memory files | `bootstrap.*` | MEMORY.md, USER.md, SOUL.md |
| System proxy | `proxy.*` | HTTP/HTTPS proxy settings |
| Scheduled tasks | `cron.*` | Task schedule + delivery config |
| Browser config | `browser.*` | Headless/headed, proxy, hostname policy |
| Kits/Skills | `kits.*`, `skills.*` | Enabled extensions |

**Trigger:** Called before each `startSession` / `continueSession` to ensure
the engine has fresh config.

**依据：** `src/main/libs/openclawConfigSync.ts:1-80` (imports reveal all config categories)

---

### Requirement 6: Build & Install Pipeline

LobsterAI SHALL automate the engine's acquisition, compilation, and packaging
through a series of scripts orchestrated by npm scripts in `package.json`.

**Pipeline location:** `scripts/` (15 OpenClaw-specific scripts)

**Full pipeline (`npm run openclaw:runtime:host` → `openclaw:runtime:win-x64`):**

| Step | Script | Description |
|:---|:---|:---|
| 1. Ensure | `ensure-openclaw-version.cjs` | Clone OpenClaw repo, checkout pinned version |
| 2. Patch | `apply-openclaw-patches.cjs` | Apply 34 patch files to OpenClaw source |
| 3. Build | `run-build-openclaw-runtime.cjs` | Call `build-openclaw-runtime.sh` via Git Bash |
| 4. Sync | `sync-openclaw-runtime-current.cjs` | Create `current → win-x64` symlink |
| 5. Bundle | `bundle-openclaw-gateway.cjs` | Package into `gateway.asar` |
| 6. Plugins | `ensure-openclaw-plugins.cjs` | Install IM plugins (WeChat, WeCom, etc.) |
| 7. Extensions | `sync-local-openclaw-extensions.cjs` | Sync local extension plugins |
| 8. Precompile | `precompile-openclaw-extensions.cjs` | Precompile extension ESM |
| 9. Channel Deps | `install-openclaw-channel-deps.cjs` | Install channel-specific npm deps |
| 10. Prune | `prune-openclaw-runtime.cjs` | Remove devDependencies from runtime |

**Version pinning:** `package.json:10-13`
```json
"openclaw": {
  "version": "v2026.4.14",
  "repo": "https://github.com/openclaw/openclaw.git"
}
```

**依据：**
- `package.json` `scripts` section (`openclaw:runtime:*` entries)
- `scripts/` directory listing (15 files matching `*openclaw*`)

---

### Requirement 7: Patch System

LobsterAI SHALL maintain a set of patch files against specific OpenClaw versions
to fix bugs and add features not yet available upstream.

**Patch location:** `patches/` (34 `.patch` files)

**Patch categories:**

| Category | Count | Examples |
|:---|:---|:---|
| Cron / scheduled tasks | 4 | `openclaw-cron-skip-missed-jobs.patch`, `openclaw-cron-reminder-prompt.patch` |
| Browser tools | 2 | `openclaw-browser-blocked-hostnames.patch`, `openclaw-browser-duplicate-launch.patch` |
| Model support | 4 | `openclaw-deepseek-v4-thinking-mode.patch`, `openclaw-qwen-vision-catalog-fallback.patch` |
| MCP integration | 2 | `openclaw-mcp-shared-runtime.patch`, `openclaw-mcp-stdio-process-tree-kill.patch` |
| IM channels | 2 | `openclaw-im-bound-agent-run-cwd.patch`, `openclaw-wecom-exec-deny.patch` |
| Gateway infra | 6 | `openclaw-gateway-entry.patch`, `openclaw-gateway-startup-profiler.patch` |
| Build system | 2 | `openclaw-build-all-win32-shell.patch`, `openclaw-facade-runtime-static-import.patch` |
| Bug fixes | 12 | `openclaw-empty-sse-data.patch`, `openclaw-widen-incomplete-turn-retry-guard.patch` |

**Patch application:** `scripts/apply-openclaw-patches.cjs`
- Resets OpenClaw source to clean state before applying
- Applies only patches matching the current version
- Skips already-applied patches

**依据：**
- `patches/` directory (44 patch files total, 34 unique by name after dedup)
- `scripts/apply-openclaw-patches.cjs`
- MVP runbook output: "Applied: 24, Skipped (already applied): 0"

---

### Requirement 8: Plugin / Extension System

LobsterAI SHALL extend the engine's capabilities through a plugin system that
includes both local extensions and third-party IM channel plugins.

**Local extensions:** `openclaw-extensions/`

| Extension | Purpose |
|:---|:---|
| `ask-user-question` | Render permission requests in LobsterAI UI instead of CLI |
| `lobster-media-generation` | Hook media generation into LobsterAI's media pipeline |
| `mcp-bridge` | Bridge MCP protocol between engine and LobsterAI's MCP server |

Each extension follows OpenClaw's plugin spec (`openclaw.plugin.json` + `package.json`).

**IM channel plugins** (`package.json` `openclaw.plugins`):

| Plugin | Provider |
|:---|:---|
| `dingtalk-connector` | DingTalk |
| `openclaw-lark` | Feishu/Lark |
| `wecom-openclaw-plugin` | WeCom |
| `openclaw-weixin` | WeChat |
| `moltbot-popo` | POPO (NetEase internal) |
| `openclaw-nim-channel` | NetEase IM |
| `openclaw-netease-bee` | NetEase Bee |
| `clawemail-email` | Email |

**依据：**
- `openclaw-extensions/` directory
- `package.json:14-62` `openclaw.plugins` array

---

### Requirement 9: IPC Communication Bridge

LobsterAI SHALL bridge engine events to the Electron renderer process through
typed IPC channels, maintaining strict process isolation.

**Engine lifecycle IPC** (`openclaw:engine:*`):

| Channel | Direction | Purpose |
|:---|:---|:---|
| `openclaw:engine:getStatus` | renderer → main | Query engine phase/version |
| `openclaw:engine:install` | renderer → main | Trigger engine installation |
| `openclaw:engine:retryInstall` | renderer → main | Retry failed install |
| `openclaw:engine:restartGateway` | renderer → main | Manual gateway restart |
| `openclaw:engine:onProgress` | main → renderer | Engine status push updates |

**Session IPC** (`cowork:*`):

| Channel | Purpose |
|:---|:---|
| `cowork:session:start` | Start new cowork session |
| `cowork:session:continue` | Continue existing session |
| `cowork:session:stop` | Stop running session |
| `cowork:session:delete` | Delete session + messages |
| `cowork:permission:respond` | Approve/deny tool permission |
| `cowork:config:get/set` | Read/write cowork config |
| `cowork:memory:*` | CRUD for memory entries |
| `cowork:bootstrap:*` | Read/write bootstrap files |
| `cowork:stream:*` | Streaming events (message, update, status, error, complete) |

**Stream event forwarding** (`src/main/main.ts`):
```typescript
coworkRouter.on('message', (sessionId, message, beforeMessageId) => {
  win.webContents.send('cowork:stream:message', { sessionId, message, beforeMessageId });
});
// ... same pattern for all 9 stream events
```

**依据：**
- `src/main/main.ts` IPC handler registrations (40+ channels)
- `src/main/libs/agentEngine/types.ts` `CoworkRuntimeEvents` interface

---

## 三、Design: Engine Replacement Blueprint

### Layer Diagram

```
┌─────────────────────────────────────────────────┐
│  Renderer Process (React)                        │
│  src/renderer/services/cowork.ts                 │
│  → calls only IPC channels, never engine directly│
└──────────────────────┬──────────────────────────┘
                       │ IPC (contextBridge)
┌──────────────────────▼──────────────────────────┐
│  Main Process                                    │
│  src/main/main.ts  (IPC handlers)                │
│         │                                        │
│         ▼                                        │
│  CoworkEngineRouter (src/.../coworkEngineRouter) │
│   ↳ CoworkRuntime interface                     │
│         │                                        │
│    ┌────┴─────────────┐                         │
│    │ OpenClawAdapter  │  ←── swap target         │
│    │ (6,804 lines)    │                          │
│    └────────┬─────────┘                         │
│             │ WebSocket                          │
│    ┌────────▼─────────┐                         │
│    │ OpenClaw Gateway │  ←── engine process      │
│    │ (localhost:18789) │                          │
│    └──────────────────┘                         │
└─────────────────────────────────────────────────┘
```

### To Integrate a New Engine "FooAgent"

**Step 1: Define the engine type**
```typescript
// src/main/libs/agentEngine/types.ts:7
export type CoworkAgentEngine = 'openclaw' | 'foo-agent';
```

**Step 2: Implement CoworkRuntime**
```typescript
// src/main/libs/agentEngine/fooAgentAdapter.ts
export class FooAgentAdapter extends EventEmitter implements CoworkRuntime {
  // ... implement all 9 events + 14 methods
}
```

**Step 3: Create engine manager**
```typescript
// src/main/libs/fooAgentManager.ts
export class FooAgentManager extends EventEmitter {
  // locate binary, spawn process, health check, restart logic
}
```

**Step 4: Create config sync**
```typescript
// src/main/libs/fooAgentConfigSync.ts
export function syncFooAgentConfig(config: CoworkConfig): void {
  // translate LobsterAI config → FooAgent config format
}
```

**Step 5: Wire into router**
```typescript
// src/main/libs/agentEngine/coworkEngineRouter.ts constructor
new CoworkEngineRouter({
  getCurrentEngine: () => config.agentEngine,
  openclawRuntime: openclawAdapter,
  fooAgentRuntime: fooAgentAdapter,  // ← add this
});
```

**Step 6: Add IPC handlers**
```typescript
// src/main/main.ts
ipcMain.handle('foo-agent:engine:getStatus', ...);
ipcMain.handle('foo-agent:engine:install', ...);
```

**Step 7: Build pipeline**
```bash
# Add to package.json scripts
"foo-agent:runtime:host": "..."
"foo-agent:ensure": "..."
"foo-agent:build": "..."
```

### Complexity Estimate

Based on the OpenClaw integration:

| Component | Estimated effort | Lines |
|:---|:---|:---|
| `CoworkRuntime` adapter | High | ~5,000-8,000 |
| Engine manager | Medium | ~1,500-2,500 |
| Config sync | Medium | ~1,000-2,000 |
| IPC handlers | Low | ~200-400 |
| Build pipeline | Medium | ~500-1,000 |
| **Total** | | **~8,200-13,900** |

---

## 四、Tasks Checklist

### Understanding Phase
- [x] Identify `CoworkRuntime` interface (the contract)
- [x] Identify `CoworkEngineRouter` (the dispatch layer)
- [x] Identify `OpenClawRuntimeAdapter` (the reference implementation)
- [x] Identify `OpenClawEngineManager` (lifecycle patterns)
- [x] Identify `openclawConfigSync.ts` (config mapping)
- [x] Identify build pipeline scripts
- [x] Identify patch system
- [x] Identify plugin/extension system
- [x] Identify IPC channel registrations

### Documentation Phase
- [x] Document engine-agnostic interface (Requirement 1)
- [x] Document router pattern (Requirement 2)
- [x] Document adapter implementation (Requirement 3)
- [x] Document lifecycle manager (Requirement 4)
- [x] Document config sync (Requirement 5)
- [x] Document build pipeline (Requirement 6)
- [x] Document patch system (Requirement 7)
- [x] Document plugin system (Requirement 8)
- [x] Document IPC bridge (Requirement 9)
- [x] Provide engine replacement blueprint
- [x] Estimate replacement effort

---

## 五、Key Findings

1. **The abstraction exists but is single-implementation.** `CoworkAgentEngine`
   is a union type with only `'openclaw'`. The router takes only one runtime.
   Both are trivial to extend — the real work is in implementing the adapter.

2. **The adapter is the bulk of the work.** `OpenClawRuntimeAdapter` at 6,804
   lines shows that most complexity is in engine-specific protocol handling
   (WebSocket events, stream parsing, permission models), not in the abstraction layer.

3. **Config sync is tightly coupled.** `openclawConfigSync.ts` directly maps
   LobsterAI's config shape to OpenClaw's config shape. A new engine would need
   its own sync module with the same interface pattern but different mapping logic.

4. **The build pipeline is version-aware.** Scripts handle clone, checkout,
   patch, compile, symlink, bundle, plugin install — a complete CI/CD pipeline
   for the engine artifact. Replicating this for another engine means
   understanding its build system (Go/C++/Rust/Node).

5. **34 patches represent technical debt.** Each patch is a divergence from
   upstream OpenClaw that must be maintained across version upgrades. A new
   engine integration should minimize patches by contributing changes upstream
   or designing the adapter to work with unmodified engine builds.
