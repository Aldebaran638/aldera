<div align="center">

<img src="docs/assets/aldera-mark.svg" alt="Aldera" width="88" />

# Aldera

**面向手机的多工作区 AI Agent 平台：容器执行边界、签名插件网关与移动端优先交互。**

[![CI](https://github.com/Aldebaran638/aldera/actions/workflows/ci.yml/badge.svg)](https://github.com/Aldebaran638/aldera/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%3E%3D22.22.2-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
![License](https://img.shields.io/badge/license-All%20Rights%20Reserved-lightgrey)

</div>

<p align="center">
  <img src="docs/assets/chat-390.png" alt="手机端对话" width="262" />
  <img src="docs/assets/plugins-390.png" alt="官方签名插件目录" width="262" />
  <img src="docs/assets/login-390.png" alt="登录页" width="262" />
</p>

> 仓库包名（`pi-mobile`）、数据目录（`~/.pi-mobile/`）和 `PI_MOBILE_*` 环境变量沿用旧标识，只为兼容已有安装；对外产品名称是 **Aldera**，界面内保留的 π 是兼容图标。

## 核心特性

- **多工作区会话**：按目录和容器管理会话、任务与计划、后台终端和交付附件；手机与桌面共用同一套界面和状态。
- **容器执行边界**：Docker 生命周期、容器内聊天与终端、全局和单容器两层网络规则；无法安全拆开的执行与网络限制留在本体。
- **签名插件网关**：浏览器、搜索/网页阅读、Cockpit 管理台、持久终端、容器管理都是可选插件或独立服务。官方目录带 Ed25519 签名，安装前校验来源与完整性，页面/工具/管理权限分别批准；本机网关可一键探活或拉起。
- **移动端优先交互**：前端分底座层 `src/ui/` 与业务层 `src/features/`，320 / 390 / 768 宽度门禁与主题引擎、主题制作包一并交付。
- **离线可预检**：临时 HOME、随机回环端口和模拟模型即可验证构建、认证与首次启动，不触碰在线实例。

## 架构

```mermaid
flowchart TB
  Client["手机浏览器 / Android WebView"] -->|HTTP + WebSocket| Host["Aldera Host：会话、任务、容器、网络"]
  Host --> Runtime["Pi Runtime（@aldebaran638/pi-runtime）"]
  Host --> Plugins["可选插件：browser / search / terminal / cockpit / containers"]
  Host --> Docker["Docker 容器执行边界"]
  Runtime --> Model["模型服务（用户自行配置）"]
  Plugins --> Services["独立网关与私有 Socket"]
```

手机端通过 HTTP 和 WebSocket 接入。Pi Runtime 负责模型调用、Agent 循环、会话历史和工具执行，宿主负责工作区、容器、任务、实验室、插件和权限边界。独立网关位于 `apps/*-gateway`，各自是独立仓库，主程序不直接依赖其运行源码。

## Quick Start

环境：Linux x86_64 或 WSL2（Linux 文件系统）、Node.js 22.22.2、npm 10、Git、Bash。需能下载 `package-lock.json` 指定的 npm 包和 GitHub Release 资产。核心安装不需要 Docker、Pi 源码；`apps/*` 子模块是可选网关源码，不需要就不加 `--recursive`。

```sh
git clone https://github.com/Aldebaran638/aldera.git
cd aldera
# 可选：一并拉取四个公开网关子模块，仅在需要本地改造或运行网关源码时使用
# git submodule update --init --recursive
npm ci --ignore-scripts
npm --prefix frontend ci --ignore-scripts
npm run check:architecture
npm --prefix frontend run typecheck
npm run build:frontend
node tools/preflight.mjs
```

子模块仓库 `search-gateway`、`browser-gateway`、`terminal-gateway`、`usage-hub` 均为公开仓库；也可以直接用 `git clone --recursive` 一次拉齐。不初始化子模块不影响本体构建、测试和预检。

预检使用临时 HOME、随机回环端口和离线环境，验证构建、认证启动和任务模式。模型服务和密钥需要另行配置，不能从仓库推断。

核心服务启动：

```sh
PI_MOBILE_HOST=127.0.0.1 PI_MOBILE_PORT=4780 npm start
```

打开 `http://127.0.0.1:4780/`。直接启动的控制台包含敏感令牌，请勿转发。首次访问令牌保存在 `~/.pi-mobile/token`，不要把令牌贴到聊天、日志或 issue。

要聊天，先在 `PI_CODING_AGENT_DIR`（默认 `~/.pi/agent`）的 `models.json` 里配置一个已获准使用的 OpenAI Chat Completions 兼容服务，再在界面里选择模型。完整步骤、首次登录和可选代理/预加载配置见 [从源码启动到第一条消息](docs/getting-started.md) 与 [网络与本地启动选项](docs/networking.md)。

已有守护服务的机器不要重复执行首次安装流程；开发副本与在线实例不能并发写同一份会话数据。

## 能力边界

核心安装包含聊天、会话、任务/计划、实验室、提示词、Skill、请求检查、AI 用量、普通一次性命令和原生容器执行边界。浏览器、搜索/网页阅读、持久终端、Cockpit 和容器管理是可选插件或独立服务；它们不会在新安装时自动下载、探测或授权。

插件安装前必须验证来源和完整性，并分别批准页面、工具或管理权限。停用/卸载默认保留私有数据，不会停止外部服务；升级候选先隔离验证，新增权限需要重新批准，失败可回退。

## 从哪里开始读

1. `server/server.mts` 组装 HTTP、WebSocket 和会话服务；`server/apps.mts` 分发应用请求。
2. `server/sessions/` 管会话登记、消息队列、事件和交接；`server/agent/pi.mts` 是宿主加载 Pi SDK 的入口。
3. `server/containers/` 管 Docker 生命周期、容器聊天和终端；`server/network/` 管出站规则。
4. `server/tasks/`、`server/lab/`、`server/prompts/`、`server/skills/` 和 `server/usage/` 分别对应任务、实验室、提示词、Skill 和用量。
5. `frontend/src/` 是 React 客户端，底座在 `ui/`、业务在 `features/` 和 `screens/`；插件协议见 [`docs/plugin-package-v1.md`](docs/plugin-package-v1.md)。
6. 独立网关位于 `apps/*-gateway`，各自有 README、版本和测试。

## 可选插件

本地接入包和独立服务说明见 [`docs/plugin-examples/README.md`](docs/plugin-examples/README.md) 及各 `apps/*/README.md`。官方插件包随仓库签名发布，本地源码包仍可直接安装。示例只用于隔离验证，不代表正式官方发行物。

## 主题制作

主题协议和槽位见 [`docs/THEME_PLUGIN_SPEC.md`](docs/THEME_PLUGIN_SPEC.md)。主题是直接运行在页面里的受信脚本，不具备插件沙箱隔离，只安装审查过的代码。先导出制作包，在隔离环境验证，再导入并切换；默认主题必须可恢复。主题文档中仍有历史 `π Mobile` 术语，产品品牌已改为 Aldera，旧术语只作为兼容说明保留。

## 更新、回滚和备份

升级前保留当前实例数据、插件安装记录和外部服务连接信息。候选版本必须先健康检查；新增权限单独批准。失败时保留旧版本，不要手工复制文件或重复执行未知命令。平台 release store 保留当前与上一健康版本，插件数据格式或托管方式改变时拒绝自动迁移。

建议备份：

- `~/.pi-mobile/`：插件数据、令牌、交付记录和受管回退快照；
- `PI_CODING_AGENT_DIR`（默认 `~/.pi/agent`）：会话、模型和设置；另存项目 `.pi/`、上传文件和工作区别名；
- 各独立服务 README 指定的数据目录；
- 主题制作包和明确交付附件。

恢复前停止对同一数据目录的并发写入，先核对版本、工作区和会话归属。终端命令结果未知时先检查实际产物，不要自动重发。

## 卸载和排错

停用或卸载插件不会关闭独立服务、注销账号或删除私有数据。重装不会自动恢复 AI 工具授权。遇到插件连接失败，按顺序核对：插件版本和摘要、服务是否由用户启动、私有 Socket 权限、Bearer 令牌、授权代次和服务健康检查。遇到升级失败，保留现场并使用上一健康版本；不要删除 `~/.pi-mobile/releases/`。

## 许可证、安全和贡献

主仓自有代码保留所有权利，本次不授予新许可，见 [`LICENSE`](LICENSE)。第三方代码和独立项目不改变原有许可，见[依赖清单](docs/third-party.md)。漏洞上报方式见 [`SECURITY.md`](SECURITY.md)。贡献前请先提 issue 说明复现路径和预期行为，确认变更范围与代码权属；提交小范围补丁并附架构检查、类型检查和受影响测试结果，详见 [`CONTRIBUTING.md`](CONTRIBUTING.md)。不要提交密钥、个人会话、Cookie、未脱敏截图或构建缓存。

## 升级引擎

宿主依赖固定到 Pi fork 的 GitHub Release 资产 `@aldebaran638/pi-runtime`，包版本带 Pi 源码提交号，来源与完整性由 `package.json` 和 `package-lock.json` 锁定。升级 SDK 时只通过公开入口补充能力，并更新锁文件。

旧版界面和需求说明保留在 [历史文档](docs/archive/README-before-split.md)，其中的目录和启动命令已经过期。
