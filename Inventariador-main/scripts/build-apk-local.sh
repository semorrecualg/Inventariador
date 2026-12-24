#!/usr/bin/env bash
# Gera o APK de debug nesta máquina, sem passar pelo GitHub.
# Pré-requisito: bash scripts/setup-android-local.sh (JDK 21 + Android SDK 34).
#
#   bash scripts/build-apk-local.sh
#
# O APK sai em apk-novo/ com a versão do package.json e o SHA-256.
# Precisa de VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no ambiente; sem elas o
# app arranca em modo INTERNAL (offline) e este script para antes de construir.
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
TOOLCHAIN_DIR="${TOOLCHAIN_DIR:-$HOME/android-tc}"
cd "$APP_DIR"

if [ -f "$TOOLCHAIN_DIR/env.sh" ]; then
  # shellcheck disable=SC1090
  source "$TOOLCHAIN_DIR/env.sh"
fi

missing=""
[ -x "${JAVA_HOME:-}/bin/java" ] || missing="JDK (bash scripts/setup-android-local.sh)"
[ -n "${ANDROID_HOME:-}" ] && [ -d "$ANDROID_HOME/platforms" ] || missing="${missing:+$missing, }Android SDK (bash scripts/setup-android-local.sh)"
if [ -n "$missing" ]; then
  echo "Falta: $missing" >&2
  exit 1
fi

if [ -z "${VITE_SUPABASE_URL:-}" ] || [ -z "${VITE_SUPABASE_ANON_KEY:-}" ]; then
  echo "Falta VITE_SUPABASE_URL e/ou VITE_SUPABASE_ANON_KEY no ambiente — o APK sairia em modo INTERNAL." >&2
  exit 1
fi

HOST="$(node -e 'const b = (process.env.VITE_SUPABASE_URL || "").trim().replace(/^["\x27]|["\x27]$/g, "");
  const c = /^https?:\/\//i.test(b) ? b : `https://${b}`;
  try { console.log(new URL(c).host); } catch { process.exit(1); }')"

if [ ! -d node_modules ]; then
  echo "→ Dependências (npm install --legacy-peer-deps)"
  npm install --legacy-peer-deps
fi

echo "→ Bundle web"
npm run build

if [ ! -d android ]; then
  echo "→ Plataforma nativa (npx cap add android)"
  npx cap add android
fi

echo "→ Sincronização (npx cap sync android)"
npx cap sync android

# A chave do repositório é uma chave de DEBUG, com senhas públicas: é ela que
# mantém a identidade do app instalada (outra chave dá "App não instalado").
mkdir -p "$HOME/.android"
cp keystore/debug.keystore "$HOME/.android/debug.keystore"

echo "→ Gradle assembleDebug"
cd android
chmod +x gradlew
./gradlew assembleDebug --stacktrace \
  -Pandroid.injected.signing.store.file="$HOME/.android/debug.keystore" \
  -Pandroid.injected.signing.store.type=PKCS12 \
  -Pandroid.injected.signing.store.password=android \
  -Pandroid.injected.signing.key.alias=androiddebugkey \
  -Pandroid.injected.signing.key.password=android

cd "$APP_DIR"
APK="android/app/build/outputs/apk/debug/app-debug.apk"
BUILD_TOOLS="$(ls -1d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)"

unzip -t "$APK" > /dev/null
# Sem a credencial embutida o app arranca offline: falhar aqui, não no campo.
# A lista do bundle vai para um ficheiro: com pipefail, `grep -q` a sair cedo dá
# SIGPIPE ao unzip e a verificação falharia com a credencial presente.
BUNDLE_TMP="$(mktemp)"
trap 'rm -f "$BUNDLE_TMP"' EXIT
unzip -p "$APK" 'assets/public/assets/*.js' > "$BUNDLE_TMP"
grep -qF "$HOST" "$BUNDLE_TMP" || {
  echo "APK sem a URL do Supabase ($HOST) no bundle — modo INTERNAL." >&2
  exit 1
}
"$BUILD_TOOLS/apksigner" verify --print-certs "$APK" | head -2

VERSION="$(node -e "console.log(require('./package.json').version)")"
mkdir -p apk-novo
DEST="apk-novo/gbr-kardek-v${VERSION}-$(date +%Y%m%d)-local.apk"
cp "$APK" "$DEST"
sha256sum "$DEST" > "$DEST.sha256"
echo "APK: $APP_DIR/$DEST"
cat "$DEST.sha256"
