# Governança — Ambiente Local ↔ GitHub ↔ Supabase

> **Documento único** de governança operacional do GBR KARDEK – Inventariador.
> Responde a três perguntas: **onde o código vive**, **como ele chega ao GitHub** e
> **como ele fala com o Supabase**.
>
> **Última verificação:** 2026-11-02 · **App:** v2.6.0 · **Baseline local:** Dexie v7
> Complementa (não substitui) `SPEC.md`, `ARCHITECTURE.md`, `RBAC_GOVERNANCA.md` e
> `SCHEMA_BASELINE.md` — ver § 11.

---

## 1. Fonte única de verdade

| Item | Fonte canônica | Regra |
|---|---|---|
| Código | `github.com/semorrecualg/Inventariador` · branch `main` | Nenhuma cópia paralela. O diretório local de trabalho é `E:\Inventariador_11_2026\Inventariador` |
| Versão | `Inventariador-main/package.json` → `version` | Nenhum outro arquivo chumbra versão. Workflows leem daqui |
| Runtime | `.nvmrc` (Node 22.22.2, versão exacta) + `engines` no `package.json` | Dev e o workflow do APK usam a mesma versão, lida do `.nvmrc`. Node 20 chegou ao EOL em 2026-04; jsdom 30 + undici do lockfile exigem Node ≥ 22 |
| Variáveis | `.env.example` (template) / `.env` (local, gitignored) | Ver § 3 |
| Schema local | `docs/SCHEMA_BASELINE.md` (Dexie v7) | Congelado; `schemaBaseline.test.ts` quebra se mudar |
| Schema nuvem | `docs/supabase_bootstrap.sql` | Idempotente; é o único DDL autorizado |
| Papéis e permissões | `docs/RBAC_GOVERNANCA.md` + `src/services/rbacService.ts` | RBAC é código, não configuração de banco |
| Qualidade | `npm run portoes` (local) + `.github/workflows/android-build.yml` (APK sob demanda) | O gate de qualidade é `npm run portoes` (lint · tipos · testes · build) rodado localmente antes de cada PR; o APK continua em `android-build.yml`, sob demanda, e o build nativo automático de cada commit foi removido.
| **Este documento** | `docs/GOVERNANCA.md` | Índice e regras dos três elos |

---

## 2. Topologia do repositório

```
Inventariador/                  ← raiz do repositório git
├── .nvmrc                      ← Node 22.22.2 fixo (lido pelo workflow do APK)
├── .github/workflows/
│   └── android-build.yml       ← APK debug (Capacitor), sob demanda
└── Inventariador-main/         ← raiz do APP (package.json, vite, src, docs)
```

**O app é um subdiretório do repositório.** Isso é intencional e assumido pelo workflow do APK (`defaults.run.working-directory: Inventariador-main`).

> ⚠️ **Não mova o app para a raiz** sem uma tarefa dedicada: são ~330 arquivos e
> quebra CI, APK e metade dos links de documentação. O achatamento só vale
> com PR único e janela de release.

Arquivos na **raiz do app** (`Inventariador-main/`): `.env.example`, `.env.test`
(versionado), `dist/` e `node_modules/` (ignorados). Qualquer `package.json` novo
na raiz do repositório é erro — os órfãos herdados foram removidos.

---

## 3. Ambientes e variáveis

| Variável | Local (`.env`) | APK (`android-build`) | Segredo? |
|---|---|---|---|
| `VITE_SUPABASE_URL` | obrigatória p/ modo nuvem | secret (workflow do APK) | publishable |
| `VITE_SUPABASE_ANON_KEY` | obrigatória p/ modo nuvem | secret (workflow do APK) | **publishable** |
| `VITE_SUPABASE_SCHEMA` | `public` | default | não |
| `VITE_ADMIN_EMAIL` | obrigatória | idem (workflow do APK) | não |
| `VITE_ENVIRONMENT` | `development` / `production` | `production` | não |
| `VITE_PROTHEUS_API_URL` | opcional | — | não |

**Modo do banco** é derivado, nunca configurado à mão:
`isInternalMode = !(VITE_SUPABASE_URL && VITE_SUPABASE_ANON_KEY)`.
Sem as duas → **INTERNAL** (100% offline). Presentes → **SUPABASE**.

> Consequência prática: um build sem credenciais é *silenciosamente offline*.
> Por isso o `verify:governanca` (§ 8) e o checklist de release (§ 9) existem.

Arquivos de ambiente:

| Arquivo | Versionado | Conteúdo |
|---|---|---|
| `.env.example` | **sim** | template; chave publishable (`sb_publishable_...`) |
| `.env` / `.env.local` | **não** | configuração real da máquina |
| `.env.test` | **sim** | apenas `VITE_ADMIN_EMAIL` — ver § 6 |

---

## 4. Política de segredos

1. **Publishable** (pode aparecer no bundle): `VITE_SUPABASE_URL`, a chave do app —
   **publishable key** `sb_publishable_...` (formato atual) ou anon key JWT (projetos
   antigos) — e `VITE_ADMIN_EMAIL`. Ela é pública por design do Supabase; a proteção
   real é **RLS** (§ 7).
2. **Secret** (nunca no cliente, nunca em `VITE_*`): `service_role`,
   senhas, tokens de CI. Vai em *Settings → Secrets* (GitHub) ou no `.env` local.
3. `service_role` **jamais** em variável `VITE_*`: tudo que tem esse prefixo é embutido
   no JS público. Uma `service_role` no front = banco inteiro exposto.
4. Rotação: trocar a chave no painel → atualizar os secrets do GitHub → `npm run
   verify:governanca` → um build de validação. Nunca rotacione sem os dois lados.
5. `.env` nunca é commitado. O `.gitignore` da raiz bloqueia `.env` e `.env.*`,
   com exceção explícita de `Inventariador-main/.env.test` (sem segredos).

---

## 5. Fluxo de trabalho no git

```
dev local ──commit──▶ branch ──PR──▶ portões locais verdes ──merge──▶ main
                                                     └──▶ APK só sob demanda (§ 9.1)
```

1. Branch de trabalho a partir de `main` atualizada (`git fetch` antes).
2. Commits no padrão já usado no repositório: `feat(escopo):`, `fix(escopo):`,
   `docs(escopo):`, `chore(escopo):` — em português, imperativo, sem ponto final.
3. **PR obrigatório** para `main`. O merge só acontece quando o gate local (`npm run portoes`) é verde; o CI de entrega do aparelho é o `android-build.yml`.
4. O hook `pre-commit` (Husky) roda `npm run lint` + `npx tsc --noEmit` + `npm run check:docs` e bloqueia
   mascaramento (`eslint-disable`, `@ts-ignore`), SQL bruto no diff e
   `window.location.reload(`.
   **`git commit --no-verify` é proibido.** Ele foi a causa dos 7 erros de lint que
   chegaram em `main` antes da Fase B; o CI agora reproduz o mesmo comando, então
   burlar o hook só transfere o vermelho para o PR.
5. `main` é a única branch de release. Não existe branch de produção paralela.

---

## 6. Portões de qualidade

Obrigatório estar verde **localmente e no CI** antes de abrir PR:

| Comando | Esperado |
|---|---|
| `npm run lint` | 0 erros, 0 warnings (`--max-warnings 0`) |
| `npx tsc --noEmit` | 0 erros |
| `npm test` | suíte unitária verde |
| `npm run build` | `dist/` gerado |
| `npm run check:docs` | 0 referências quebradas |
| `npm run verify:assets-removida` | 0 regressos ao terceiro espelho local |
| `npm run verify:governanca -- --offline --ci` | 0 falhas (modo PR) |
| `npm run portoes` | todos os acima, em sequência — é o gate de qualidade local antes de cada PR

### Suíte hermética (importante)

`src/services/rbacService.ts` captura `VITE_ADMIN_EMAIL` **no load do módulo**
(`const OWNER_EMAIL = ...`), antes de qualquer `vi.stubEnv`. Sem valor, os testes de
soberania do proprietário caem (`rbacService`, `routingTenantIsolation`).

Por isso **`Inventariador-main/.env.test` é versionado** com apenas
`VITE_ADMIN_EMAIL=semorr@gmail.com` — o Vite o carrega no modo `test`.

> Regra: todo teste novo que dependa de configuração de ambiente usa `.env.test`.
> **Nunca** resolva isso com `eslint-disable` nem com `process.env` espalhado.

---

## 7. Supabase — conexão e uso

**Projeto de referência:** `mpulmonxbcpqjxouzvuc` · `https://mpulmonxbcpqjxouzvuc.supabase.co`

### 7.1 Estado atual (2026-11-02) — conectado

Projeto ativo e verificado: DNS resolve, `AUTH /health` responde `200` e as quatro
tabelas essenciais (`assets`, `user_permissions`, `inventory_config`, `audit_logs`)
respondem `200` para a chave do app.

**Formato da chave:** este projeto usa a **publishable key** (`sb_publishable_...`),
o formato novo do Supabase que substituiu a anon key JWT. Ela vai no campo
`VITE_SUPABASE_ANON_KEY` (o nome da variável foi mantido para não quebrar builds) e
continua sendo pública por design. A **secret key** (`sb_secret_...`) / `service_role`
nunca entra em variável `VITE_*`.

> Histórico: o projeto anterior (`celiuyaycrnrhjuodydl`) morreu — `NXDOMAIN` em DNS
> público. Se algum ambiente (secrets do GitHub, máquina de outro dev) ainda
> apontar para ele, corrija antes de investigar sintomas de login.

### 7.2 Como reconectar (runbook)

1. Criar/restaurar o projeto no painel do Supabase e anotar **URL + chave do app**
   (Project Settings → API Keys: use a **publishable key**, `sb_publishable_...`;
   a anon key JWT ainda funciona em projetos antigos).
2. Atualizar `Inventariador-main/.env.example` (template) e o `.env` local.
3. Rodar `docs/supabase_bootstrap.sql` no SQL Editor (idempotente).
4. Conferir tabelas: `assets`, `user_permissions`, `inventory_config`, `audit_logs`,
   `tenants`, `filial`. Se houver legado incompatível, ver cabeçalho do bootstrap.
5. Cadastrar `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` em *GitHub → Settings →
   Secrets* (usados pelo workflow do APK, `android-build.yml`).
6. Rodar `npm run verify:governanca` (§ 8) e fazer um login real de teste.

### 7.3 Uso e limites

- **Multi-tenant:** todo dado é escopado por `tenantid` (+ `filial`). Upsert de
  ativos usa `onConflict('tenantid, id')` — nunca `id` sozinho.
- **RBAC é do app** (`rbacService.ts`); a nuvem não decide papel.
- **RLS:** `assets`, `user_permissions`, `asset-photos` e as tabelas de operação
  (`inventory_config`, `unit_configs`, `audit_logs`, `locations`, `campaigns`,
  `campaign_snapshots`, `asset_logs`, `base_generation`) estão limitadas ao
  contrato do perfil (`public.tenant_visible`), com `role = 'MASTER'` a
  atravessar contratos; `anon` perdeu o privilégio de tabela em todas. A trilha,
  os logs por ativo e os laudos são append-only. Ver
  `docs/supabase_rls_assets_permissoes.sql` e
  `docs/supabase_rls_tabelas_restantes.sql`.
- **Tabelas legadas e fora do bootstrap:** `docs/supabase_rls_tabelas_legadas.sql`
  fecha, de forma condicional (`to_regclass`), `tenants`, `filial`,
  `camposAlterados` e `unit_gps_data` (legado sem uso pelo app) e o módulo
  patrimonial (`chart_of_accounts`, `asset_groups`, `ncm_classifiers`,
  `asset_movements`, `asset_depreciation_history`, `log_inventario_termico`).
  Retira também a `anon` o privilégio em **todas** as tabelas e sequências de
  `public`. Fica uma pendência de revisão: `unit_names(text)` continua
  executável por `anon` (devolve só os nomes distintos de filial do contrato
  indicado) — revogar se o seletor de unidades não correr antes do login.
- **Views:** uma view sem `security_invoker = true` corre como dono e atravessa o
  RLS das tabelas por baixo. O bloco AUDITORIA do script das tabelas legadas
  lista-as e gera o comando a aplicar.
- **Migrações:** apenas os `scripts/*.sql` versionados, sempre idempotentes e com
  backup/export antes. `DROP TABLE` só com backup e aviso no PR.
- **Backup:** exportar pelo painel (Database → Backups) antes de qualquer DDL e
  antes de releases que mudem schema.

---

## 8. Verificação automatizada

```bash
npm run verify:governanca              # git + env + Supabase (rede)
npm run verify:governanca -- --offline # só git + env (uso em modo INTERNAL)
npm run verify:governanca -- --use-example  # testa o host do .env.example
npm run verify:governanca -- --ci          # gate de PR (estrutura + changelog, sem ambiente)
npm run check:docs                     # links e referências dos docs (roda no CI)
```

`check:docs` percorre todos os `.md` do repositório e falha (exit `1`) em link
relativo ou referência de ficheiro que não exista. Referências declaradas como
planeadas («a criar», «Criar» em checklist, «planejada», «nunca foi criado») são
aceites **só quando o marcador está colado à referência** (antes ou depois dela):
a palavra solta noutro ponto da linha não isenta nada.

`verify:governanca` checa, em sequência: estrutura do repo → **versão do `package.json`
com entrada no `CHANGELOG.md`** (falha se faltar — governança § 9.1) →

**Topologia do PAINEL DE CONTROLE** (`topologiaPainelCongelada`, 2 testes
no passo de testes do CI): o overlay contém exatamente estes botões — 15
na vista completa, 2 na do auditor. Mover, duplicar ou acrescentar um botão
falha (controle negativo com botão intruso feito à mão no PR). É este o
portão automático da decisão de produto (o que vive onde).
branch/limpeza/fast-forward vs `origin/main` → presença das variáveis → REST + AUTH do
Supabase → tabelas essenciais. Antes de comparar, faz `git fetch origin main` para
atualizar a referência local; se o fetch falhar, escreve «não verificado» e não
diz quantos commits estão à frente ou atrás. Com `--offline` não faz fetch e
mostra o mesmo aviso de «não verificado».
**Nunca imprime valores de chaves**, apenas presença.

`--ci` é o modo de gate de PR: valida **estrutura** e **versão ↔ CHANGELOG**,
ignora ambiente/Supabase e trata "branch atrás de `main`" como aviso — num PR isso é
normal. O gate de qualidade agora é `npm run portoes` rodado localmente; não existe
mais um workflow de CI automático (agora removido) a correr esse passo em cada push.

Saída: `0` = governança íntegra · `1` = pelo menos uma falha (com o motivo).

Quando rodar: onboarding de máquina, antes de release, após trocar credenciais e
depois de qualquer mudança de infraestrutura. **Não** é step do CI por depender de
rede e de secrets — o CI garante o código; este script garante o **ambiente**.

---

## 9. Checklist de release

1. `git fetch` + `git switch main` + `git pull --ff-only`.
2. `npm ci --legacy-peer-deps`.
3. `npm run lint` · `npx tsc --noEmit` · `npm test` · `npm run build` — todos verdes.
4. `npm run verify:governanca` — sem falhas.
5. Versão em `package.json` + entrada no `CHANGELOG.md` (Keep a Changelog).
6. PR com o gate local verde (`npm run portoes`) e a validação no telemóvel via `android-build.yml` quando o PR toca menus/mapa → merge em `main`.
7. **APK só sob demanda** (§ 9.1); a entrega web fica no que for publicado a partir de `main`.
8. Conferir artefato: se o build deveria ser nuvem, validar que **não** caiu em
   INTERNAL (login Supabase funciona).
9. Tag + release no GitHub com o APK anexado (`SKILL.md` descreve o processo).

### 9.1 APK sob demanda

O `android-build.yml` **não dispara em push para `main`**: o APK nasce apenas
quando alguém o pede. Três gestos, e só três:

| Gesto | Quando usar |
|---|---|
| Actions → **Build Android APK** → **Run workflow** | pedido avulso — testar um commit/branch, validar instalação no campo |
| push de tag `v*` (`git tag v2.7.4 && git push origin v2.7.4`) | release oficial — a tag é o pedido |
| comentar **`/apk`** num pull request | validar o commit do PR no telemóvel; o job responde no PR com o link do run |
| etiqueta **`apk`** num pull request | o mesmo `/apk`, sem comentário — o gesto para PRs que tocam menus/mapa |

Regras:

1. O merge em `main` não produz mais CI automático — os workflows de CI
   automático e de anexo de artefacto (antes workflow-automático-ci e
   workflow-anexo-artefacto) foram removidos com este commit; o único workflow
   que permanece é `android-build.yml`, sob demanda. Nada de APK automático (era
   runner gasto e artefato que ninguém usava).
2. O workflow valida o que dói no campo e **falha em vez de publicar**: URL do
   Supabase embutida no bundle (senão o APK arranca em INTERNAL) e assinatura
   com o keystore estável (senão o Android recusa a instalação por cima).
   O SHA-256 do APK e do certificado sai no resumo do job.
3. Artefato fica disponível por 7 dias (`gbr-kardek-apk`). Para release, anexe o
   APK à tag no GitHub (passo 9) — o artefato do Actions expira.
4. **A chave de assinatura é fixa (§ 9.2).** Vive no repositório, sem passo
   manual; chave diferente = “O app não foi instalado”.
5. **`/apk` e a etiqueta `apk` exigem escrita no repositório.** O job valida a permissão
   (`admin`/`maintain`/`write`) antes de compilar e falha fechado; PR de fork não
   gera APK (o código não é do repositório). O build sai do **HEAD do PR**, não
   de `main`, e um pedido novo no mesmo PR cancela o anterior.
6. **PR que toca menus/mapa** (`MainMenu`, overlay do PAINEL, `AssetMap`,
   rotas): pôr a etiqueta `apk` (ou comentar `/apk`) e **validar no aparelho
   ANTES do merge, não depois**. O artefato (`gbr-kardek-apk`, 7 dias) é a
   prova do PR.
6. `workflow_dispatch` só aparece na lista de Actions quando este ficheiro já
   existe em `main`: no primeiro uso, faça o merge e peça o build a seguir. O
   mesmo vale para `/apk` — o GitHub lê o workflow da branch padrão.

### 9.2 Chave de assinatura do APK

A chave com que **todos** os APKs são assinados está no repositório:
`keystore/debug.keystore` (chave de *debug*, alias `androiddebugkey`, senhas
`android`). **Não há passo manual nenhum** — é isso que garante que o APK instala
por cima da versão anterior no telemóvel.

- O build usa o secret `ANDROID_DEBUG_KEYSTORE_BASE64` **se ele existir** e cai
  no ficheiro do repositório caso contrário.
- O certificado (SHA-256) sai no resumo de cada run e o build **falha** se o APK
  não estiver assinado com ele.
- Trocar a chave exige desinstalar a app nos aparelhos que já a têm: sincroniza
  antes (desinstalar apaga o banco local). Não trocar sem motivo.

Detalhes da chave e do custo de a manter no repositório:
`keystore/README.md`. Guia passo a passo, para quem usa o app:
`docs/GUIA_APK.md`.

---

## 10. Pendências conhecidas

| # | Pendência | Impacto | Depende de |
|---|---|---|---|
| 1 | Secrets `VITE_SUPABASE_*` não cadastrados no GitHub (Actions) | APK nasce INTERNAL | Passo 5 do runbook (§ 7.2) — é ação no painel, em minutos |
| 2 | E2E Playwright fora do CI | Regressão de fluxo só manual | Decisão de custo/benefício |
| 3 | Teste de login real no Supabase | AUTH saudável e tabelas OK, mas nenhum signup/sessão de ponta a ponta validado | Conta de teste no projeto |

**Elo GitHub — estado (Fase E, 2026-11-02):** a autenticação de push está ativa
via **Git Credential Manager** (helper `manager`, conta `semorrecualg`; `ls-remote`,
`fetch` e `push` funcionam sem prompt). Um **PAT clássico sem escopos** foi avaliado
e **descartado**: autentica e lê o repositório, mas não grava secrets/variáveis de
Actions nem registra chave SSH (`X-OAuth-Scopes` vazio). Não há chave SSH registrada
na conta — se um dia o remote passar para SSH, registrar no painel e trocar a URL.
> Boa prática: qualquer token/segredo colado em conversa deve ser **revogado ou
> rotacionado** logo após o uso (GitHub → Settings → Applications).

---

## 11. Mapa de documentos

| Documento | Papel |
|---|---|
| `docs/GOVERNANCA.md` | **Este** — regras dos três elos |
| `docs/SPEC.md` | O que o produto é |
| `docs/ARCHITECTURE.md` | Como o produto é construído |
| `docs/RBAC_GOVERNANCA.md` | Papéis e permissões reais |
| `docs/SCHEMA_BASELINE.md` | Schema local congelado (v7) |
| `docs/supabase_bootstrap.sql` | DDL canônico da nuvem |
| `docs/MIGRACAO_HIBRIDA.md` | Plano de migração de dados |
| `CHANGELOG.md` | Histórico de versões |
| `SKILL.md` | Processo de release |
| `docs/GUIA_APK.md` | Pedir e instalar o APK (linguagem simples) |
