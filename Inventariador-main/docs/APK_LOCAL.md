# APK nesta máquina — JDK, SDK e build local

> Guia curto para quem precisa de gerar o APK sem esperar pelo GitHub.
> Para instalar no telemóvel, veja `docs/GUIA_APK.md`.

## 1. O que falta numa máquina nova

O build nativo não corre só com Node. Ele precisa de três coisas:

| O que | Versão | Porque é preciso |
|---|---|---|
| JDK | 21.0.13.1+2 (Temurin) | o Gradle 8.11.1 e o plugin Android do Capacitor exigem Java 21; a versão é fixa no script |
| Android SDK | platform 34, build-tools 34.0.0 | é a versão que o app compila (`compileSdkVersion 34`) |
| Gradle | 8.11.1 | o wrapper já traz a versão; o download é automático no primeiro build |

Sem JDK o comando falha com `java: command not found`. Sem o SDK falha com
`SDK location not found`. Não é preciso Android Studio.

## 2. Instalar a cadeia (uma vez por máquina)

```bash
cd Inventariador-main
bash scripts/setup-android-local.sh
```

O script não usa `sudo`. Ele guarda tudo em `android-tc`, dentro da pasta pessoal,
e aceita as licenças do SDK em modo não interativo. No fim escreve lá o ficheiro
env.sh, com `JAVA_HOME`, `ANDROID_HOME`, `ANDROID_SDK_ROOT` e `PATH`, para ser
carregado com ". ./env.sh" nessa pasta.

Para outra pasta, defina `TOOLCHAIN_DIR` antes de chamar o script.

## 3. Gerar o APK

```bash
cd Inventariador-main
source ~/android-tc/env.sh
export VITE_SUPABASE_URL=...  VITE_SUPABASE_ANON_KEY=...
bash scripts/build-apk-local.sh
```

O script faz o mesmo caminho do workflow `android-build.yml`:

1. `npm install --legacy-peer-deps` (só se faltar `node_modules`);
2. `npm run build` — o bundle web em `dist/`;
3. `npx cap sync android` — copia o bundle para a pasta nativa;
4. `./gradlew assembleDebug` — assina com `keystore/debug.keystore`;
5. confere o ZIP, a assinatura e a URL do Supabase dentro do APK.

O ficheiro fica em `apk-novo/gbr-kardek-v<versão>-<data>-local.apk`, com o
SHA-256 ao lado.

## 4. Regras que o build local não pode quebrar

- **A chave de assinatura é a mesma do repositório** (`keystore/debug.keystore`,
  alias `androiddebugkey`, senha `android`). Outra chave faz o telemóvel recusar
  a instalação por cima com «App não instalado».
- **Sem `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` o APK arranca offline.**
  Por isso o script para antes de construir quando elas faltam.
- **O `android/` não vai para o git** (está no `.gitignore`). Ele é gerado por
  `npx cap add android` e atualizado por `npx cap sync android`.

## 5. O que este caminho não faz

- Não substitui o workflow: o APK do GitHub continua a ser o oficial, com o
  resumo do run e o certificado.
- Não gera APK de release assinado para a Play Store.
- Não instala no telemóvel. Para isso, copie o APK e siga `docs/GUIA_APK.md`.
