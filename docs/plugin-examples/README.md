# 主仓外插件示例

这两个目录不参与 Mobile 构建，也不需要修改 `package.json` 或 Vite 配置。它们只依赖 v1 清单协议：

- `icon-clock`：带 `apps` 入口的页面插件。页面运行在平台沙箱中，只通过私有关闭消息离开。
- `time-tool`：无页面的纯工具插件，只有一个只读工具声明。

## 打包、安装、连接和移除

在 Pi Mobile 仓库根目录执行：

```sh
node tools/plugin-bundle.mjs docs/plugin-examples/icon-clock /tmp/example-clock.json
node tools/plugin-bundle.mjs docs/plugin-examples/time-tool /tmp/example-time-tool.json
```

随后在手机插件中心选择「导入本地接入包」。导入只安装声明和页面/工具文件，不启动服务，也不授权 AI。对两个包分别选择「连接已有服务」并提供已部署服务的回环或 HTTPS 地址；连接检查成功后，页面入口或工具才可按权限单独批准。卸载选择「卸载并保留数据」，平台不会停止外部服务。

接入包只能声明能力，不能声明服务地址、密钥、安装脚本或宿主文件路径。发布版本还必须由官方签名目录提供独立的发布者、来源、版本和 SHA-256 记录；本地导入不是官方信任来源。
