# 插件中心（设置 → 管理插件）

- 后端 `GET /api/apps/plugins` 返回已安装插件的发布者、版本、摘要、声明、运行位置、状态、权限、数据占用、最近日志、缺失环境和可执行修复；不返回令牌、服务地址或本地路径。`GET /api/apps/plugins/catalog` 返回官方目录入口；未发布条目只展示，不提供安装。
- `POST /api/apps/plugins/action` 支持本地接入包导入、连接已有服务、启动已审核托管版本、探测、停用和卸载。仅同源已认证请求可用；令牌只从请求体传给本机后端，不进日志或响应，连接地址只允许 HTTPS 或回环 HTTP。
- 安装/卸载/停用沿用 04 的校验、授权、数据保留和优雅停止规则；错误响应不包含任意文件系统详情。
- 手机端在设置里进入插件中心：已安装/发现分页，详情浮层展示缺失环境、占用、权限、入口、最近日志和修复操作（连接表单、重新检查、停用、卸载确认）；导入本地提接入包后刷新列表。外部服务始终独立运行。
- 测试：`test/plugin-management-test.mts`、`test/plugin-status-test.mjs`、`frontend/test/pluginCenter.test.tsx`、`test/plugin-center-ui-test.mjs`（隔离构建 + 真实 Chromium 390/1440）。
