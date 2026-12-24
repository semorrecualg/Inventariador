# Etapa 5 — baixar os votos do plugin ML Kit para 2

> Para quem tem uma máquina com **JDK** e **Android SDK**. Esta folha não muda
> código agora: descreve o trabalho. A etapa está bloqueada desde 23/12/2026
> porque o limite vive no Java do plugin, não na app.
>
> Agenda: [AGENDA_LEITOR_CODIGOS.md](AGENDA_LEITOR_CODIGOS.md) · Validação de
> campo: [CHECKLIST_TESTE_CAMPO_SCANNER.md](CHECKLIST_TESTE_CAMPO_SCANNER.md) ·
> Medição: [MEDICAO_LEITOR.md](MEDICAO_LEITOR.md)

---

## 1. O que se vai mudar, e onde

O plugin `@capacitor-mlkit/barcode-scanning` só entrega um código depois de o
ver **10 vezes** com o mesmo valor. Esse limite está em Java, dentro do plugin:

- Ficheiro: `node_modules/@capacitor-mlkit/barcode-scanning/android/src/main/java/io/capawesome/capacitorjs/plugins/mlkit/barcodescanning/BarcodeScanner.java`
- Linha 454, dentro de `voteForBarcodes`:

```java
Integer votes = voteForBarcode(barcode);
if (votes >= 10) {                       // passa a: if (votes >= 2)
    barcodesWithEnoughVotes.add(barcode);
}
```

O contador é um `HashMap<String, Integer>` com o texto cru como chave
(`barcodeRawValueVotes`). Cada `rawValue` tem o seu número de votos. O mapa é
limpo só em `stopScan` (linha 143). O método `voteForBarcode` devolve `1` quando
o código não tem `rawValue` — com o limite 10 ou com o limite 2, um código sem
`rawValue` nunca passa.

A app **não muda**: ela já recebe o evento `barcodesScanned`, já compara a
etiqueta normalizada e já tem a guarda de repetição. Baixar o limite só faz a
primeira entrega chegar mais cedo.

## 2. O que a máquina precisa

| Item | Versão | Como confirmar |
|---|---|---|
| JDK | 21 (o do build atual; 17 costuma servir) | `java -version` |
| Android SDK | plataforma e build-tools do projeto | `echo $ANDROID_HOME` |
| Node | do `.nvmrc` (≥ 22) | `node -v` |
| Gradle | vem pelo wrapper do projeto | `./gradlew -v` em `android/` |

Sem `ANDROID_HOME` apontado para um SDK instalado, o `./gradlew` falha antes de
compilar.

## 3. Fixar a versão do plugin

**Já está feito.** O `package.json` e o `package-lock.json` pedem
`"@capacitor-mlkit/barcode-scanning": "6.2.0"` exato. O `^` deixava entrar
6.3.x ou 6.4.x, e o patch feito sobre 6.2.0 deixaria de aplicar.

O script `scripts/check-mlkit-votes.cjs` (comando `npm run check:mlkit-votos`)
falha se alguém voltar a pôr um intervalo de versões. O comando também corre no
`npm run portoes`.

Antes de mexer, confirmar o ponto de partida:

1. `npm ci --legacy-peer-deps` e `npm run check:mlkit-votos`.
2. `npx cap sync android`.
3. `./gradlew assembleDebug` em `android/`, sem alterações. O APK tem de sair
   assim. Este é o ponto de partida.

## 4. Passo a passo do fork

### 4.1 Criar o fork

1. Abrir `https://github.com/capawesome-team/capacitor-mlkit`. É um monorepo: o
   plugin está em `packages/barcode-scanning`.
2. Criar o fork em `https://github.com/semorrecualg/capacitor-mlkit`.
3. No fork, criar o ramo `gbr/votos-2` a partir da etiqueta da versão usada
   (a 6.2.0, ou a 6.2.x que o `package-lock.json` mostrar).

### 4.2 Editar

No ramo `gbr/votos-2`:

1. Abrir `packages/barcode-scanning/android/src/main/java/io/capawesome/capacitorjs/plugins/mlkit/barcodescanning/BarcodeScanner.java`.
2. Trocar `if (votes >= 10)` por `if (votes >= 2)`.
3. Não mexer em mais nada. Sem mudar o mapa, sem mudar `stopScan`.

### 4.3 Publicar o fork

O fork é um monorepo, por isso `npm install <url-do-fork>` não funciona: o
`package.json` da raiz do repositório não é o do plugin. Escolher uma das vias.

**Via A — pacote npm próprio (recomendada para durar).**

1. Na raiz do fork: `npm ci`. Construir o pacote com o script de `build` de
   `packages/barcode-scanning` (ver o `package.json` desse diretório).
2. Em `packages/barcode-scanning`: `npm pack`. Sai um `.tgz` com o `dist` e o
   `android`. Confirmar que o `.tgz` tem o `android/.../BarcodeScanner.java`
   com o `2`.
3. Publicar com um nome próprio, por exemplo `@gbr/barcode-scanning`, na mesma
   versão com um sufixo (`6.2.0-gbr.1`). Um pacote com scope precisa de conta
   npm com acesso ao scope.
4. Na app: `npm install @gbr/barcode-scanning@6.2.0-gbr.1`.
5. Trocar o import. São poucos sítios: `src/components/NativeScanner.tsx`
   (import dinâmico e tipos), `src/utils/mlkitScanner.ts` (nomes dos formatos) e
   `android/app/capacitor.build.gradle` + `android/capacitor.settings.gradle`
   (o Gradle aponta para o diretório do pacote).

**Via B — patch sobre `node_modules` (mais rápida para experimentar).**

O patch já está escrito e commitado:
`patches/@capacitor-mlkit+barcode-scanning+6.2.0.patch`. Ele troca uma só linha,
`if (votes >= 10)` por `if (votes >= 2)`, no `BarcodeScanner.java` do plugin
6.2.0. Foi gerado a partir do `.tgz` publicado do 6.2.0, não do fork.

O patch está **ativo**: o `patch-package` está nas `devDependencies` e o
`postinstall` do `package.json` corre `node scripts/postinstall.cjs &&
patch-package`. Cada `npm ci` ou `npm install` volta a aplicar o patch.

Para confirmar numa instalação nova:

1. `npm ci --legacy-peer-deps`.
2. `npm run check:mlkit-votos`. A linha `estado:`
   tem de dizer **«plugin instalado com o limite 2 (patch aplicado)»**. Se disser
   «limite 10 (patch por aplicar)», o `patch-package` não correu.
3. O Gradle compila o Java a partir de `node_modules` (ver
   `android/capacitor.settings.gradle`, linha 12), por isso o patch chega ao
   APK sem mais nada. O `npx cap sync android` não apaga o patch.

O script não precisa de JDK nem de Android SDK. Ele falha se a versão do plugin
sair de 6.2.0, se o patch ganhar outra alteração, se a linha dos votos mudar de
10 → 2, ou se o Java instalado deixar de ter as linhas que o patch espera.

O que o patch **não** faz: o mapa `barcodeRawValueVotes` continua a ser limpo só
em `stopScan` (linha 143). Zerar os votos quando o texto muda e guardar o texto
do primeiro voto continuam por decidir depois de medir.

A via B não deixa o fork no histórico do Git e depende de o `node_modules` estar
sempre instalado com o mesmo `package-lock.json`. A via A é a única que aguenta
uma atualização do plugin sem se refazer.

## 5. Compilar o APK

1. `npm run build` em `Inventariador-main/`.
2. `npx cap sync android`.
3. `cd android && ./gradlew assembleDebug` (ou `assembleRelease` conforme o
   processo atual). O APK sai em `android/app/build/outputs/apk/`.
4. Alternativa sem máquina local: o workflow `.github/workflows/android-build.yml`
   constrói o APK sob demanda. Nesse caso o fork ou o `patches/` tem de estar no
   ramo que o workflow usa.

O workflow confirma o patch antes de compilar. O passo **«Verificar patch dos
votos (ML Kit a 2 votos)»** corre `npm run check:mlkit-votos` e falha se a saída
não tiver «limite 2 (patch aplicado)». Sem esse passo, um patch por aplicar
produzia um APK com o limite 10 e o build ficava verde.

**Já corrido no runner.** No run
[51490936791](https://github.com/semorrecualg/Inventariador/actions/runs/51490936791),
commit `8c7459d` em `main`, o passo passou com sucesso. O log mostra
`@capacitor-mlkit/barcode-scanning@6.2.0 ✔` no `patch-package` e
«estado: plugin instalado com o limite 2 (patch aplicado)». O build inteiro
terminou com sucesso e publicou o APK.

Erros comuns neste passo:

| Erro | Causa provável |
|---|---|
| `SDK location not found` | `ANDROID_HOME` vazio ou `android/local.properties` sem `sdk.dir` |
| `Unsupported class file major version` | JDK demasiado novo ou antigo para o Gradle do projeto |
| `Could not find @gbr/barcode-scanning` | `npx cap sync android` não foi corrido depois do `npm install` |
| Patch não aplica (`patch-package` a falhar) | Versão do plugin mudou; falta fixar `6.2.0` exato |

## 6. Como validar

### 6.1 Antes do aparelho

1. `npm run lint`, `npx tsc --noEmit`, `npm test` e `npm run build`. Têm de ficar
   verdes. Nenhum teste da app compila Java, por isso estes portões provam só
   que a app não mudou.
2. `npx cap sync android` sem erro e `./gradlew assembleDebug` a produzir APK.

### 6.2 No aparelho, com números

A comparação é entre **dois APK no mesmo aparelho**: um com o limite 10 (o de
hoje) e um com o limite 2.

1. Gestor de Base → Diagnóstico de Leitura → **LIMPAR** antes de cada sessão.
2. Três sessões de 20 leituras: de perto, de longe (1 a 2 m), etiqueta inclinada.
   Registar em [MEDICAO_LEITOR.md](MEDICAO_LEITOR.md).
3. Anotar **«Arranque até à 1.ª leitura»** (ms) e o P95 nas duas versões. A meta é
   P95 abaixo de 500 ms.
4. Contar **plaquetas erradas gravadas**. A meta é zero em 60 leituras. Um número
   acima de zero com o limite 2 é motivo para subir para 3.
5. Correr **SC-17** do checklist (votos) e repetir **SC-06** a **SC-08** (caixa
   azul, zoom, ciclo da câmara). Um limite mais baixo entrega mais cedo: a caixa
   azul é o que impede a plaqueta vizinha de entrar.

### 6.3 Critério de aceitação da etapa

- A primeira leitura chega mais cedo do que com o limite 10, medido nas três
  sessões.
- Zero plaquetas erradas em 60 leituras.
- Nenhuma regressão em SC-06, SC-07, SC-08 e SC-17.

## 7. Riscos e o que fazer

| Risco | Efeito | Resposta |
|---|---|---|
| Dois votos aceitam leitura parcial de código longo | valor truncado | subir para 3 e registar |
| Votos guardados entre aproximações | um código visto uma vez conta de novo minutos depois | limpar o mapa quando o quadro não tem códigos, ou pôr idade máxima no voto |
| Código sem `rawValue` | nunca atinge 2 votos, tal como com 10 | a app já usa `displayValue` como recurso (etapa 7) |
| Fork preso a 6.2.x | fica sem correções novas do plugin | rever o fork a cada atualização e repetir a validação |

## 8. Como reverter

1. `git revert` do commit que mexeu no `package.json` e no `patches/` (via B), ou
   `npm install @capacitor-mlkit/barcode-scanning@6.2.0` (via A).
2. `npx cap sync android`.
3. `./gradlew assembleDebug`.
4. Confirmar no diagnóstico que o tempo até à primeira leitura voltou ao valor
   anterior. Se voltou, a reversão está feita.
