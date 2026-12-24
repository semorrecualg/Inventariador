#!/usr/bin/env bash
# Instala a cadeia de build Android nesta máquina (JDK 21 + Android SDK 34).
# Não precisa de sudo e não escreve fora de $TOOLCHAIN_DIR (por omissão $HOME/android-tc).
#
#   bash scripts/setup-android-local.sh
#
# No fim, imprima as variáveis com:
#   source "$TOOLCHAIN_DIR/env.sh"
set -euo pipefail

TOOLCHAIN_DIR="${TOOLCHAIN_DIR:-$HOME/android-tc}"
# Versão fixa (21.0.13.1+2): com o link "latest" do Adoptium o JDK mudava sem
# ninguém pedir e o build deixava de ser reproduzível.
JDK_VERSION="${JDK_VERSION:-21.0.13.1+2}"
JDK_URL="${JDK_URL:-https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jdk_x64_linux_hotspot_21.0.13.1_2.tar.gz}"
CMDLINE_URL="${CMDLINE_URL:-https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip}"
SDK_PACKAGES=("platform-tools" "platforms;android-34" "build-tools;34.0.0")

mkdir -p "$TOOLCHAIN_DIR"
cd "$TOOLCHAIN_DIR"

# 1. JDK 21 — exigido pelo Gradle 8.11.1 e pelo AGP do Capacitor 6.
if [ ! -x "$TOOLCHAIN_DIR/jdk21/bin/java" ]; then
  echo "→ JDK $JDK_VERSION (Temurin)"
  curl -sSL -o jdk21.tar.gz "$JDK_URL"
  tar xzf jdk21.tar.gz
  mv jdk-21* jdk21
  rm -f jdk21.tar.gz
else
  echo "→ JDK 21 já presente"
fi

# 2. cmdline-tools — a única forma oficial de instalar o SDK sem Android Studio.
if [ ! -x "$TOOLCHAIN_DIR/sdk/cmdline-tools/latest/bin/sdkmanager" ]; then
  echo "→ cmdline-tools"
  curl -sSL -o cmdline-tools.zip "$CMDLINE_URL"
  mkdir -p sdk/cmdline-tools
  unzip -q cmdline-tools.zip -d sdk/cmdline-tools
  mv sdk/cmdline-tools/cmdline-tools sdk/cmdline-tools/latest
  rm -f cmdline-tools.zip
else
  echo "→ cmdline-tools já presentes"
fi

export JAVA_HOME="$TOOLCHAIN_DIR/jdk21"
export ANDROID_HOME="$TOOLCHAIN_DIR/sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"

# 3. Pacotes do SDK — licenças aceites em modo não interativo.
# `yes` morre com SIGPIPE (141) quando o sdkmanager acaba: sem pipefail, isso
# não conta como falha do script.
SDKMANAGER="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
set +o pipefail
yes | "$SDKMANAGER" --sdk_root="$ANDROID_HOME" --licenses > /dev/null 2>&1 || true
yes | "$SDKMANAGER" --sdk_root="$ANDROID_HOME" "${SDK_PACKAGES[@]}" > /dev/null || true
set -o pipefail

if [ ! -d "$ANDROID_HOME/platforms/android-34" ] || [ ! -d "$ANDROID_HOME/build-tools/34.0.0" ]; then
  echo "O sdkmanager não instalou platform 34 e build-tools 34.0.0." >&2
  exit 1
fi

cat > "$TOOLCHAIN_DIR/env.sh" <<EOF
export JAVA_HOME="$JAVA_HOME"
export ANDROID_HOME="$ANDROID_HOME"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export ANDROID_USER_HOME="\$HOME/.android"
export PATH="\$JAVA_HOME/bin:\$ANDROID_HOME/platform-tools:\$PATH"
EOF

echo "Pronto. JDK: $("$JAVA_HOME/bin/java" -version 2>&1 | head -1)"
echo "SDK: $ANDROID_HOME"
echo "Carregue as variáveis com: source \"$TOOLCHAIN_DIR/env.sh\""
