# AGENTS.md — Instruções para agentes neste repositório

Projeto: **GBR KARDEK – Inventariador** · Repositório: `github.com/semorrecualg/Inventariador` · Branch de release: `main`.

Este arquivo complementa `Inventariador-main/docs/GOVERNANCA.md`, que é a fonte de
verdade operacional. Em caso de conflito, **vence a governança**.

---

## 1. Regra de entrega: o GitHub é a fonte de verdade

O trabalho **não termina** num ficheiro editado localmente. Cada pedido concluído
tem de ficar visível no repositório remoto:

1. Trabalhar a partir de `main` atualizada (`git fetch origin` antes de começar).
2. Alterar, e **verificar** com os portões do § 4.
3. `git add` **apenas** dos ficheiros que pertencem ao pedido. Nunca arrastar
   alterações preexistentes do utilizador, ficheiros ignorados ou artefactos
   (`dist/`, `node_modules/`, zips).
4. Commit no padrão do repositório (§ 3).
5. Push para o remoto **no mesmo turno** — ramo de trabalho + Pull Request
   (§ 2). O utilizador tem de poder ver a alteração no GitHub sem pedir nada.
6. Reportar no fim: ramo, hash do commit, URL do PR e o resultado dos portões.

Nunca terminar uma tarefa com alterações só no disco. Se o push falhar, dizer
exatamente o que falhou — nunca simular sucesso nem inventar um hash.

Exceção: se o utilizador pedir explicitamente para **não** enviar, ou para
trabalhar apenas localmente, essa instrução prevalece nesse turno.

---

## 2. Fluxo git (obrigatório — governança § 5)

```
main ──▶ ramo de trabalho ──▶ commit ──▶ push ──▶ PR ──▶ CI verde ──▶ merge
```

- O PR para `main` é **obrigatório**; o merge só acontece quando o gate local (`npm run portoes`) é verde. O workflow de entrega do aparelho é `android-build.yml` (APK sob demanda), não um CI automático em cada push.
- `main` é a única branch de release — não criar branch de produção paralela.
- Nomes de ramo sugeridos: `agent/<escopo-curto>` ou `fix/<escopo>`,
  `feat/<escopo>`, `docs/<escopo>`.
- `git commit --no-verify` e `git push --no-verify` são **proibidos**.
- Sem `rebase`/`reset`/`clean` destrutivos, sem reescrever histórico, sem force-push.
- Nunca commitar segredos (§ 5).

## 3. Mensagens de commit

Padrão já usado no repositório, em português, imperativo, sem ponto final:

```
feat(escopo): descrição curta
fix(escopo): descrição curta
docs(escopo): descrição curta
chore(escopo): descrição curta
```

## 4. Portões de qualidade (verdes antes de abrir PR)

Executar dentro de `Inventariador-main/` (Node do `.nvmrc`, ≥ 22):

| Comando | Esperado |
|---|---|
| `npm run lint` | 0 erros, 0 warnings |
| `npx tsc --noEmit` | 0 erros |
| `npm test` | suíte unitária verde (Vitest) |
| `npm run build` | `dist/` gerado |
| `npm run verify:governanca -- --offline --ci` | 0 falhas — estrutura do repo e versão do `package.json` com entrada no `CHANGELOG.md` |

  > **Nota sobre build:** `npm run build` é gate manual antes do PR — não é executado
  > automaticamente no commit (`.husky/pre-commit`) nem no push (`.husky/pre-push`).
  > O gate automático de código é o pre-commit (lint + tsc + check:docs) e o de push
  > (verify:assets-removida + verify:governanca --offline --ci); o gate completo,
  > usado antes de abrir o PR, é `npm run portoes`.

- Só correr os portões que o pedido justifica; em alterações de código, no mínimo
  `lint` + `tsc`.
- O `verify:governanca --ci` é o modo de gate de PR (estrutura + versão ↔ CHANGELOG,
  governança § 9.1): valida estrutura e a regra versão ↔ CHANGELOG e trata ambiente e
  "branch atrás de `main`" como aviso. Sem `--ci`, o mesmo comando também verifica
  `VITE_SUPABASE_*` e exige a branch em dia — é o modo para a máquina local. Não existe
     mais um workflow de CI automático (agora removido) a correr esse passo em cada push: o
  gate de qualidade agora é `npm run portoes` rodado localmente (antes do PR); o único
  workflow de GitHub que permanece é `android-build.yml`, sob demanda. O hook de
  pre-push (.husky/pre-push) foi reduzido a dois passos — `verify:assets-removida`
  + `verify:governanca -- --offline --ci` — porque lint + tsc + check:docs já rodam
  no pre-commit (.husky/pre-commit); o gate completo continua sendo `npm run portoes`.
- Corrigir a causa de uma falha. É proibido mascarar com `eslint-disable`,
  `@ts-ignore`, asserções enfraquecidas ou saltar testes para "ficar verde".
- Os hooks Husky podem não estar instalados neste ambiente; mesmo assim os portões são
  obrigatórios — o CI reproduz exatamente os mesmos comandos. Hoje:
  - `.husky/pre-commit` = lint + tsc + check:docs (mais o shield SRE: proíbe
    eslint-disable/@ts-ignore/eslint-disable, SQL bruto no diff e
    window.location.reload()).
  - `.husky/pre-push` = verify:assets-removida + verify:governanca --offline --ci
    (o subconjunto intencional — ver o cabeçalho do ficheiro). O build NÃO é gate
    automático; veja § 4 nota sobre build.

## 5. Segredos

- `.env` e `.env.local` **nunca** são lidos, impressos ou commitados.
  Versionados: `.env.example` (template) e `.env.test` (só `VITE_ADMIN_EMAIL`).
- `service_role` e `GEMINI_API_KEY` jamais em variáveis `VITE_*`.
- Faltando uma credencial, indicar o nome da chave e pedir ao utilizador que a
  adicione nos Secrets — nunca colar valores em código, commits ou mensagens.

## 6. Topologia (não alterar sem tarefa dedicada)

```
Inventariador/                 ← raiz do repositório git (este AGENTS.md)
├── .nvmrc · .github/workflows/android-build.yml
└── Inventariador-main/        ← raiz do APP (package.json, vite, src, docs)
```

O app é **subdiretório** do repositório: é isso que os dois workflows assumem.
Não mover para a raiz; não criar `package.json` na raiz.

### Husky — gate de commit e de push (fonte de verdade: `Inventariador-main/.husky/`)

- **Fonte de verdade dos comandos:** `Inventariador-main/.husky/` (o app commita `pre-commit`,
  `pre-push` e `husky.sh` lá). O `postinstall` (scripts/postinstall.cjs) espelha esses comandos
  para `.husky/_/` (gitignorado), mas o que o hook **executa** são os irmãos commitados em
  `.husky/` (raiz): `.husky/pre-commit` (gate de commit) e `.husky/pre-push` (gate de push).
- **Wiring:** `core.hooksPath=.husky/_` (raiz, definido por husky install). Os stubs de hook
  (`.husky/_/pre-commit`, `.husky/_/pre-push`) são gitignados (`_/.gitignore: *`) e criados
  por `husky install`; cada stub sources `_/h` (também gitignore), que executa o respetivo
  irmão em `.husky/` (raiz). Os ficheiros em `_/` (stubs, `_/h`, `_/husky.sh`) são gitignrados
  e geridos por `npm install` (prepare → husky install + postinstall).
- **Commit gate** (`.husky/pre-commit`, raiz, commitado): cd Inventariador-main + SRE (grep em
  código: eslint-disable / @ts-ignore / SQL bruto / reload, **só em ficheiros de código** para
  não bloquear o próprio ficheiro de hook no bootstrap) + `npm run lint -- --max-warnings=0` +
  `npx tsc --noEmit` + `npm run check:docs` — espelho da fonte de verdade
  `Inventariador-main/.husky/pre-commit`.
- **Push gate** (`.husky/pre-push`, raiz, commitado): cd Inventariador-main + `npm run
  verify:assets-removida` + `npm run verify:governanca -- --offline --ci` (subconjunto
  intencional; ver o cabeçalho do ficheiro) — espelho da fonte de verdade
  `Inventariador-main/.husky/pre-push` (agora trimmed).

### Husky — gate de commit e de push (fonte de verdade: `Inventariador-main/.husky/`)

- **Fonte de verdade dos comandos:** `Inventariador-main/.husky/` (o app commita `pre-commit`,
  `pre-push` e `husky.sh` lá). O `postinstall` (scripts/postinstall.cjs) espelha esses comandos
  para `.husky/_/` (gitignorado), mas o que o hook **executa** são os irmãos commitados em
  `.husky/` (raiz): `.husky/pre-commit` (gate de commit) e `.husky/pre-push` (gate de push).
- **Wiring:** `core.hooksPath=.husky/_` (raiz, definido por husky install). Os stubs de hook
  (`.husky/_/pre-commit`, `.husky/_/pre-push`) são gitignados (`_/.gitignore: *`) e criados
  por `husky install`; cada stub sources `_/h` (também gitignore), que executa o respetivo
  irmão em `.husky/` (raiz). Os ficheiros em `_/` (stubs, `_/h`, `_/husky.sh`) são gitignrados
  e geridos por `npm install` (prepare → husky install + postinstall).
- **Commit gate** (`.husky/pre-commit`, raiz, commitado): cd Inventariador-main + SRE (grep em
  código: eslint-disable / @ts-ignore / SQL bruto / reload, **só em ficheiros de código** para
  não bloquear o próprio ficheiro de hook no bootstrap) + `npm run lint -- --max-warnings=0` +
  `npx tsc --noEmit` + `npm run check:docs` — espelho da fonte de verdade
  `Inventariador-main/.husky/pre-commit`.
- **Push gate** (`.husky/pre-push`, raiz, commitado): cd Inventariador-main + `npm run
  verify:assets-removida` + `npm run verify:governanca -- --offline --ci` (subconjunto
  intencional; ver o cabeçalho do ficheiro) — espelho da fonte de verdade
  `Inventariador-main/.husky/pre-push` (agora trimmed).
