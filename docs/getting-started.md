# Aldera：从源码启动到第一条消息

面向获准使用源码的人。只从 [Aldebaran638/aldera](https://github.com/Aldebaran638/aldera) 获取项目。**不要执行 `npm install aldera` 或 `npx pi-mobile`**，这两个公共包与本项目无关。主仓不发布 npm 包、不要求域名。界面内仍使用 π；保留 `~/.pi-mobile` 和 `pi-theme` 等旧标识，不要为改名移动数据。

## 1. 安装和本地自检

使用 Linux x86_64 或 WSL2 的 Linux 文件系统，Node.js 22.22.2、npm 10、Git、Bash。需能下载锁文件指定的 npm 包和 GitHub Release 资产。核心不用 Docker、Pi 源码或递归子模块。用单独的非管理员系统账号，避免加载既有凭据、扩展或个人网络配置。

```sh
git clone https://github.com/Aldebaran638/aldera.git
cd aldera
git rev-parse HEAD
test -f docs/getting-started.md && test -f docs/plugin-examples/clock-service.mjs
```

若最后一步失败，当前检出版本不是本文对应的候选版本。请向维护者索取含本文的版本，不要用远端旧版代替。已有候选源码目录可从下面开始。

```sh
umask 077
npm ci --ignore-scripts
npm --prefix frontend ci --ignore-scripts
npm run check:architecture
npm run build:frontend
node --test test/container-no-docker-test.mjs test/plugin-examples-test.mts
```

两项测试分别使用本地模拟模型和模拟网关。在无 Docker 的工作进程中检查认证、原生应用、发送消息、接收 `local-answer` 和错误容器目标拒绝；另在临时插件目录安装、连接、授权并卸载两个示例。无需提供真实密钥。进一步检查：

```sh
npm --prefix frontend run typecheck
node tools/preflight.mjs
```

预检会另建临时 HOME、随机回环端口及候选构建，检查认证和任务界面。**它不保留构建，不能替代 `npm run build:frontend`。**

## 2. 配置模型和首次登录

只看界面可跳过模型配置。要聊天，准备一个已获准使用、兼容 OpenAI Chat Completions 的服务。以下是配置文件示例，不会帮你安装模型。把端口和 `probe` 换成实际地址与模型 ID。不要覆盖已有文件；同名字段应先备份再合并。

```sh
export PI_CODING_AGENT_DIR="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"
mkdir -p "$PI_CODING_AGENT_DIR"
```

在这个目录创建 `models.json`：

```json
{"providers":{"local":{"baseUrl":"http://127.0.0.1:8000/v1","api":"openai-completions","apiKey":"$ALDERA_MODEL_KEY","models":[{"id":"probe"}]}}}
```

同目录 `settings.json`：

```json
{"defaultProvider":"local","defaultModel":"probe"}
```

从可信终端提供环境变量，或通过服务的私密环境配置注入。远端模型使用 HTTPS。不接受未经审查的模型配置，其中可以包含可执行命令。启动命令默认改为仅回环监听：

```bash
read -rs -p '模型密钥: ' ALDERA_MODEL_KEY; echo
export ALDERA_MODEL_KEY
PI_MOBILE_HOST=127.0.0.1 PI_MOBILE_PORT=4780 npm start
```

打开 `http://127.0.0.1:4780/`。用当前账户 `~/.pi-mobile/token` 中的访问令牌登录，不是模型密钥。**直接启动的终端输出包含令牌和带令牌网址，禁止共享、采集或截图。** 不要关闭认证。仅回环监听时日志中的局域网链接不可用。手机可通过可信 SSH 客户端建立本地端口转发（手机 `127.0.0.1:4780` → 服务器 `127.0.0.1:4780`），再在手机浏览器打开同一地址。WSL2 需确认 SSH 终点能够访问该 Linux 端口。若用 HTTPS 反向代理，必须转发 WebSocket `/ws`、限制来源并关闭含查询串的日志；不要直接暴露到公网。

选择测试工作目录 → 新会话 → 核对模型 → 发送「只回复 OK」。收到一次回复且刷新后仍能查看，才算真实聊天连通。请求可能计费。若没有回复，先检查模型 ID、服务地址、环境变量和会话状态，不要反复发送。

## 3. 日常使用与插件

- 聊天里用计划模式审阅需求，批准后再执行；从会话菜单查看任务、问题和审批。普通一次性命令 `!`、`!!` 不依赖持久终端，执行前核对工作目录。
- 侧栏展开「应用」看 AI 用量、提示词和 Skill；会话内的 Skill 有独立作用范围。容器会话和实验室运行需 Docker、对应镜像和网络配置，核心启动不代表这些条件已满足。
- 从设置进入插件中心（也可访问 `/#/plugins`）。「发现」页是插件看板：官方签名目录和本地检出包分栏展示，缺本地源码标注「需获取插件」。官方 5 个插件已随仓库签名发布；本地源码包与官方版本一致时合并显示，源码领先时才单独出现。安装只保存接入包并显示环境要求，不自动连接、启用或授权。先按[示例说明](plugin-examples/README.md)试装本机时钟；开发协议见[接入包 v1](plugin-package-v1.md)。本地导入不是官方认证。

| 可选服务 | 源码位置 | 额外条件 |
| --- | --- | --- |
| 浏览器 | `apps/browser-gateway` | Chromium/Edge、专用资料目录、令牌 |
| 搜索、网页阅读 | `apps/search-gateway` | 渠道密钥、网关令牌 |
| 持久终端 | `apps/terminal-gateway` | 私有 Unix Socket、节点令牌 |
| Cockpit | `apps/cockpit-gateway` | 已运行的 Cockpit、私有 grant 和适配器令牌 |
| 容器管理 | `apps/container-gateway` | Docker、固定镜像 `pi-mobile-dev:1`、私有 Socket |

前三个为子模块，按需执行如 `git submodule update --init -- apps/browser-gateway`。查看该版本的 README 和 `aldera/plugin.json`，缺少清单就不要安装，不能拿其他版本冒充。后两个目录随源码提供但不会自动运行。连接用后端能访问的 `http://127.0.0.1:端口`、HTTPS 来源或私有 Socket；不要填写网页路径。入口、管理与 AI 工具分别批准，新工具在新会话验证。连接时可勾选记住连接和已批准的入口/工具权限，冷启动才会自动恢复；正常安全更新由主体接回当前连接，停用、撤权、卸载或重装不会恢复。服务离线时保留已批准入口，恢复后继续使用并重新验证授权。停用、卸载不会停止外部服务；重装需重新审批。

## 4. 主题制作

打开右上角菜单 → 外观与主题 → 新建主题，解压下载的 ZIP。按其中的 [DELIVERY.md](THEME_PACK_DELIVERY.md) 改模板、检查、复制并登记文件、重新构建。主题是受信脚本，不能通过插件中心上传；不要执行未经审查的代码。示例图为隔离实例导入「海玻璃」后，点「深蓝（默认）」可恢复。

<img src="theme-example.png" width="260" alt="主题选择：海玻璃与默认深蓝">

## 5. 备份、更新、回退、卸载

1. 记录当前提交、Node 版本、工作区路径、端口和各网关版本。先确认生成、队列、审批、接管和终端结果，等写入结束。对 `~/.pi-mobile/`、实际 `PI_CODING_AGENT_DIR`、项目 `.pi/`、`uploads/`、`directories.json`、`shortcuts.json`、自定义主题、网关资料和容器卷做一致性备份。包含凭据，需加密限权，切勿提交。浏览器资料不可同时由两个实例打开。
2. 新版本在独立目录按第 1 节验证，保留旧目录和依赖。直接启动没有自动回退；维护窗口内由操作者退出旧实例后再启动新版本。失败时确认新版本不再写数据，回到原目录、原版本和端口；数据格式改变时先在隔离副本恢复配套备份。检查历史、附件、设置、任务和插件权限，不重放结果未知的操作。
3. 受管模式另见[守护与恢复](supervised.md)，`~/.pi-mobile/releases/` 下健康快照是代码回退点，不是用户数据备份。插件切版前先安全停用，检查来源与新增权限；拒绝新增权限会保留旧版。外部服务须另行维护，回退接入包不回退外部数据。
4. 卸载插件选保留数据。卸载本体先备份，由部署者退出实例并解除其自启动，再移走程序目录；保留用户目录、项目和独立服务。不要批量删除 `.pi`、卷或插件目录。

**排错**：缺 `frontend/dist` 先构建；依赖下载失败检查 GitHub Release 和 npm 访问，别换未校验的包；端口冲突换空闲端口，别终止未知进程；401 核对实例和访问令牌；插件离线核对服务、清单指定的健康路径、Socket 目录权限和令牌。分享日志前删除鉴权头、查询串、模型内容和本地路径。
