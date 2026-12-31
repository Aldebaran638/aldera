# 网络与本地启动选项

`run.sh` 只处理端口和 Pi 配置目录，不内置个人代理、私网补丁或代理绕过列表。需要额外环境时，在仓库根目录放一个不提交的 `.env`（已写入 `.gitignore`），启动时会自动读取：

```sh
# .env
PI_BYPASS_PRIVATE_NETWORK=1
NO_PROXY="localhost,127.0.0.0/8,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,169.254.0.0/16,::1"
no_proxy="$NO_PROXY"
ALDERA_PRELOAD_SCRIPT="$HOME/.local/lib/pi/private-network.cjs"
```

- 只有设置了 `ALDERA_PRELOAD_SCRIPT`（或 `PI_PRIVATE_NETWORK_SCRIPT`）且文件存在时，`run.sh` 才把 `--require` 加进 `NODE_OPTIONS`；不设置就不注入。
- `.env` 由 bash 直接 source，写成 `KEY=VALUE`。不要把令牌、Cookie、私钥或真实内网地址提交进仓库。
- `HTTPS_PROXY`、`HTTP_PROXY` 等按常规由 shell 继承，本仓库不预设代理。内网模型线路的运行说明见 `docs/getting-started.md`。
