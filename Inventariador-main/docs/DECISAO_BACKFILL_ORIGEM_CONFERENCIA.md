# Backfill de `_origemConferencia` — critério de decisão (só leitura)

> **Medidor no app:** `src/utils/avaliacaoOrigemHistorico.ts` (`avaliarOrigemNoHistorico`, `formatarRelatorioOrigem`).
> **Medidor no terminal:** `scripts/avaliar-origem-historico.mjs` (`--json`).
> **Provas:** `src/__tests__/avaliacaoOrigemHistorico.test.ts` (amostra sintética) e
> `src/__tests__/avaliarOrigemHistorico.test.ts` (paridade script ↔ TypeScript).
> **Estado:** este documento **não** autoriza escrita. Define quando é que uma
> escrita passaria a ser justificável — e, sobretudo, quando não é.

## O problema

O carimbo `_origemConferencia` diz **qual ecrã** conferiu o ativo (200 inventário,
400 etiquetar, 600 conciliação, 800 impairment). Não é coluna da nuvem: o
`downloadBaseToLocal` pede uma lista fixa de colunas sem ele e o upsert também
não o envia. Uma base sincronizada chega, por isso, sem o carimbo, e o filtro de
origem do mapa mostra «INVENTÁRIO · 200 — 0» ao lado de milhares de ativos
inventariados.

O `_history` de cada ativo é a única testemunha que sobrevive à sincronização:
as entradas trazem `origin` (o código) e `details` com «via <ECRÃ>», que é o texto
que o `commitAssetUpdate` grava. Preencher o carimbo a partir daí é o **backfill**.
O risco é evidente: o `_history` também guarda aberturas e alterações que **não**
foram conferência, e um item conferido na conciliação e depois reaberto no
inventário tem as duas marcas. Escolher uma delas sem prova seria inventar.

Este diagnóstico existe para responder a isso **antes** de escrever: quantos
conferidos têm prova do ecrã, por código; quantos são ambíguos; quantos não têm
prova nenhuma; e — para o critério de escrita — quantos têm o código da entrada
alinhado com a `_dataLeitura`.

## Vocabulário

| Termo | Significado |
|---|---|
| **Conferido** | `isConferido` (`src/utils/conferencia.ts`): `_conferido` verdadeiro ou `AUDITOR_STATUS_CONFERENCIA = SIM` |
| **Carimbado** | já tem `_origemConferencia` — não precisa de backfill |
| **Candidato** | conferido **e** sem carimbo: a população do backfill |
| **Prova única** | o `_history` prova **um só** código (200/400/600/800) |
| **Ambíguo** | o `_history` prova **dois ou mais** códigos |
| **Alinhada** | entrada do `_history` cujo `timestamp` está a ≤ 60 s de `_dataLeitura` |
| **Prova alinhada** | a entrada alinhada cujo código é **único dentro do raio de 60 s** |

## As quatro contagens e a pergunta de cada uma

Todas saem do mesmo relatório (painel «Origem do Inventariado» no Gestor de Base,
ação «AVALIAR ORIGEM (SÓ LEITURA)») e do `--json` do script. Nenhuma escreve.

| Contagem | Pergunta que responde | Como se lê |
|---|---|---|
| `alinhadasComDataLeitura` | Quantos candidatos têm uma entrada com timestamp a 60 s da `_dataLeitura`? | O **tecto** do backfill: fora daqui não há como saber *quando* foi conferido |
| `provaAlinhadaPorCodigo` | Dessas entradas alinhadas, qual é o código — contado só quando é único no raio? | A **população escrevível**, por código. É esta a fatia que pode receber carimbo |
| `ambiguosPorPar` | Como se distribuem os ambíguos por par de códigos (ex.: `200/600`)? | Mostra se a ambiguidade é **percurso** (conferir na conciliação e reabrir no inventário) ou **dado sujo** |
| `candidatosComTransacao` | Quantos candidatos já têm `_origemTransacao` preenchido? | Se a origem já está no campo vizinho, o backfill é redundante — e pode contradizê-lo |

A soma de `provaAlinhadaPorCodigo` é, por definição, **menor ou igual** a
`alinhadasComDataLeitura`, que por sua vez é menor ou igual a `candidatos`. Se
esta ordem falhar, o relatório está errado e não se decide nada com ele (a
paridade é o que prende os dois medidores).

## Critério: as quatro condições cumulativas

Um candidato só pode receber `_origemConferencia` quando **todas** se verificam:

1. **Prova única.** O `_history` prova um só código. Ambíguo nunca entra — nem
   com desempate por «o mais recente»: o `_history` não ordena por ecrã, ordena
   por escrita.
2. **Alinhamento temporal.** Existe entrada com `timestamp` a ≤ 60 s da
   `_dataLeitura`. Sem `_dataLeitura` não há âncora: o candidato fica de fora,
   mesmo com prova única.
3. **Código único no raio.** Entre as entradas alinhadas, o código é o mesmo em
   todas (é o que `provaAlinhadaPorCodigo` conta). Raio com códigos diferentes
   significa que a `_dataLeitura` foi reescrita por uma conferência posterior —
   o código daquele momento não é recuperável.
4. **Sem contradição.** `_origemTransacao` está vazio **ou** igual ao código
   provado. Se contradiz, o candidato não é tocado: o campo vizinho é escrita do
   app, a prova é uma inferência nossa, e na dúvida manda a escrita do app.

**População escrevível = soma de `provaAlinhadaPorCodigo`.** Nada fora dela é
tocado: nem os ambíguos, nem os sem prova, nem os ilegíveis, nem os alinhados
com código repetido no raio.

## Como decidir com os números

A decisão não é «escrever tudo o que dá»: é decidir **se** esta fatia vale a
pena, e a resposta é muitas vezes não.

| Cenário nos números | Leitura | Decisão |
|---|---|---|
| `provaAlinhadaPorCodigo` todo a zero | Não há uma única entrada em que o código seja recuperável | **Não escrever nada.** O backfill não tem de onde ler; encerrar o assunto |
| Fatia provada ≥ metade dos candidatos, e concentrada num só código | O `_history` ainda guarda o ecrã da conferência para a maioria | **Escrever só a fatia provada**, por código, com dry-run igual ao relatório |
| Fatia provada pequena face aos candidatos | O `_history` perdeu a âncora temporal (retrocesso de dados, `_dataLeitura` reescrita) | Escrever cobre tão pouco que não muda o filtro, e cada linha escrita é um risco: **não escrever**; deixar o carimbo nascer das conferências novas |
| `ambiguosPorPar` dominado por um par (tipicamente `200/600`) | Percurso normal: conferido na conciliação e reaberto no inventário | **Não escrever para esses.** A ambiguidade é informação, não lixo a limpar |
| `candidatosComTransacao` próximo dos candidatos | A origem já existe no campo vizinho | **Não escrever** por backfill: o que falta é o campo chegar à nuvem, não o carimbo aparecer |
| `alinhadasComDataLeitura` alto mas `provaAlinhadaPorCodigo` baixo | Há entradas no raio, mas com códigos misturados | **Não escrever.** Sinal de `_dataLeitura` reescrita; o código do momento perdeu-se |
| Contradições > 0 entre os provados | O campo vizinho diz outra coisa | Corrigir/investigar as contradições **antes** de qualquer escrita; enquanto existirem, não se escreve |

Regra de prudência, explícita: **o backfill nunca «aproxima»**. Não se escreve
200 porque «a maioria é inventário», nem 600 porque «o ecrã mais usado é a
conciliação». Sem as quatro condições, o ativo fica sem carimbo — e continua a
contar como conferido em tudo o que não depende da origem.

## Invariantes da escrita (para quando for autorizada)

Nada disto está implementado. Ficam escritas para que a escrita, quando vier, não
tenha margem de interpretação:

- só entram ativos que satisfaçam **as quatro condições** — a lista é calculada,
  não escolhida;
- nunca se limpam campos: `_dataLeitura`, `_auditor`, `_origemTransacao` e
  `_history` ficam como estão; o carimbo é acrescentado, não substitui nada;
- **idempotente**: quem já tem `_origemConferencia` não entra (é o que separa
  `carimbados` de `candidatos`);
- **dry-run primeiro**: lista `id → código` e contagem por código. Se a contagem
  do dry-run não for **igual** à de `provaAlinhadaPorCodigo`, aborta-se — é a
  mesma disciplina do teste de paridade;
- backup do aparelho antes, uma transação por lote, e o relatório final a repetir
  as quatro contagens: `candidatos` tem de descer exatamente pela fatia escrita e
  `carimbados` subir o mesmo número.

## O que falta para decidir de facto

Um **backup real do aparelho**. As contagens acima nunca foram lidas sobre dados
de campo neste repositório: só sobre a amostra sintética dos testes. Sem correr o
script sobre o `.db` exportado do Gestor de Base não se sabe se a fatia provada é
0, 300 ou 2.600 — e é essa ordem de grandeza que escolhe entre «encerrar» e
«escrever a fatia». O diagnóstico é só leitura: pode correr hoje, sem risco.

## Documentos relacionados

- `docs/DIAGNOSTICO_CONFERENCIA.md` — o mesmo tipo de pergunta, mas sobre a
  conferência na nuvem, com SQL só de leitura.
- `docs/DECISAO_MERGE_CONFERIDO.md` — como as três tabelas locais se unem em
  `_conferido`, e porque a desmarcação não se perde.
- `docs/GOVERNANCA.md` — regra versão ↔ `CHANGELOG` e fluxo de entrega.
