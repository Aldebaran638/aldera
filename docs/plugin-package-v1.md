# Aldera 接入包协议 v1

入口为 `server/plugins/package.mts` 的 `verifyPluginPackage`。只做安装前检查，既不落盘、执行或探测服务，也不授权。旧版 apps 子模块的试验清单不是 v1 安装包，不自动导入。

## 来源和载荷

调用者传入实际最终来源标识、原始字节、平台独立信任的发布记录、已安装清单列表。发布记录包含 source、publisher、id、version 和小写十六进制 sha256（完整原始字节）。来源必须精确匹配。记录应来自可信目录或管理员在包外确认的本地记录；不能从待安装包自取或自动信任首次下载的摘要。摘要不是发布者签名。下载、目录信任和本地确认由安装端负责。

v1 载荷为不超过 4 MiB 的 UTF-8 JSON 数组，每项 `[相对路径, 文本]`。只允许一份 `plugin.json`（最多 64 KiB）、声明的 `ui/名称.html` 和托管服务的 `service/名称.mjs`，名称只用小写字母、数字、下划线和连字符。无压缩包解压、符号链接、安装脚本、权限位或任意目录。安装器必须在平台新建的私有空目录独占写入已校验内容，不能从外部目录重新取文件。

## 清单

参考 `test/fixtures/plugin-clock/plugin.json`（外部纯工具）和 `test/plugin-manifest-test.mts`（托管节点页面）。`server/plugins/manifest.mts` 为可执行定义，未列字段拒绝。

- publisher 与 id 使用最多 48 位小写英文、数字和分隔连字符，字母开头。version 固定三段数字。protocol.min/max 必须包含 1。dependencies 精确指定 publisher、id、version，不自动拉取，拒绝循环。安装时 id 和经 NFKC、小写处理的 name 分别唯一，不能借安装覆盖旧版本。
- service.kind 为 service 或 node-agent；mode 为 external（runtime=remote，无 entry）或 managed（runtime=node22，必须给 entry）。transport 为 socket 或 http；realtime 声明实时连接需求。health 是相对服务根的路径；credentialRef 是插件内凭据别名。地址、密钥、数据根均不由包指定。data.version 为正整数。
- entries 含 id、title、slot、page、permissions；slot 为 apps、composer、plus、sidebar、session、message、settings、card。tools 含 id、description、effect（read/write）、permissions。两类不能同时为空，各自 id 唯一，分发时须按插件和类别区分。
- permissions 可声明 workspace:read、workspace:write、data:write、network:request、process:pty、node:manage（仅节点）。动作权限不能超出总声明。只读工具不接受写入、终端或节点管理权限。声明不保证服务行为安全，也不代替运行时隔离和逐次授权。

验证：`node --experimental-strip-types --test test/plugin-manifest-test.mts test/plugin-package-test.mts`。
