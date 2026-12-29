# 插件托管与页面隔离

- 托管启动需平台独立审核的精确发布摘要；普通安装摘要和用户启用决定不能绕过它。第三方服务默认连接已部署的外部实例，不执行包中脚本。
- 页面只按已批准的插件编号提供；停用、撤权或连接掉线立即消失。响应带沙箱策略，不包含凭据或后端地址。
- 手机用不透明来源 iframe 显示页面，仅允许脚本；禁止联网、外部资源、弹窗、顶层导航、浏览器权限和嵌套 frame。页面仅收到关闭自己的私有端口；全局窗口消息不控制宿主。存在 Android 注入桥时页面不显示。
- 验证：`test/plugin-page-test.mts`、`test/plugin-status-test.mjs`、`test/pluginSandbox.test.tsx`、`test/plugin-isolation-browser-test.mjs`（真实 Chromium）。
