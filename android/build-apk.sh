#!/usr/bin/env bash
# 手工构建 Aldera APK(不依赖 Gradle/Kotlin)。
# 工具链: aapt2 + javac + d8 + zipalign + apksigner, 全在 home 目录(无 root)。
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"   # android/
JDK="$(cat $HOME/.jdk17path)"
export PATH="$JDK/bin:$PATH"   # d8/zipalign/apksigner 是脚本, 会调 PATH 里的 java
SDK="$HOME/android-sdk"
BT="$SDK/build-tools/34.0.0"
AAR="$SDK/platforms/android-34/android.jar"
SRC="$DIR/app/src/main"
WORK="$DIR/build"
rm -rf "$WORK"; mkdir -p "$WORK/compiled" "$WORK/rgen" "$WORK/classes" "$WORK/dex"

echo "==> [1/6] aapt2 compile (资源)"
"$BT/aapt2" compile --dir "$SRC/res" -o "$WORK/compiled/res.zip"

echo "==> [2/6] aapt2 link (manifest+资源 → base.apk, 生成 R.java)"
"$BT/aapt2" link -o "$WORK/base.apk" -I "$AAR" \
  --manifest "$SRC/AndroidManifest.xml" \
  --java "$WORK/rgen" \
  "$WORK/compiled/res.zip"

# Client settings come from client-config.json (template: client-config.example.json).
# The token is never echoed or committed; PI_MOBILE_TOKEN overrides the config token.
mkdir -p "$WORK/private/com/aldebaran/pimobile"
python3 - "$DIR" "$WORK/private/com/aldebaran/pimobile/LocalBuildConfig.java" <<'PYCFG'
import json, os, pathlib, re, sys
root = pathlib.Path(sys.argv[1])
out = pathlib.Path(sys.argv[2])
config_path = pathlib.Path(os.environ.get("PI_MOBILE_ANDROID_CONFIG") or root / "client-config.json")
if not config_path.is_file():
    sys.exit(f"缺少客户端配置：{config_path}\n请先复制 {root / 'client-config.example.json'} 为 client-config.json，并修改 host/port/networkId/moonId/token")
try:
    cfg = json.loads(config_path.read_text(encoding="utf-8"))
except Exception as error:
    sys.exit(f"客户端配置不是有效 JSON：{config_path}（{error}）")
if not isinstance(cfg, dict):
    sys.exit("客户端配置必须是 JSON 对象")
host = cfg.get("host")
if not isinstance(host, str) or not host.strip() or len(host) > 253:
    sys.exit("client-config.json: host 必须是非空主机名/IP")
host = host.strip()
port = cfg.get("port")
if isinstance(port, str) and port.isdigit():
    port = int(port)
if not isinstance(port, int) or isinstance(port, bool) or not (1 <= port <= 65535):
    sys.exit("client-config.json: port 必须是 1-65535 的整数")
def hex_long(value, name, allow_empty):
    text = str(value or "").strip().lower()
    if text.startswith("0x"):
        text = text[2:]
    if not text and allow_empty:
        return "0L"
    if not re.fullmatch(r"[0-9a-f]{1,16}", text):
        sys.exit(f"client-config.json: {name} 必须是 1-16 位十六进制数")
    return "0x" + text + "L"
network = hex_long(cfg.get("networkId"), "networkId", False)
moon = hex_long(cfg.get("moonId"), "moonId", True)
token = os.environ.get("PI_MOBILE_TOKEN") or str(cfg.get("token") or "").strip()
if not token:
    token_file = os.path.expanduser(str(cfg.get("tokenFile") or "~/.pi-mobile/token"))
    try:
        token = pathlib.Path(token_file).read_text(encoding="utf-8").strip()
    except OSError:
        pass
if not token:
    sys.exit("缺少服务端 token：在 client-config.json 填 token，或设置 tokenFile / 环境变量 PI_MOBILE_TOKEN")
out.write_text(
    "package com.aldebaran.pimobile;\n"
    "final class LocalBuildConfig {\n"
    f"    static final String TOKEN = {json.dumps(token)};\n"
    f"    static final String HOST = {json.dumps(host)};\n"
    f"    static final int PORT = {port};\n"
    f"    static final long NETWORK = {network};\n"
    f"    static final long MOON = {moon};\n"
    "}\n",
    encoding="utf-8",
)
print(f"  配置：{config_path} → {host}:{port} / network {network} / moon {moon or 'off'}")
PYCFG

echo "==> [3/6] javac (MainActivity + CompletionService + RelayService + ZTProxy + R.java → classes)"
"$JDK/bin/javac" -source 1.8 -target 1.8 -nowarn \
  -classpath "$AAR:$DIR/libs/*" -d "$WORK/classes" \
  "$WORK/rgen/com/aldebaran/pimobile/R.java" \
  "$WORK/private/com/aldebaran/pimobile/LocalBuildConfig.java" \
  "$SRC/java/com/aldebaran/pimobile/MainActivity.java" \
  "$SRC/java/com/aldebaran/pimobile/CompletionService.java" \
  "$SRC/java/com/aldebaran/pimobile/SessionSocket.java" \
  "$SRC/java/com/aldebaran/pimobile/RelayService.java" \
  "$SRC/java/com/aldebaran/pimobile/FrontendShell.java" \
  "$SRC/java/com/aldebaran/pimobile/ZTProxy.java"

echo "==> [4/6] d8 (classes → classes.dex)"
"$BT/d8" --lib "$AAR" --min-api 24 --output "$WORK/dex" \
  "$DIR/libs/Java-WebSocket-1.6.0.jar" "$DIR/libs/slf4j-api-2.0.6.jar" \
  $(find "$WORK/classes" -name '*.class')

echo "==> [5/6] 把 classes.dex + jniLibs 的 .so 塞进 APK (Python zipfile)"
python3 - "$WORK/base.apk" "$WORK/dex/classes.dex" "$SRC/jniLibs" <<'PY'
import zipfile, sys, shutil, os
apk, dex, jnilibs = sys.argv[1], sys.argv[2], sys.argv[3]
tmp = apk + ".tmp"
with zipfile.ZipFile(apk, 'r') as zin, zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zout:
    for item in zin.infolist():
        zout.writestr(item, zin.read(item.filename))
    with open(dex, 'rb') as f:
        zout.writestr("classes.dex", f.read())
    for so in ("libzt.so", "libpimobile_zt.so"):
        path = os.path.join(jnilibs, "arm64-v8a", so)
        zout.write(path, "lib/arm64-v8a/" + so)
        print("  + lib/arm64-v8a/" + so)
shutil.move(tmp, apk)
print("  classes.dex 已注入")
PY

echo "==> [6/6] zipalign + apksigner 签名"
"$BT/zipalign" -f 4 "$WORK/base.apk" "$WORK/aligned.apk"
KS="$DIR/debug.keystore"
if [ ! -f "$KS" ]; then
  "$JDK/bin/keytool" -genkeypair -v -keystore "$KS" -storepass android -keypass android \
    -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Android Debug,O=Android,C=US" 2>/dev/null
fi
"$BT/apksigner" sign --ks "$KS" --ks-pass pass:android --key-pass pass:android \
  --out "$DIR/pimobile.apk" "$WORK/aligned.apk"
"$BT/apksigner" verify --print-certs "$DIR/pimobile.apk" 2>&1 | head -3
echo ""
echo "✓ 构建完成: $DIR/pimobile.apk ($(stat -c%s "$DIR/pimobile.apk") bytes)"
