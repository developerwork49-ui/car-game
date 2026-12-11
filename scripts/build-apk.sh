#!/usr/bin/env bash
# Build the Android APK without Gradle.
#
# Pipeline: web bundle -> aapt (resources + R.java) -> javac -> d8 -> aapt
# (package + assets) -> zipalign -> apksigner.
#
# Gradle + the Android Gradle Plugin need 1.5-2 GB of RAM and x86_64-only
# aapt2 binaries; this pipeline peaks at a few hundred MB and runs on arm64
# Chromebooks (Debian packages: openjdk-17-jdk-headless aapt zipalign apksigner)
# as well as on stock GitHub Actions runners (uses $ANDROID_HOME build-tools).
#
# Env overrides: ANDROID_JAR, AAPT, ZIPALIGN, APKSIGNER, D8_JAR, KEYSTORE,
#                KEYSTORE_PASS, KEY_ALIAS, SKIP_WEB_BUILD=1
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CACHE="${CARBUILD_CACHE:-$HOME/.cache/carbuild}"
OUT="$ROOT/build/apk"
DIST="$ROOT/dist"
mkdir -p "$CACHE"

log() { printf '\033[1;36m[apk]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[apk] ERROR:\033[0m %s\n' "$*" >&2; exit 1; }

# ---------- locate tools ----------
latest_build_tools() {
  [ -n "${ANDROID_HOME:-}" ] && [ -d "$ANDROID_HOME/build-tools" ] || return 1
  ls -1 "$ANDROID_HOME/build-tools" | sort -V | tail -1
}
BT=""
if v="$(latest_build_tools 2>/dev/null)"; then BT="$ANDROID_HOME/build-tools/$v"; fi

find_tool() { # name
  local n="$1"
  if [ -n "$BT" ] && [ -x "$BT/$n" ]; then echo "$BT/$n"; return; fi
  command -v "$n" 2>/dev/null || true
}

AAPT="${AAPT:-$(find_tool aapt)}"
ZIPALIGN="${ZIPALIGN:-$(find_tool zipalign)}"
APKSIGNER="${APKSIGNER:-$(find_tool apksigner)}"
[ -n "$AAPT" ] || die "aapt not found (apt install aapt, or set ANDROID_HOME)"
[ -n "$ZIPALIGN" ] || die "zipalign not found"
[ -n "$APKSIGNER" ] || die "apksigner not found"
command -v javac >/dev/null || die "javac not found (apt install openjdk-17-jdk-headless)"

if [ -z "${ANDROID_JAR:-}" ]; then
  for c in "${ANDROID_HOME:-/nonexistent}/platforms/android-34/android.jar" "$CACHE/android.jar"; do
    [ -f "$c" ] && ANDROID_JAR="$c" && break
  done
fi
if [ -z "${ANDROID_JAR:-}" ]; then
  log "downloading android-34 platform jar"
  tmp="$(mktemp -d)"
  curl -fsSL https://dl.google.com/android/repository/platform-34-ext7_r03.zip -o "$tmp/p.zip"
  unzip -q -j "$tmp/p.zip" "*/android.jar" -d "$CACHE"
  rm -rf "$tmp"
  ANDROID_JAR="$CACHE/android.jar"
fi

D8_CMD=()
if [ -n "$BT" ] && [ -x "$BT/d8" ]; then
  D8_CMD=("$BT/d8")
else
  D8_JAR="${D8_JAR:-$CACHE/r8.jar}"
  if [ ! -f "$D8_JAR" ]; then
    log "downloading r8/d8 8.5.35"
    curl -fsSL https://dl.google.com/android/maven2/com/android/tools/r8/8.5.35/r8-8.5.35.jar -o "$D8_JAR"
  fi
  D8_CMD=(java -Xmx512m -cp "$D8_JAR" com.android.tools.r8.D8)
fi

log "aapt:      $AAPT"
log "android:   $ANDROID_JAR"
log "d8:        ${D8_CMD[*]}"

# ---------- web bundle ----------
if [ "${SKIP_WEB_BUILD:-0}" != "1" ]; then
  log "building web bundle"
  (cd "$ROOT" && node scripts/build-web.mjs)
fi
[ -f "$DIST/index.html" ] || die "dist/index.html missing - web build failed?"

# ---------- android build ----------
rm -rf "$OUT"
mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex" "$OUT/assets/www"
cp -r "$DIST/." "$OUT/assets/www/"

MANIFEST="$ROOT/android/AndroidManifest.xml"
RES="$ROOT/android/res"

log "generating R.java"
"$AAPT" package -f -m -J "$OUT/gen" -M "$MANIFEST" -S "$RES" -I "$ANDROID_JAR"

log "compiling java"
find "$ROOT/android/java" "$OUT/gen" -name '*.java' > "$OUT/sources.txt"
javac -J-Xmx384m -nowarn -source 8 -target 8 -encoding UTF-8 \
  -bootclasspath "$ANDROID_JAR" -classpath "$ANDROID_JAR" \
  -d "$OUT/classes" @"$OUT/sources.txt" 2>&1 | grep -v "bootstrap classpath\|^warning\|^1 warning\|source value 8\|target value 8\|obsolete options\|-Xlint:-options" || true
[ -n "$(find "$OUT/classes" -name 'MainActivity.class')" ] || die "javac failed"

log "dexing"
"${D8_CMD[@]}" --release --min-api 24 --lib "$ANDROID_JAR" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')

log "packaging"
# Already-compressed formats are stored as-is (-0) so they stream straight
# out of the APK without a second inflate.
"$AAPT" package -f -M "$MANIFEST" -S "$RES" -A "$OUT/assets" -I "$ANDROID_JAR" \
  -0 glb -0 ktx2 -0 bin -0 wasm -0 png -0 jpg \
  -F "$OUT/unaligned.apk"
(cd "$OUT/dex" && "$AAPT" add "$OUT/unaligned.apk" classes.dex >/dev/null)

log "aligning"
"$ZIPALIGN" -f -p 4 "$OUT/unaligned.apk" "$OUT/aligned.apk"

# ---------- signing ----------
KEYSTORE="${KEYSTORE:-$CACHE/debug.keystore}"
KEYSTORE_PASS="${KEYSTORE_PASS:-android}"
KEY_ALIAS="${KEY_ALIAS:-androiddebugkey}"
if [ ! -f "$KEYSTORE" ]; then
  log "creating local debug keystore at $KEYSTORE (never committed)"
  keytool -genkeypair -keystore "$KEYSTORE" -storepass "$KEYSTORE_PASS" -keypass "$KEYSTORE_PASS" \
    -alias "$KEY_ALIAS" -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Solace Bay Debug,O=Solace Bay,C=US" >/dev/null 2>&1
fi

VERSION="$(node -p "require('$ROOT/package.json').version")"
FINAL="$ROOT/build/SolaceBay-$VERSION.apk"
log "signing"
"$APKSIGNER" sign --ks "$KEYSTORE" --ks-pass "pass:$KEYSTORE_PASS" --key-pass "pass:$KEYSTORE_PASS" \
  --ks-key-alias "$KEY_ALIAS" --min-sdk-version 24 --out "$FINAL" "$OUT/aligned.apk"
"$APKSIGNER" verify --min-sdk-version 24 "$FINAL"

rm -f "$OUT/unaligned.apk" "$OUT/aligned.apk"
log "OK -> $FINAL ($(du -h "$FINAL" | cut -f1))"
