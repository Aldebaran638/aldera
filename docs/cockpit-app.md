# Cockpit 选装接入

复用已部署的 Cockpit 网页版（支持 `pi-embed` 和 `/api/mobile/snapshot`）。Mobile 不再直接读取 `mobile.grant`，仅放置文件不会显示入口。

## 部署与授权

- 只适用于相互信任的 Mobile 登录用户，授权对整个实例生效。独立适配服务与 Cockpit 同机、同一 Unix 用户。主机授权须另行批准；保留现有 `~/.cockpit-mobile/mobile.grant`（目录 0700、文件 0600），自定义路径时两者使用同一个 `COCKPIT_MOBILE_GRANT`。
- 由管理员为适配服务单独设置随机 `COCKPIT_GATEWAY_TOKEN`，不得使用主机授权、配对码或模型密钥。Node 22.22 运行 `node apps/cockpit-gateway/gateway.mts`。回环监听 `COCKPIT_GATEWAY_PORT`（默认 4787）；`COCKPIT_WEB_PORT`（默认 18474）与 `COCKPIT_WEB_STATE_DIR` 必须对应现有网页管理台，不是模型端口。
- 接入包为 `apps/cockpit-gateway/aldera/` 下 `plugin.json`、`ui/access.html` 的标准文本包。经批准导入后，在插件详情连接适配服务。连接只检查服务鉴权，不读取账号。不要把凭据发到聊天或日志。
- 「允许管理账号和号池」打开原版自适应管理台，首次进入会配对，可能替换已有网页配对。写入结果未知时先核对，不自动重放。
- 「允许读取额度」只在查看额度时读取本机快照，使用匿名账号标识，不配对、不触发上游刷新。两种权限独立，不提供 AI 工具。

撤销入口权限后下次请求拒绝；隐藏图标不等于撤权。停用或卸载不停止管理台或模型服务，不注销账号、不改号池和路由，重连需重新授权。删除主机授权文件也会拒绝后续访问；不会擦除已显示的数据或撤回已发出的操作。

**模型依赖**：已配置为通过 Cockpit 模型网关调用的模型（如 Cockpit-GPT）仍依赖该外部网关的 API 地址、密钥和号池，不依赖管理插件。停用插件只断开管理和额度读取；在管理台点击「停止服务」则会中断这些模型请求，不能用它代替停用插件。
