# Agenda de desenvolvimento — próximas etapas do Inventariador

> Criada em 2026-12-23, depois dos PRs #441, #442 e #443 (`main` em `e95231b`).
> Cada etapa é um PR pequeno sobre `main`, com os portões verdes antes do PR.
> Merge só com pedido explícito.

---

## 0. Regras de trabalho (valem para todas as etapas)

- [ ] Partir de `main` atualizada (`cloud_git pull`).
- [ ] Ramo de trabalho: `fix/<escopo>`, `feat/<escopo>`, `chore/<escopo>` ou `docs/<escopo>`.
- [ ] Alterar só o necessário. Nunca juntar ficheiros não rastreados locais.
- [ ] Correr os portões em `Inventariador-main/`:
  - [ ] `npm run lint` — 0 erros, 0 avisos
  - [ ] `npx tsc --noEmit` — 0 erros
  - [ ] `npm test` — 0 falhas (correr em fundo: demora ~5 min)
  - [ ] `npm run build` quando o PR toca código da app
- [ ] Commit em português, imperativo, sem ponto final.
- [ ] Push e PR no mesmo turno. Corpo do PR com o que mudou, os testes e os portões.
- [ ] Sem rebase, reset ou force-push. Merge com `merge_method: merge`.
- [ ] Reportar o que se viu e o que não se viu. Nunca afirmar teste no telemóvel sem o fazer.

---

## Visão geral e ordem

| Ordem | Etapa | Ramo sugerido | Tamanho | Depende de |
|---|---|---|---|---|
| 1 | Portões no GitHub a cada PR | `chore/ci-portoes` | Pequeno | — |
| 2 | Validação do envio contra Supabase de teste | `chore/validacao-nuvem-teste` | Médio | Credenciais do projeto de teste |
| 3 | Exportar a lista de falhas de envio | `feat/exportar-falhas-envio` | Médio | — |
| 4 | Reenvio automático com contagem de tentativas | `feat/reenvio-automatico` | Médio | — |
| 5 | Menos ruído no aviso de ficheiros não commitados | `fix/governanca-ruido-locais` | Pequeno | — |
| 6 | Corrigir os testes de tempo intermitentes | `fix/testes-tempo-estaveis` | Pequeno | — |
| 7 | Ensaio de envio sem rede | `feat/simular-envio` | Médio | — |
| 8 | Revisar o checklist de teste de campo do leitor | ramo com prefixo docs/ e nome checklist-campo-leitor | Pequeno | — |

Sequência recomendada: **1 → 2 → 5 → 6 → 3 → 4 → 7 → 8**.
As etapas 5 e 6 são curtas e limpam o caminho. A 2 precisa das credenciais; se demorarem, avançar para a 3.

---

## Etapa 1 — Portões no GitHub a cada PR

**Porque vale:** hoje o portão só corre na máquina. Um PR pode entrar com lint, tsc ou testes vermelhos.

**Ficheiros previstos:** `.github/workflows/portoes.yml` (a criar).

- [ ] Ler `.github/workflows/android-build.yml` para copiar o Node do `.nvmrc` e o diretório de trabalho `Inventariador-main/`.
- [ ] Criar o workflow: dispara em `pull_request` para `main` e em `workflow_dispatch`.
- [ ] Passos: checkout → Node do `.nvmrc` com cache npm → `npm ci --legacy-peer-deps` → `npm run lint` → `npx tsc --noEmit` → `npm test` → `npm run build` → `npm run verify:governanca -- --offline --ci`.
- [ ] Confirmar que `npm test` corre em modo não interativo (Vitest com `run`, já é o caso).
- [ ] Abrir o PR e ver o workflow correr verde nesse mesmo PR.
- [ ] Confirmar que o avatar de checks aparece no GitHub.
- [ ] Regra de merge: optar por «exigir checks verdes» na proteção de `main`, se o plano do repositório permitir.

**Pronto quando:** um PR novo mostra os checks verdes sem passo manual.
**Risco:** sem `VITE_SUPABASE_*` nos secrets não se valida a Nuvem; o modo `--offline` já cobre isso.

---

## Etapa 2 — Validação do envio contra Supabase de teste

**Porque vale:** é o maior desconhecido. Nunca vimos o ciclo real de envio contra a Nuvem.

**Depende de:** utilizador criar um projeto Supabase pequeno, só de teste.

- [ ] Pedir ao utilizador as chaves do projeto de teste. Guardar como Secrets do projeto (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`). Nunca em ficheiros.
- [ ] Aplicar `docs/supabase_bootstrap.sql` no projeto de teste.
- [ ] Criar um ramo de trabalho só para o teste (não commitar `.env`).
- [ ] Subir a app localmente com as variáveis no ambiente e criar 3 ativos de teste: um normal, um sem endereço, um com campo obrigatório vazio.
- [ ] Ler o cartão de pendentes e conferir: contagem de pendentes, contagem de aceites, motivo da última recusa.
- [ ] Confirmar na tabela `assets` do projeto de teste quais ativos chegaram.
- [ ] Repetir ao desligar a rede e ao religá-la. Confirmar que o reenvio dirigido só mexe nos ativos com falha.
- [ ] Criar `docs/VALIDACAO_NUVEM_TESTE.md` com o que se viu, a data e o commit.
- [ ] Nada muda no código da app, salvo bug encontrado — nesse caso, PR separado.

**Pronto quando:** existe um registo escrito com o que se viu contra a Nuvem.
**Risco:** projeto de teste apagado ou chaves expiradas; registar o que falhar.

---

## Etapa 3 — Exportar a lista de falhas de envio

**Porque vale:** estende o cartão do PR #441. O operador leva a lista para fora e corrige em campo.

**Ficheiros previstos:** `src/components/NuvemPendentesCard.tsx`, utilitário novo em `src/utils/` ou `src/services/`, testes.

- [ ] Definir o formato: CSV com colunas `codigo`, `descricao`, `endereco`, `motivo`.
- [ ] Reutilizar a leitura única da fila (`lerFilaDoCartao`). Não criar outra travessia.
- [ ] Botão «Exportar falhas» no bloco de falhas, só visível quando há falhas.
- [ ] Fazer o ficheiro com quebra de linha `\n`, aspas escapadas e BOM para o Excel abrir bem os acentos.
- [ ] Nome do ficheiro com data: `falhas-envio-AAAA-MM-DD.csv`.
- [ ] Testes: CSV com aspas, vírgulas e acentos no motivo; botão escondido sem falhas; exportar não altera a fila.
- [ ] Portões e PR.

**Pronto quando:** o operador exporta o CSV e abre-o no Excel sem texto trocado.
**Risco:** motivos muito longos; cortar a 500 caracteres e registar no teste.

---

## Etapa 4 — Reenvio automático com contagem de tentativas

**Porque vale:** reduz falhas esquecidas. O cartão passa a dizer quando o ciclo desiste.

**Ficheiros previstos:** `src/services/syncService.ts`, `src/stores/syncStore.ts`, `src/hooks/useBackgroundSyncTimer.ts`, `src/components/NuvemPendentesCard.tsx`, testes.

- [ ] Guardar por chave o número de tentativas e o instante da última tentativa (em armazenamento local, não só em memória).
- [ ] Limite de 3 tentativas automáticas. Acima disso, o ativo só sai com «Tentar de novo» manual.
- [ ] Recuo entre tentativas: 1 min, 5 min, 15 min. Não esperar o recuo no reenvio manual.
- [ ] Cartão: mostrar «próxima tentativa às HH:MM» e «desistiu após 3 tentativas» com o motivo da última recusa.
- [ ] Zerar a contagem quando o envio é aceite ou quando o operador carrega em «Tentar de novo».
- [ ] Manter uma só passagem pela tabela (`lerFilaDeAtivosPorSubir`).
- [ ] Testes: contagem sobe até 3; para depois; reenvio manual zera; aceite zera; relógio falso para o recuo.
- [ ] Portões e PR.

**Pronto quando:** um ativo que falha 3 vezes pára de tentar e o cartão diz porquê.
**Risco:** estado antigo no armazenamento local; aceitar apenas chaves que existem na fila.

---

## Etapa 5 — Menos ruído no aviso de ficheiros não commitados

**Porque vale:** o aviso contra 110 ficheiros locais deixa de ser lido.

**Ficheiros previstos:** `scripts/verify-governance.cjs`, `src/__tests__/governancaRemoto.test.ts` ou teste novo, `docs/GOVERNANCA.md`.

- [ ] Lista de caminhos ignorados: `.husky/`, `.ssh/`, `Inventariador-main/apk-novo/`, `Inventariador-main/.build-stamp.txt`, `*.png` não rastreados, e o teste do Scanner que só existe local (no repositório nunca foi criado).
- [ ] Atenção: ignorar apenas para a contagem de «não commitados». Não esconder alterações a ficheiros rastreados.
- [ ] Extrair a contagem numa função testável.
- [ ] Testes: ficheiros ignorados não contam; ficheiro rastreado modificado continua a contar; o resto fica igual.
- [ ] Portões e PR.

**Pronto quando:** numa máquina com os artefactos locais, o aviso mostra só as alterações reais.
**Risco:** esconder um ficheiro que devia ser commitado; manter a lista curta e explícita.

---

## Etapa 6 — Corrigir os testes de tempo intermitentes

**Porque vale:** devolve confiança à suíte. `unitConfiguratorBuscaLocal.test.tsx` falha sob carga.

**Ficheiros previstos:** o próprio teste e o hook que ele cobre.

- [ ] Reproduzir a falha com corridas repetidas do teste, por exemplo 20 vezes em paralelo com carga.
- [ ] Ler o teste e identificar relógios reais e promessas de GPS.
- [ ] Trocar `setTimeout` real por temporizadores falsos (`vi.useFakeTimers` com `vi.advanceTimersByTimeAsync`).
- [ ] Evitar `waitFor` com tempo curto. Usar espera explícita de estado.
- [ ] Correr o ficheiro 20 vezes seguidas: todas verdes.
- [ ] Portões e PR.

**Pronto quando:** o ficheiro passa em 20 de 20 corridas sob carga.
**Risco:** ficar verde por acaso; o teste tem de continuar a falhar se o comportamento regressar.

---

## Etapa 7 — Ensaio de envio sem rede

**Porque vale:** diz quantos ativos subiriam, sem tocar na Nuvem. Útil antes de saída a campo.

**Ficheiros previstos:** `src/services/syncService.ts`, `src/components/NuvemPendentesCard.tsx`, testes.

- [ ] Função `simularEnvio()` que lê a fila com a travessia única e diz: pendentes, falhas, quantos seriam aceites.
- [ ] Botão «Simular envio» no cartão. Não faz rede nem muda a fila.
- [ ] Saída clara: «3 ativos subiriam, 1 continua com falha (motivo)».
- [ ] Testes: sem chamadas de rede; a fila fica igual; números certos com fila mista.
- [ ] Portões e PR.

**Pronto quando:** o botão responde sem rede e não altera nada.
**Risco:** confundir «simular» com «enviar». Texto e ícone distintos.

---

## Etapa 8 — Revisar o checklist de teste de campo do leitor

**Porque vale:** o leitor ML Kit já deu problemas em campo. Parte da documentação existe; falta juntá-la.

**Ficheiro previsto:** `docs/CHECKLIST_TESTE_CAMPO_SCANNER.md` (atualizar, não criar).

- [ ] Ler o checklist atual e o CHANGELOG sobre o leitor nativo e a pausa com modal.
- [ ] Acrescentar os contadores de diagnóstico (`#scanner-mlkit-diagnostic`: total de leituras e último texto).
- [ ] Juntar o passo «abrir modal e confirmar que a câmara pausa e volta».
- [ ] Dizer como escolher entre leitor nativo e leitor web.
- [ ] Correr `npm run check:docs`.
- [ ] Portões mínimos (lint e check:docs) e PR.

**Pronto quando:** uma pessoa que nunca viu a app consegue seguir o checklist sem perguntas.
**Risco:** referências a ficheiros inexistentes; `check:docs` apanha isso.

---

## Após cada merge

- [ ] `cloud_git pull` em `main`.
- [ ] Correr `npm run lint`, `npx tsc --noEmit` e `npm test` em `main`.
- [ ] `npm run build` em `main` quando o PR toca código da app.
- [ ] Marcar a etapa como feita neste ficheiro (novo commit ou PR curto de atualização).
