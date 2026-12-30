# 主仓外插件示例

这两个目录不参与 Mobile 构建，也不需要修改 `package.json` 或 Vite 配置。它们只依赖 v1 清单协议：

- `icon-clock`：带 `apps` 入口的页面插件。页面运行在平台沙箱中，只通过私有关闭消息离开。
- `time-tool`：无页面的纯工具插件，只有一个只读工具声明。

## 打包、安装、连接和移除

在 Aldera 仓库根目录的私密 Bash 终端执行。用密码管理器生成 32 字节随机值（64 个小写十六进制字符），保留供接入时使用。服务只监听回环，不读取模型或用户数据。只打包下方示例目录，不要把凭据或配置放进去。

```sh
out=$(mktemp -d)
node tools/plugin-bundle.mjs docs/plugin-examples/icon-clock "$out/example-clock.json"
node tools/plugin-bundle.mjs docs/plugin-examples/time-tool "$out/example-time-tool.json"
printf '接入包目录：%s\n' "$out"
read -rs -p '时钟令牌: ' CLOCK_TOKEN; echo
CLOCK_TOKEN="$CLOCK_TOKEN" node docs/plugin-examples/clock-service.mjs
```

默认地址为 `http://127.0.0.1:4795`，冲突时用 `CLOCK_PORT` 指定空闲端口。将 JSON 传给自己的客户端，打开 `/#/plugins` → 导入本地接入包 → 选择时钟包 → 点插件详情里的连接操作。填写服务地址和刚才的令牌，点「连接并检查」，再点「显示入口」。展开侧栏「应用」→ Example clock，可查看打开页面时的本地时间；按 Close 通过私有通道关闭。此流程不要求 AI 授权。

纯工具包可以接同一个服务，单独允许 AI 使用后，新会话可调用 `now` 获取 UTC 时间。服务只处理带令牌的 `GET /health` 和 `POST /invoke`。结束时先停用、卸载并保留数据，再在示例服务的独立终端按 Ctrl+C 并 `unset CLOCK_TOKEN`。

接入包只能声明能力，不能声明服务地址、密钥、安装脚本或宿主文件路径。发布版本还必须由官方签名目录提供独立的发布者、来源、版本和 SHA-256 记录；本地导入不是官方信任来源。
