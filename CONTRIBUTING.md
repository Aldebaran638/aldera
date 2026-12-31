# 贡献指南

先提 issue 说明复现路径、预期行为和变更范围，确认可行性与代码权属后再提交补丁。本仓库为保留所有权利的源码项目；提交贡献前请确认你同意你的修改按仓库现行许可交付，且不含他人代码或凭据。

## 修改前

- 读 `AGENTS.md`、[前端交互规范](docs/frontend-rules.md) 和 [开发规范](docs/dev-conventions.md)。
- 不要在 issue、PR 或测试夹具里放真实令牌、会话、Cookie 或未脱敏截图。
- 保持改动小范围：一个 PR 只处理一个明确问题，避免顺手重构无关文件。

## 提交前自检

```sh
npm run check:architecture
npm --prefix frontend run typecheck
npm run build:frontend
node tools/preflight.mjs
```

改了哪一部分就补跑对应的测试：

- 后端/脚本：`node --test test/<name>.mts`
- 前端：`npm --prefix frontend exec -- vitest run test/<name>`

改动界面时在 320 / 390 / 768 宽度检查，并按 `minimalist-frontend-ui` 跑布局动效检查；涉及插件、容器或凭据边界时，说明隔离验证方法和证据。

## 提交信息

简洁、技术化，不用表情。本仓库不发布 npm 包，也不接受只改依赖锁而没有说明的 PR。
