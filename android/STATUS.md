# Aldera 1.4.0

内嵌 ZeroTier 使用 libzt 用户态 TCP 套接字。WebView 通过手机的回环地址访问 Aldera，Android 的 VPN 通道留给 Clash。Clash 正在运行时，Aldera 会尝试为自身选择可用的 Wi-Fi 或移动数据网络来建立 ZeroTier 连接。

- `127.0.0.1:(10000+port)` 转发到配置里的电脑 ZeroTier 地址 `host:port`（默认 `10.252.221.218:4781`）。
- 启动应用时自动连接 ZeroTier。首次启动内嵌连接时，应用从旧数据目录迁移 ZeroTier 节点身份，沿用该节点的网络授权。

点左侧悬浮球可以展开操作轮盘，轮盘只有一个「刷新」按钮。悬浮球可以沿左侧上下拖动。连接失败时，应用会显示重试按钮。ADB 连接可用时，可用 `adb install -r android/pimobile.apk` 覆盖安装。

授予 Android 通知权限后，Aldera 在后台实时监听回合完成。正在查看该会话时会静默，普通返回后，通知监听继续运行。应用代码在任务划除回调中也继续监听，但部分厂商系统会同时强行停止应用。系统强行停止期间的完成事件不会在下次启动时补发。监听时通知栏会显示低优先级的连接状态。

应用定期检查当前服务的 HTTP 连通性。连续失败或检测到手机换网后，会自动重建内嵌 ZeroTier 转发。轮盘的「刷新网页」也会先检查连接。

应用在前台服务存活期间保留已打开的 WebView。普通返回再进入会复用网页及其连接；系统回收或强行停止整个应用进程后需要重新同步。真机验证发现，该 vivo 的最近任务划除会触发 single-cleaner 强行停止，因此该操作仍会终止监听和网页。

## 构建

使用 libzt 的 `a707ea6ae0910efdc1125d04758c411e2e9ea4f9` 提交以及它固定的子模块版本。准备好 CMake、Android NDK 27 和项目已有的 APK 构建工具链后执行以下命令。 [libzt 源码](https://github.com/zerotier/libzt/tree/a707ea6ae0910efdc1125d04758c411e2e9ea4f9)

先复制并修改客户端配置（不提交到仓库，`client-config.json` 已在 `.gitignore`）：

```sh
cp android/client-config.example.json android/client-config.json
# 编辑 host / port / networkId / moonId；token 可直接填在配置的 token 字段，
# 或设置 PI_MOBILE_TOKEN 环境变量，或保留 tokenFile 指向服务器生成的 token 文件
bash android/build-apk.sh          # 产物：android/pimobile.apk
```

也支持其他配置路径：`PI_MOBILE_ANDROID_CONFIG=/path/to/client.json bash android/build-apk.sh`。

- `token` 优先级：`PI_MOBILE_TOKEN` 环境变量 > 配置里的 `token` > `tokenFile`（默认 `~/.pi-mobile/token`）。
- `networkId` 是 1-16 位十六进制 ZeroTier 网络 ID；`moonId` 可留空关闭 moon。
- 仓库不包含 `android/app/src/main/jniLibs/**/*.so`，换机器构建前先用 `build-zt.sh` 生成或把 `libzt.so` / `libpimobile_zt.so` 放到 `android/app/src/main/jniLibs/arm64-v8a/`。

```sh
bash android/build-zt.sh /path/to/libzt
bash android/build-apk.sh
```

2026-12-02 补测：仅按 Home 保留后台约 45 秒后，曾观察到 TCP 连接丢失，应用主进程仍存活。1.2.7 增加通知流心跳判断，流仍活跃时避免 HTTP 探测失败触发转发重建；回到前台会立即重连已关闭的网页 WebSocket。当前移动数据环境下，复测出现前台连接电脑服务也超时，长时间后台保持仍未验收通过。

2026-12-03 修复：1.3.0 曾在 SessionSocket.deliver 将大会话拼成完整 JavaScript 时内存溢出。1.3.1 将接收消息暂存到缓存文件，每次最多向网页提供 32768 个字符，并限制等待处理的大消息数量。实际 SessionSocket 在 160 MiB Java 堆、关闭紧凑字符串的回归测试中，完整传输了含中文和 emoji 的 24 MiB 消息。

1.3.2 将网页 HTML、JavaScript、样式和图标打包为 APK 资源，通过原本的回环地址加载；API 和会话仍经内嵌 ZeroTier 连接电脑。修复分块读取结束条件，兼容 JavaScript 中的 null、undefined 和空字符串，并移除原生应用对网络 Service Worker 的依赖。真机已确认在会话连接断开时仍显示网页主页及恢复状态；移动链路下会话完整同步仍待验收。

1.4.0 新版客户端首次只加载最近最多 40 条、约 192 KiB 以内的历史，更早的消息通过稳定条目 ID 游标分批读取。单条大于 24 KiB 的历史内容显示按需加载入口，原始内容保持完整。会话 WebSocket 协商压缩，历史 HTTP 接口支持 gzip，缓存记录对应的历史游标。用约 76 MiB 的真实会话验证，首次 JSON 从约 26.4 MB 减至 65.7 KB，压缩后含握手约 17.4 KB。USB 真机在切换到 4780 后约 4.3 秒处理完首屏。
