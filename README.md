# Aldera

Aldera 是一个面向手机的多工作区 Agent 平台。项目内部仍保留 `pi-mobile` 包名、旧的 `π Mobile` 历史键和兼容路径；这些是数据与依赖兼容标识，不代表当前产品名称。手机端通过 HTTP 和 WebSocket 接入，Pi Runtime 负责模型调用、Agent 循环、会话历史和工具执行，平台负责工作区、容器、任务、实验室、插件和权限边界。

[部署和使用](docs/getting-started.md) · [插件示例](docs/plugin-examples/README.md) · [主题制作](docs/THEME_PACK_DELIVERY.md) · [第三方许可](docs/third-party.md)

项目仅通过 GitHub 源码部署，npm 上的 `aldera` 和 `pi-mobile` 均不是本项目。

## 能力边界

核心安装包含聊天、会话、任务/计划、实验室、提示词、Skill、请求检查、AI 用量、普通一次性命令和原生容器执行边界。浏览器、搜索/网页阅读、持久终端、Cockpit 和容器管理是可选插件或独立服务；它们不会在新安装时自动下载、探测或授权。

插件安装前必须验证来源和完整性，并分别批准页面、工具或管理权限。停用/卸载默认保留私有数据，不会停止外部服务；升级候选先隔离验证，新增权限需要重新批准，失败可回退。

## 从哪里开始读

1. `server/server.mts` 组装 HTTP、WebSocket 和会话服务；`server/apps.mts` 分发应用请求。
2. `server/sessions/` 管会话登记、消息队列、事件和交接；`server/agent/pi.mts` 是宿主加载 Pi SDK 的入口。
3. `server/containers/` 管 Docker 生命周期、容器聊天和终端；`server/network/` 管出站规则。
4. `server/tasks/`、`server/lab/`、`server/prompts/`、`server/skills/` 和 `server/usage/` 分别对应任务、实验室、提示词、Skill 和用量。
5. `frontend/src/` 是 React 客户端；插件协议见 [`docs/plugin-package-v1.md`](docs/plugin-package-v1.md)。
6. 独立网关位于 `apps/*-gateway`，各自有 README、版本和测试；主程序不直接依赖其运行源码。

## 安装和验证

在 WSL2 或 Linux x64 中使用 Node 22.22.2（同系列更新版本需自行验证）。平台不需要 Pi 源码树，也不要求可选网关源码存在。首次安装建议在独立工作目录执行：

```sh
npm ci --ignore-scripts
npm --prefix frontend ci --ignore-scripts
npm run check:architecture
npm --prefix frontend run typecheck
npm run build:frontend
node tools/preflight.mjs
```

预检使用临时 HOME、随机回环端口和离线环境，验证构建、认证启动和任务模式，不替换在线服务。模型服务和密钥需要另行配置，不能从仓库推断。

核心服务启动：

```sh
PI_MOBILE_HOST=127.0.0.1 PI_MOBILE_PORT=4780 npm start
```

打开 `http://127.0.0.1:4780/`。直接启动的控制台包含敏感令牌，请勿转发。首次访问令牌保存在 `~/.pi-mobile/token`，不要把令牌贴到聊天、日志或 issue。已有守护服务的机器不要重复执行首次安装流程；开发副本与在线实例不能并发写同一份会话数据。

## 可选插件

本地接入包和独立服务说明见 [`docs/plugin-examples/README.md`](docs/plugin-examples/README.md) 及各 `apps/*/README.md`。当前插件需要用户提供或明确授权相应服务、Socket、令牌和模型线路；官方插件包随仓库签名发布，本地源码包仍可直接安装。示例只用于隔离验证，不代表正式官方发行物。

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

## 许可证和贡献

主仓自有代码保留权利，本次不授予新许可。第三方代码和独立项目不改变原有许可，见[依赖清单](docs/third-party.md)。贡献前请先提 issue 说明复现路径和预期行为，确认变更范围与代码权属；提交小范围补丁，附架构检查、类型检查和受影响测试结果。安全问题请私下联系维护者，不要提交密钥、个人会话、Cookie、未脱敏截图或构建缓存。

## 升级引擎

宿主依赖固定到 Pi fork 的 GitHub Release 资产 `@aldebaran638/pi-runtime`，包版本带 Pi 源码提交号，来源与完整性由 `package.json` 和 `package-lock.json` 锁定。升级 SDK 时只通过公开入口补充能力，并更新锁文件。

旧版界面和需求说明保留在 [历史文档](docs/archive/README-before-split.md)，其中的目录和启动命令已经过期。
