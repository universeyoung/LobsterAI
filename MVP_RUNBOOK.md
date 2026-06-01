# LobsterAI MVP 跑通文档

> 日期：2026-06-03 | 仓库：netease-youdao/LobsterAI | 版本：2026.6.1 | 环境：Windows 10 Pro

---

## 一、MVP 目标

跑通 LobsterAI 最核心路径：**Electron 桌面应用 → OpenClaw Agent 引擎 → Cowork 交互界面**

验证标准：应用启动后不报引擎缺失错误，Cowork 界面可正常交互。

---

## 二、环境要求

| 依赖 | 版本要求 | 说明 |
|:---|:---|:---|
| Node.js | `>=24 <25`（实测 v24.9.0 可用） | 必须精确匹配此区间 |
| npm | 随 Node 24 自带（v11.x） | — |
| Git | 任意版本（已用 2.54.0） | 含 Git Bash |
| VS Build Tools 2022 | 17.14+ | `better-sqlite3` 原生模块编译需要 |
| Go | 1.26.3 | OpenClaw 引擎编译需要 |
| Python | 3.11（仅 Windows 打包需要，开发可跳过） | — |
| 数据库 | SQLite（`better-sqlite3` 自动编译） | 无需预装 |
| 磁盘空间 | ~3 GB（含 node_modules + OpenClaw 源码 + 编译产物） | — |

---

## 三、初始化步骤

### Step 1: 安装系统级依赖

```powershell
# 确认版本
node --version   # 必须输出 v24.x.x
go version       # 必须输出 go1.x.x
git --version    # 确认有 Git Bash

# 如果 Node 版本不对，用 nvm 切换
nvm install 24
nvm use 24

# 如果没有 VS Build Tools，用 winget 安装
winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --quiet --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
```

### Step 2: 安装项目依赖

```powershell
cd D:\code\LobsterAI\LobsterAI
npm install
```

成功标志：`added XXXX packages`，无 `gyp ERR!` 红色报错。

### Step 3: 验证源码编译

```powershell
npm run build
```

成功标志：`✓ built in XXs` 出现 3 次（渲染进程 + 主进程 + preload），无红色 TS 类型错误。

> 注：`npm run electron:dev` 自身会编译主进程（`compile:electron`），但 `npm run build` 能提前暴露 TypeScript 类型错误，建议每次 `npm install` 后跑一次。

### Step 4: 构建 OpenClaw 引擎

```powershell
# 确保 Git Bash 在 PATH（关键！）
$env:Path = "D:\Git\bin;$env:Path"

# 构建（首次需 5-15 分钟）
npm run openclaw:runtime:host
```

成功标志：无 `bash is required but not found` 错误，Go 编译器输出大量编译信息后完成。

### Step 5: 启动应用

```powershell
npm run electron:dev
```

成功标志：
- 桌面弹出 Electron 窗口
- 不出现"未检测到内置 OpenClaw runtime"错误
- Cowork 界面可交互

---

## 四、踩坑记录

### 坑 1：Node 版本不匹配（22 → 24）

**现象：** Node v22 无法满足 `package.json` 中 `>=24 <25` 的 engines 约束。

**解决：** 使用 nvm 安装并切换到 Node 24.x。

---

### 坑 2：缺失 C++ 编译器

**现象：** `npm install` 时 `better-sqlite3` 编译失败（`gyp ERR!`）。

**根因：** `better-sqlite3` 是 C++ 原生模块，Windows 上需要 Visual Studio Build Tools 编译。虽然 npm 提供了预编译二进制，但 Node 24 是较新版本，预编译不一定覆盖。

**解决：**
```powershell
winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --quiet --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
```

---

### 坑 3：Git Bash 不在 PATH

**现象：** `npm run openclaw:runtime:host` 时报错 `bash is required but not found`。

**根因：** OpenClaw 的 Go 编译脚本需要 `bash`（`scripts/build-openclaw-runtime.sh`）。系统装了 Git，但 `D:\Git\bin\`（含 `bash.exe`）不在 PATH 中。

**解决：**
```powershell
$env:Path = "D:\Git\bin;$env:Path"
```

> 永久修复：在系统环境变量中添加 `D:\Git\bin`。

---

### 坑 4：WSL 干扰

**现象：** 构建脚本在找 `bash` 时优先匹配了 WindowsApps 下的 WSL bash（`/bin/bash`），而 WSL 环境无法访问 Windows 的 Node/npm。

**根因：** 构建脚本 `run-build-openclaw-runtime.cjs` 的 `resolveBashExecutable()` 会过滤掉 WSL bash，优先用 Git Bash。但如果 PATH 顺序不对或 WSL bash 被先找到，会报错 `CreateProcessCommon:818: execvpe(/bin/bash) failed`。

**解决：** 确保 Git Bash 路径排在 PATH 前面，或直接显式指定。

---

### 坑 5：OpenClaw 源码路径

**现象：** 脚本期望 OpenClaw 源码在 `../openclaw`（即 `D:\code\LobsterAI\openclaw`）。

**根因：** `openclaw:ensure` 脚本自动 `git clone` 到该路径。如果已存在且版本匹配则跳过。

**解决：** 无需手动操作。如需自定义路径，设置环境变量 `OPENCLAW_SRC`。

---

## 五、无需手动配置的项目

| 项目 | 原因 |
|:---|:---|
| `.env` / `config.yaml` | 不存在——配置在首次启动时写入 SQLite |
| 数据库 | SQLite 由 `better-sqlite3` 自动在用户目录创建 |
| API Key | 启动后在 GUI 设置面板中填入 |
| 网关令牌 | 桌面应用通过内部 IPC 通信，不经过浏览器 |

---

## 六、验证清单

- [x] `node --version` → `v24.x.x`
- [x] `npm install` → 无编译错误
- [x] `npm run build` → Vite 构建成功（4039 + 924 模块）
- [x] `npm run openclaw:runtime:host` → OpenClaw 引擎编译成功
- [x] `npm run electron:dev` → Electron 窗口正常显示
- [x] 无"未检测到 OpenClaw runtime"错误
- [x] Cowork 界面可交互
- [x] 设置面板显示"DeepSeek 提供商设置"

---

## 七、MVP 达成判定

**核心路径已全线贯通。** 应用从编译、引擎构建、进程启动到 UI 交互链路完整。

下一步若需端到端 AI 对话验证，在设置面板填入兼容 OpenAI 协议的 API key 即可。
