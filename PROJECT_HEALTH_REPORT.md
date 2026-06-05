# LobsterAI 项目体检报告

> 报告日期：2026-06-03 | 仓库：[netease-youdao/LobsterAI](https://github.com/netease-youdao/LobsterAI) | 版本：2026.6.1

---

## 1. 项目类型

**Agent Runtime 桌面应用（Electron 壳 + OpenClaw 引擎）**

LobsterAI 不是纯 Chat UI、RAG 框架或 IDE 插件，而是一个完整的 Electron 桌面应用，内嵌 OpenClaw 作为 Agent 引擎，提供 AI 辅助编码（Cowork 模式）+ 桌面自动化 + IM 多端接入能力。

**依据：**
- `package.json:8` — 定义 Electron 主入口 `"main": "dist-electron/main.js"`
- `package.json` scripts `electron:dev` — 开发命令 `vite --port 5175 + electron .`
- `vite.config.ts:20` — Electron 主进程入口 `entry: 'src/main/main.ts'`
- `src/main/libs/agentEngine/coworkEngineRouter.ts` — 路由到 OpenClaw 引擎
- `src/renderer/components/cowork/CoworkView.tsx` — React 聊天 UI
- `README.md` 架构图 — 明确 Electron + React + OpenClaw 三层架构

---

## 2. 技术栈与占比

| 语言 / 格式 | 行数 | 占比 | 定位 |
|:---|:---|:---|:---|
| TypeScript (`.ts`) | 104,295 | 37.0% | Electron 主进程 + 渲染进程逻辑 |
| TSX (`.tsx`) | 48,578 | 17.2% | React 组件（UI 层） |
| Markdown (`.md`) | 43,909 | 15.6% | 文档 / Spec / MEMORY 文件 |
| XSD (`.xsd`) | 39,364 | 14.0% | OpenXML Schema（docx 技能模板） |
| Python (`.py`) | 10,021 | 3.6% | 技能脚本 / 构建脚本 |
| JavaScript (`.js`) | 8,101 | 2.9% | 遗留脚本 / 配置文件 |
| MJS/CJS | 8,490 | 3.0% | Node 脚本 |
| Shell (`.sh`, `.bat`, `.ps1`) | 3,131 | 1.1% | 构建/部署脚本 |
| CSS (`.css`) | 1,171 | 0.4% | Tailwind + 全局样式 |
| 其他 (JSON/YAML/HTML等) | 9,460 | 3.4% | 配置 / HTML 模板 |
| **合计** | **281,829** | **100%** | — |

> 注：已排除 `repomix-output.xml`（12.8 MB 打包文件）、`node_modules`、`dist-electron`、`dist`、`release`、`Resources`、`.git`、`build`、`package-lock.json` 及所有二进制资源文件。

**结论：TypeScript 主导（54.2%），React UI 层约 17%，Python/Shell 脚本不足 5%。**

**依据：**
- 统计数据来自 `Get-ChildItem` 递归统计所有源码文件行数
- `tsconfig.json` — 配置 React/renderer 编译（ES2020 + ESNext）
- `electron-tsconfig.json` — 配置 Electron 主进程编译（CommonJS 输出）

---

## 3. 入口文件

### 开发启动

```bash
npm run electron:dev
```

**执行链：**
1. `rimraf dist-electron` 清理旧构建
2. `npm run compile:electron` → `tsc --project electron-tsconfig.json` 编译主进程 TypeScript
3. `concurrently` 并行启动：
   - `vite --port 5175` — Vite dev server
   - `wait-on http://localhost:5175` → `electron .` — 等 Vite 就绪后启动 Electron

### 入口文件路径

| 层级 | 文件 | 依据 |
|:---|:---|:---|
| 开发命令 | `package.json` scripts `electron:dev` | 第 97-98 行 |
| Electron 主进程 | `src/main/main.ts` | `vite.config.ts:20` `entry: 'src/main/main.ts'` |
| Preload 桥接 | `src/main/preload.ts` | `vite.config.ts:47` |
| React 渲染进程 | `src/renderer/main.tsx` | Vite 默认 index.html → `src/renderer/main.tsx` |
| Electron 入口（生产） | `dist-electron/main.js` | `package.json:8` `"main"` 字段 |

**没有 Makefile / Dockerfile / docker-compose.yml。**

**依据：**
- `package.json:97-98` — `electron:dev` 脚本定义
- `vite.config.ts:20,47` — Electron + preload 入口
- 根目录文件扫描：`Makefile`、`Dockerfile`、`docker-compose.yml` 均不存在

---

## 4. 核心模块边界

### 核心代码目录

| 目录 | 说明 | 行数（估算） |
|:---|:---|:---|
| `src/main/` | Electron 主进程：窗口管理、SQLite、IPC 处理器（40+ 频道）、Agent 引擎路由、IM 网关、技能管理 | ~35,000 |
| `src/renderer/` | React 18 渲染进程：UI 组件、Redux Store、服务层、Artifact 系统 | ~80,000 |
| `src/common/` | 跨进程共享工具 / 类型 | ~5,000 |
| `src/shared/` | 共享类型定义 | ~3,000 |
| `src/scheduledTask/` | 定时任务模块（CRON 调度 + IM 投递） | ~8,000 |

### 脚手架 / 配置 / 文档目录

| 目录 | 分类 |
|:---|:---|
| `.github/` | CI/CD 工作流 |
| `.husky/` | Git hooks |
| `build/` | 构建产物 / 图标生成 |
| `docs/` | 架构文档 + 更新日志 |
| `resources/` | 应用图标 / 平台资源 |
| `scripts/` | 构建脚本（打包、图标、Python 运行时） |
| `public/` | 静态资源（logo 等） |
| `SKILLs/` | 技能扩展定义（docx/xlsx/pptx/web-search 等） |
| `tests/` | 测试辅助工具 |
| `specs/` | 功能规格文档 |
| `openclaw-extensions/` | OpenClaw 扩展 |

**依据：**
- `src/` 目录结构扫描（`Get-ChildItem src -Depth 1`）
- `AGENTS.md` 架构描述
- `README.md` 目录结构图

---

## 5. 依赖复杂度

| 类别 | 数量 |
|:---|:---|
| 运行时依赖 (`dependencies`) | **68** |
| 开发依赖 (`devDependencies`) | **44** |
| **合计** | **112** |

### 特殊版本要求

| 要求 | 约束 | 依据 |
|:---|:---|:---|
| **Node.js** | `>=24 <25` | `package.json:90` `"engines": { "node": ">=24 <25" }` |
| **Node 24** | `.nvmrc` 内容为 `24` | `.nvmrc` |
| **Electron** | `40.2.1` | `package.json` devDependencies |
| **React** | `^18.2.0` | `package.json` dependencies |
| **TypeScript** | `^5.7.3` | `package.json` devDependencies |
| **OpenClaw** | 固定版本 `v2026.4.14` | `package.json:10` `"openclaw": { "version": "v2026.4.14" }` |
| **better-sqlite3** | `^12.8.0`（需原生编译） | `package.json` dependencies |
| **Python** | Windows 打包时自动下载嵌入式 Python（无版本硬性要求） | `README.md` Windows 打包说明 |

### 关键原生模块
- `better-sqlite3` — 需 node-gyp 编译（Windows 需 PortableGit + VS Build Tools）

**依据：**
- `package.json:90` — engines 字段
- `package.json:10-13` — openclaw 版本固定
- `package.json` dependencies / devDependencies 完整列表
- `README.md` Prerequisites + Windows 打包章节

---

## 6. License

| 项目 | 内容 |
|:---|:---|
| **协议名称** | MIT License |
| **版权方** | Copyright (c) 2026 NetEase Youdao |
| **商用许可** | ✅ **允许** — 允许使用、复制、修改、合并、发布、分发、再许可、销售 |
| **条件** | 保留版权声明和许可声明 |
| **免责** | 软件按"原样"提供，无任何担保 |

**依据：**
- `LICENSE` 文件全文（标准 MIT 协议）
- `package.json:7` `"license": "MIT"`
- `README.md` 顶部 MIT badge

---

## 7. README 写作质量

### 内容完整性：★★★★☆

| 维度 | 评价 | 依据 |
|:---|:---|:---|
| 项目简介 | ✅ 完整 — 一句话定位 + 核心功能列表 | `README.md:1-50` |
| 快速启动 | ✅ 完整 — git clone → npm install → npm run electron:dev | `README.md` Quick Start 章节 |
| 架构说明 | ✅ 详细 — 进程模型、目录结构、数据流 | `README.md` Architecture 章节 |
| 打包分发 | ✅ 详细 — 全平台打包命令 + 环境变量说明 | `README.md` Packaging 章节 |
| 测试说明 | ✅ 有 — npm test (Vitest) | `README.md` Testing 章节 |
| 贡献指南 | ✅ 有 — Fork → Branch → PR 流程 | `README.md` Contributing 章节 |
| API 文档 | ⚠️ 无 — 不适用于桌面应用 |
| FAQ | ❌ 无 |

### 社区活跃度：★★★★★

| 指标 | 数据 | 依据 |
|:---|:---|:---|
| **总提交数** | 2,642 commits | `git log --oneline --all` |
| **贡献者数** | 56 人 | `git shortlog -sn --all --no-merges` |
| **最近提交** | 2026-06-01（2 天前） | `git log --format="%H %ci" -1` |
| **PR 频率** | 每日多个 PR 合并（#2083~#2090 近 2 天） | `git log --oneline -20` |

**依据：**
- `git log --oneline -20` — 最近 commit 均来自 2026-06-01，含 feature/fix/chore 多种类型
- `git shortlog -sn --all --no-merges` — 56 行输出
- `README.md` 完整内容扫描（双语 README：`README.md` + `README_zh.md`）

---

## 8. 二开难度初判

**难度评级：★★★★☆（4/5 星 — 中高难度）**

| 因素 | 评价 | 影响 |
|:---|:---|:---|
| 代码规模 | 28 万行（15 万行 TS/TSX） | ⬆️ 高 — 需要较长时间理解 |
| 技术栈 | Electron + React + Redux + OpenClaw | ⬆️ 中 — 需掌握桌面应用 + Agent 引擎双领域 |
| Node 版本 | Node >=24（2026 年最新版） | ⬆️ 中 — 生态兼容性有限，CI 需匹配 |
| 原生模块 | `better-sqlite3` 需 node-gyp | ⬆️ 中 — Windows 环境搭建复杂 |
| 外部引擎依赖 | 强依赖 OpenClaw（独立仓库） | ⬆️ 高 — 改 Agent 行为需同时理解 OpenClaw |
| 进程隔离 | 严格 Electron IPC 隔离 | ⬆️ 中 — 跨进程调试有门槛 |
| 架构清晰度 | 主进程/渲染进程分离良好，有 Redux 状态管理 | ⬇️ 低 — 模块边界清楚，易于定位 |
| 文档质量 | README 完善 + AGENTS.md 规范 | ⬇️ 低 — 开发规范明确 |
| 测试覆盖 | 有 Vitest 单元测试（.test.ts co-located） | ⬇️ 低 — 改动有安全网 |
| 社区活跃 | 56 人贡献，每日 PR | ⬇️ 低 — 上游更新快，非死项目 |

**核心风险点：**
1. **OpenClaw 是独立引擎** — 修改 Agent 核心行为需要跨仓库理解
2. **Node 24 要求极其前沿** — 部分 npm 包可能不兼容
3. **Windows 原生编译链路长** — `better-sqlite3` + Python runtime + PortableGit 三重依赖

---

## TL;DR 体检结论

LobsterAI 是网易有道出品的 **Electron + React 桌面 AI 助手**，以 **OpenClaw** 为 Agent 引擎，代码规模约 **28 万行（TypeScript 占 54%）**，MIT 协议允许商用。项目**架构清晰**（严格进程隔离 + Redux 状态管理）、**文档完整**（README 含快速启动/架构/打包）、**社区活跃**（56 位贡献者、每日 PR 合并、最近 commit 仅 2 天前）。二开主要门槛在于：① 强依赖外部 OpenClaw 引擎（Agent 行为改动需跨仓库）；② Node >=24 版本要求极端前沿；③ `better-sqlite3` 原生模块在 Windows 下编译链路长。综合评定 **二开难度 4/5 星**，适合有 Electron + Agent 开发经验的团队。

---

> 报告依据 100% 来自仓库内文件，未使用训练记忆补充。所有路径均为仓库根目录相对路径。