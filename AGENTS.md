# Aldera Repository Guidelines

面向在本仓库工作的人和 AI agent。对外产品名是 Aldera；包名、`~/.pi-mobile` 和 `PI_MOBILE_*` 等 `pi-mobile` 标识是兼容存量，不要为改名移动数据或改换存量路径。

## Architecture Boundaries

- 宿主只通过 `server/agent/pi.mts` 加载已安装的 `@aldebaran638/pi-runtime` 编译产物；不得从其他仓库源码、内部路径或源码解析器引入运行时。
- 主程序不导入 `apps/*-gateway` 的运行源码。独立网关是独立仓库，版本、测试和发布各自维护，接入走插件协议与固定版本依赖。
- 容器扩展只使用容器内公开的扩展 API。任务、实验室、灵感、容器编排和网络规则属于平台。
- 私有数据、密钥、令牌、Cookie 和个人会话不进入仓库。

## Plugin & Security Rules

- 插件安装前必须校验来源、完整性和包清单；页面、工具与管理权限分别批准，AI 工具默认不授权。
- 停用或卸载插件不停止外部服务、不删除私有数据；重装不自动恢复授权；外部服务必须由用户提供或明确授权。
- 托管更新先隔离验证候选，新增权限单独批准，失败保留上一版本。签名私钥永不提交仓库。
- 本仓库只做 GitHub 源码部署，不发布 npm 包，不新增开源许可。

## Pre-commit Verification

改动后按影响范围运行：

- `npm run check:architecture`
- `npm --prefix frontend run typecheck`（改了前端时）
- 受影响的测试（`node --test test/<name>.mts`，前端用 `npm --prefix frontend test` 或 `npm --prefix frontend exec -- vitest run test/<name>`）
- `node tools/preflight.mjs`（用临时 HOME 与随机端口的隔离预检，不替换在线服务）

详细安装、测试矩阵和上线边界见 `docs/getting-started.md` 与 `docs/dev-conventions.md`；本地可选代理/preload 配置见 `docs/networking.md`。

## Style & UI Gates

- 前端分层：`frontend/src/ui/{common,layout,overlays}` 是零业务依赖的底座层，`frontend/src/features/` 与 `frontend/src/screens/` 是业务层。业务组件不得写裸 `<button>` / `<input>`，统一用 `ui/common/Controls` 等底座控件；门禁在 `frontend/test/uiArchitecture.test.ts` 与 `frontend/tools/check-architecture.mjs`。
- 交互规则见 `docs/frontend-rules.md`：状态画在对象上、选择保持、就地编辑、每步有反馈、面板不超过两级。
- 界面改动在 320 / 390 / 768 宽度验证；全站视觉检查按 `minimalist-frontend-ui` 技能执行（`scripts/check_motion.py` 与五档视口浏览器检查）。
- 提交信息简洁、技术化，不用表情；只提交本次改动涉及的文件。
