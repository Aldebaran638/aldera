# 统一插件入口

- 清单的 `entries` 声明槽位（apps、composer、plus、settings、inbox、notification 等）。
- 服务端 `PluginRuntime.entries()` 返回已经授权且连接可用的全部入口；`/api/apps` 同时给出 `entries` 和兼容的 `pages`（只含 apps 槽位）。
- 前端 `PluginEntriesProvider` 把入口按槽位分发给宿主：输入区工具行、加号托盘、侧栏应用列表、设置页、会话收件箱和完成通知区。每个宿主保留原生入口，只追加属于自己槽位的插件案件；图标、触控尺寸、行布局和返回浮层由宿主统一实现。
- 页面打开仍走一次性节点授权后的沙箱浮层；没有授权或停用后入口不出现，已打开的页面由服务端拒绝和撤下。
- 验证：`test/plugin-management-test.mts`（槽位登记与撤权）、`frontend/test/pluginEntries.test.tsx`（槽位过滤与原生入口保留）、`test/plugin-slots-ui-test.mjs`（真实 Chromium 六个宿主位置 + 弹层）。
