# Aldera 接入包协议 v1

入口为 `server/plugins/package.mts` 的 `verifyPluginPackage`。只做安装前检查，既不落盘、执行或探测服务，也不授权。旧版 apps 子模块的试验清单不是 v1 安装包，不自动导入。

## 来源和载荷

调用者传入实际最终来源标识、原始字节、平台独立信任的发布记录、已安装清单列表。发布记录包含 source、publisher、id、version 和小写十六进制 sha256（完整原始字节）。来源必须精确匹配。记录应来自可信目录或管理员在包外确认的本地记录；不能从待安装包自取或自动信任首次下载的摘要。摘要不是发布者签名。下载、目录信任和本地确认由安装端负责。

v1 载荷为不超过 4 MiB 的 UTF-8 JSON 数组，每项 `[相对路径, 文本]`。只允许一份 `plugin.json`（最多 64 KiB）、声明的 `ui/名称.html` 和托管服务的 `service/名称.mjs`，名称只用小写字母、数字、下划线和连字符。无压缩包解压、符号链接、安装脚本、权限位或任意目录。安装器必须在平台新建的私有空目录独占写入已校验内容，不能从外部目录重新取文件。

## 清单

参考 `test/fixtures/plugin-clock/plugin.json`（外部纯工具）和 `test/plugin-manifest-test.mts`（托管节点页面）。`server/plugins/manifest.mts` 为可执行定义，未列字段拒绝。

- publisher 与 id 使用最多 48 位小写英文、数字和分隔连字符，字母开头。version 固定三段数字。protocol.min/max 必须包含 1。dependencies 精确指定 publisher、id、version，不自动拉取，拒绝循环。安装时 id 和经 NFKC、小写处理的 name 分别唯一，不能借安装覆盖旧版本。
- service.kind 为 service 或 node-agent；mode 为 external（runtime=remote，无 entry）或 managed（runtime=node22，必须给 entry）。transport 为 socket 或 http；realtime 声明实时连接需求。health 是相对服务根的路径；credentialRef 是插件内凭据别名。地址、密钥、数据根均不由包指定。data.version 为正整数。
- entries 含 id、title、slot、page、permissions；slot 为 apps、composer、plus、sidebar、session、message、settings、card、inbox、notification。tools 含 id、description、effect（read/write）、permissions。两类不能同时为空，各自 id 唯一，分发时须按插件和类别区分。
- permissions 可声明 workspace:read、workspace:write、data:write、network:request、process:pty、node:manage（仅节点）。动作权限不能超出总声明。只读工具不接受写入、终端或节点管理权限。声明不保证服务行为安全，也不代替运行时隔离和逐次授权。

验证：`node --experimental-strip-types --test test/plugin-manifest-test.mts test/plugin-package-test.mts`。

## 执行与页面隔离

- 平台只启动独立审核白名单中的确切摘要；安装摘要、来源和启用决定不能把未审核第三方脚本变成托管进程。第三方服务连接用户已部署的外部实例。
- 入口页面仅由已授权且当前启用的插件提供。页面按声明编号读取，不接收任意路径或网址；停用或撤权后立即停止提供。服务暂时离线时保留已批准入口作为重新连接提示，但工具调用与页面操作拒绝执行。页面 HTML 不含凭据。
- 手机以不透明来源的沙箱 iframe 显示页面：只允许脚本，不允许顶层导航、弹窗、表单、外部资源、网络请求和各浏览器权限。页面只能收到一个向宿主发送关闭信号的私有端口；全局窗口消息不控制宿主。Android 原生注入桥存在时不显示插件页面，改用系统浏览器。

## 连接恢复

主体统一保存和恢复插件连接，插件不需要为每次 Aldera 升级实现交接。安全更新时，主体把仍有效的连接、页面许可和工具授权交给同一安装摘要的新进程；进程替换不会自动重放已发出的调用。冷启动只有在用户明确选择记住连接和授权后才恢复，临时会话授权不会落盘。停用、撤权、卸载或重装清除对应恢复状态；服务离线时保留已批准入口并继续周期探测，调用仍被拒绝。恢复状态位于宿主私有目录，不由插件包提供，不进入页面、日志或模型请求。

## 插件看板

插件中心「发现」页列出官方签名目录和当前检出的本地包。官方只允许通过公钥校验的发布物安装；本地包只从当前安装的 `apps/*/aldera` 固定目录读取清单与其引用的文本文件。有效本地包可直接安装，缺源码显示需获取插件，损坏的已知包不提供安装；本地包与官方发布摘要一致时只在官方栏显示，源码领先或尚未发布时才单独出现。安装动作本身不启动、不连接、不启用，也不授予页面或 AI 权限。

## 官方发布

当前 5 个接入包的签名目录位于 `catalog/plugins/`，公钥固定在 `server/plugins/official-catalog.mts`，私钥保存在 `~/.pi-mobile/catalog-signing-key.pem`（0600，不提交）。插件内容变化后先提升 `plugin.json` 版本，再运行 `node tools/publish-plugins.mjs` 重新打包、写发布记录并签名；提交 `catalog/plugins/`。发布流程只处理清单、页面文本和发布记录，不启动或连接服务。
