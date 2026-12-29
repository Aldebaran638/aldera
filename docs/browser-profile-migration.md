# 浏览器资料备份、迁移与回退

工具：`tools/browser-profile-migrate.mjs`（可 import 也可 CLI）：

```bash
node tools/browser-profile-migrate.mjs inspect --profile <dir>
node tools/browser-profile-migrate.mjs backup --source <old-profile> --backup <backup-root>
node tools/browser-profile-migrate.mjs migrate --source <old-profile> --target <DATA_DIR>/chromium-profile --backup <backup-root>
node tools/browser-profile-migrate.mjs rollback --record <backup-root>/migration-<id>.json
```

行为：

- 操作前检查 `SingletonLock`（同主机存活 PID）与 `DevToolsActivePort` 的本地 CDP 响应；任一资料正在被进程使用就拒绝，备份/迁移根目录还用 `.migration.lock` 独占锁阻止并行复制。
- 迁移先复制完整备份，再复制到目标旁的 staging 目录并原子改名；忽略 `Singleton*`/`DevToolsActivePort` 运行时文件。源资料保持不动，作为回退。
- 每次迁移写 `migration-<id>.json` 记录源/目标/备份/文件数与大小；回退检查双方未被占用，把目标改名到 `*.rolledback-<id>` 保留证据并从旧资料继续。
- 旧 `BrowserHost` 与网关统一使用 `--password-store=basic`，优雅关闭等待落盘，确保测试站 Cookie/LocalStorage 随资料复制保留。
- 测试：`test/browser-profile-migration-test.mts` 用隔离临时目录与测试站完成 旧浏览器登录 → 备份/迁移 → 独立网关读取登录并连续执行脚本化模型操作 → 运行中拒绝复制 → 停止回退 → 旧浏览器继续读取同一登录；生产 profile 不参与。
