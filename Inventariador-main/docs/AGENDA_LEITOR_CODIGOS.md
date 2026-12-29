# Agenda — correção do leitor de códigos (o coração do app)

> Criada em 2026-12-23, depois da avaliação da proposta externa.
> Objetivo: **ler mais depressa e nunca gravar a plaqueta errada.**
> Cada etapa é um PR pequeno sobre `main`. Merge só com pedido explícito.

---

## 0. O que já existe e o que falta

A pilha proposta já está no app. Não é preciso motor novo.

| Peça | Onde está | Estado |
|---|---|---|
| CameraX + ML Kit 17.2.0 | plugin `@capacitor-mlkit/barcode-scanning` 6.2.0 | Já integrado |
| Leitor nativo Android | `src/components/NativeScanner.tsx` | Já em uso |
| Leitor web | `src/components/Scanner.tsx` | Já em uso |
| Retorno ao operador (som e vibração) | `src/utils/scanFeedback.ts` | Já existe |
| Diagnóstico do leitor | `src/utils/mlkitScanner.ts` | Já existe |
| Checklist de campo | `docs/CHECKLIST_TESTE_CAMPO_SCANNER.md` | Já existe |

O que falta é **política**, não tecnologia:

1. Nenhum filtro pela caixa azul. O ML Kit devolve o código mais forte do ecrã inteiro. Uma plaqueta ao lado pode ganhar.
2. Zoom de arranque igual nos dois modos (barras e QR) e no mínimo da câmara.
   (Corrigido na etapa 3: barras a 1,0x, QR a 1,5x, dentro do intervalo do aparelho.)
3. O «Lido!», o som e a vibração aparecem **antes** de a gravação terminar.
   (Corrigido na etapa 4: o sinal chega depois da gravação, é um só e a recusa
   tem sinal próprio.)
4. O plugin exige **10 votos** iguais antes de entregar a leitura. Isso custa tempo.
5. A câmara reinicia e pára quando uma janela abre.
6. Falta medir. Sem números, qualquer mudança é fé.

---

## 1. Regras de trabalho (valem para todas as etapas)

- [ ] Partir de `main` atualizada (`cloud_git pull`).
- [ ] Ramo de trabalho: `fix/<escopo>`, `feat/<escopo>` ou `docs/<escopo>`.
- [ ] Alterar só o necessário. Nunca juntar ficheiros não rastreados locais.
- [ ] Correr os portões em `Inventariador-main/`:
  - [ ] `npm run lint` — 0 erros, 0 avisos
  - [ ] `npx tsc --noEmit` — 0 erros
  - [ ] `npm test` — 0 falhas (correr em fundo: demora ~5 min)
  - [ ] `npm run build` quando o PR toca código da app
  - [ ] `npm run check:docs` quando o PR toca documentação
- [ ] Commit em português, imperativo, sem ponto final.
- [ ] Push e PR no mesmo turno. Corpo do PR com o que mudou, os testes e os portões.
- [ ] Sem rebase, reset ou force-push. Merge com `merge_method: merge`.
- [ ] Dizer o que se viu e o que **não** se viu. Sem APK não se afirma teste no aparelho.

---

## 2. Visão geral e ordem

| Ordem | Etapa | Ramo sugerido | Tamanho | Depende de |
|---|---|---|---|---|
| 1 | Medir o leitor como está hoje | `chore/diagnostico-leitor` | Pequeno | — |
| 2 | Ler só dentro da caixa azul | `feat/leitura-na-caixa` | Médio | Etapa 1 |
| 3 | Zoom de arranque por modo | `fix/zoom-arranque` | Pequeno | Etapa 2 |
| 4 | Um sinal só depois de gravar | `fix/retorno-pos-gravacao` | Médio | Etapa 1 |
| 5 | Votos 10 → 2 com consenso | `feat/votos-leitura` | Médio | Etapa 2 |
| 6 | Câmara sem reinícios e sem pausas duplas | `fix/ciclo-camara` | Médio | Etapa 4 |
| 7 | Formatos, deduplicação e fecho | `fix/deduplicacao-leitura` | Médio | Etapas 5 e 6 |

Sequência obrigatória: **1 → 2 → 3 → 4 → 5 → 6 → 7**.

A etapa 1 não muda comportamento. Ela dá os números que provam se as outras valem.
A etapa 2 vem antes da 5 porque o consenso só faz sentido dentro de uma região.
A etapa 4 vem antes da 5 porque medir «tempo até ao primeiro evento» só é honesto
quando o evento corresponde mesmo a uma gravação.

---

## Etapa 1 — Medir o leitor como está hoje

**Porque vale:** hoje não sabemos quanto tempo o operador espera nem quantas
plaquetas erradas entram. Sem estes números, o resto é opinião.

**Ficheiros previstos:** `src/utils/mlkitScanner.ts`, o painel de diagnóstico em
`src/components/` (Gestor de Base → Diagnóstico de Leitura), `docs/MEDICAO_LEITOR.md` (a criar).

- [x] Ler o diagnóstico atual e anotar o que já conta: leituras, último texto, rearmes, térmico.
- [x] Ler `src/components/NativeScanner.tsx` e `src/utils/mlkitScanner.ts` até ao fim antes de mexer.
- [x] Acrescentar contadores que faltam:
  - [x] `ms` desde a abertura do leitor até à **primeira** leitura entregue.
  - [x] `ms` desde a leitura entregue até ao fim da gravação.
  - [x] Leituras recusadas pela base, separadas das aceites.
  - [ ] Votos concedidos por cada leitura entregue (média e máximo). **Não se
        mede:** o plugin ML Kit não expõe os votos, e baixar o limite é a etapa
        5, bloqueada sem build Android.
  - [x] Quantas leituras vieram de fora da caixa azul (com a caixa do ML Kit).
- [x] Mostrar os mesmos contadores em **COPIAR DIAGNÓSTICO**, em linhas próprias.
- [x] Criar `docs/MEDICAO_LEITOR.md` com a folha de registo: data, aparelho, 3 sessões de 20 leituras, valores antes da correção.
- [x] Testes: contadores sobem uma vez por leitura; `LIMPAR` repõe tudo; export contém as linhas novas.
- [x] Portões e PR.

**Como ficou:** os números estão no painel do Gestor de Base → Diagnóstico de
Leitura e no COPIAR DIAGNÓSTICO, com a folha de registo em
[MEDICAO_LEITOR.md](MEDICAO_LEITOR.md). As três sessões de 20 leituras estão
marcadas «por medir»: a medição é de campo e não se faz sem aparelho. Os
tiques desta etapa ficaram atrasados em relação ao código até 24/12/2026.

**Pronto quando:** o painel mostra os cinco números e a folha de registo tem a
primeira medição, feita no aparelho ou marcada «por medir».
**Risco:** medir no simulador e tratar como verdade. Escrever sempre o aparelho.

---

## Etapa 2 — Ler só dentro da caixa azul

**Porque vale:** é a causa mais provável de plaqueta errada. O operador aponta a
uma plaqueta e o ML Kit lê a vizinha, porque escolhe o código mais forte do ecrã.

**Ficheiros previstos:** `src/components/NativeScanner.tsx`, `src/utils/mlkitScanner.ts`, testes.

- [x] Ler como o ML Kit devolve a posição do código (`boundingBox`, cantos).
- [x] Passar a caixa azul desenhada no ecrã para coordenadas do sensor, com a
      orientação e o recorte corretos (rotação 90°, espelho da câmara frontal).
      Feito no sentido inverso e mais curto: o plugin já normaliza as pontas do
      sensor para pixels do ecrã, por isso a caixa é levada para esse espaço
      (`devicePixelRatio`) em vez de se refazer a rotação. Sem rotação dupla.
- [x] Aceitar só o código cujo ponto central cai dentro da caixa.
- [x] Preferir o código que cobre mais área **dentro** da caixa, e não o mais forte.
- [x] Se nada estiver dentro da caixa, não entregar leitura. Contar como
      «fora da caixa» no diagnóstico da etapa 1.
- [x] O leitor web (`src/components/Scanner.tsx`) já usa `qrbox`; alinhar o
      tamanho da caixa entre os dois leitores.
- [x] Testes: código no centro aceite; código no canto recusado; código grande
      que atravessa a caixa e tem o centro dentro aceite; duas etiquetas juntas —
      ganha a que está mais dentro.
- [x] Portões e PR.

**Como ficou:** `src/utils/scanBoxGeometry.ts` decide; `NativeScanner.tsx` mede
caixa e passas, entregue só o escolhido. Três contadores (`aceites`, `fora`,
`sem geometria`) e a geometria da última leitura aparecem no painel e no
COPIAR DIAGNÓSTICO. Só o leitor nativo filtra pela caixa; o web continua a
filtrar pelo recorte do `qrbox`. Nada disto foi visto num telemóvel.

**Pronto quando:** apontar a caixa a uma etiqueta lê essa etiqueta, mesmo com
outra ao lado. Medir com o registo da etapa 1.
**Risco:** erro de coordenadas em aparelhos com ecrã invulgar. Guardar a
geometria no diagnóstico para poder corrigir sem adivinhar.

---

## Etapa 3 — Zoom de arranque por modo

**Porque vale:** a etiqueta pequena ao longe não lê a 1x. Hoje o zoom arranca no
mínimo da câmara e o operador perde segundos a aumentar.

**Ficheiros previstos:** `src/components/NativeScanner.tsx`, preferência guardada
por modo (`gbr_scanner_zoom`), testes.

- [x] Medir o intervalo real de zoom do aparelho (mínimo e máximo) e pô-lo no
      diagnóstico. O intervalo já vinha da etapa 1 (`zoom min–max`); agora a
      linha também mostra o valor de arranque aplicado (`arranque 1.0x`).
- [x] Valor de arranque por modo: barras a **1,0x**, QR a **1,5x** (constante
      `SCANNER_START_ZOOM` em `src/utils/scannerStartZoom.ts`).
- [x] Nunca arrancar abaixo de 1,0x nem acima do máximo do aparelho.
- [x] Guardar a escolha do operador por modo, como hoje, e ganhar a essa ao reabrir.
- [x] Mostrar o fator no ecrã com uma casa decimal, sem saltos. O número passa a
      ser o zoom do aparelho (`1.0x` = sem ampliação) e não o relativo ao mínimo,
      para bater certo com o valor de arranque e com o diagnóstico.
- [x] Testes: sem preferência arranca no valor do modo; preferência antiga ganha;
      valor acima do máximo fica no máximo; trocar de modo não muda o outro.
- [x] Portões e PR.

**Como ficou:** `src/utils/scannerStartZoom.ts` decide o valor de arranque
(`resolveStartZoom`), o piso de 1,0x (`clampStartZoom`) e o texto do ecrã
(`formatZoomFactor`). `NativeScanner.tsx` pede esse valor ao plugin ao abrir e
guarda-o no diagnóstico (`zoomArranque`); o botão de reduzir também para em
1,0x. A preferência antiga `gbr_scanner_zoom` continua relativa ao mínimo da
câmara: uma preferência abaixo de 1,0x sobe para 1,0x. Testes novos em
`src/__tests__/scannerStartZoom.test.tsx` (11 testes). Nada disto foi visto num
telelmóvel: o intervalo real de cada aparelho e o aspeto do QR a 1,5x ficam
para o teste de campo (SC-09 e SC-10).

**Pronto quando:** leitura à primeira tentativa a 1,0x em luz normal, e o valor
guardado volta ao reabrir.
**Risco:** o «zoom 1x» da proposta externa pode ser zoom digital, que só corta a
imagem. Confirmar no aparelho antes de fixar o número.

---

## Etapa 4 — Um sinal só depois de gravar

**Porque vale:** hoje o «Lido!», o som e a vibração aparecem antes de a gravação
terminar. O operador afasta o telemóvel e a gravação pode falhar.

**Ficheiros previstos:** `src/components/NativeScanner.tsx` (ordem de `await onScan` e `setShowSuccess`), `src/utils/scanFeedback.ts`, testes.

- [x] Trocar a ordem: primeiro `await onScan(...)`, depois o sinal. Nos dois
      leitores a ordem já era essa; agora está fixada por teste (o sinal só sai
      depois de a promessa fechar).
- [x] Um sinal de sucesso por leitura gravada: som **ou** vibração conforme o
      modo, nunca dois. Em «Ambos» sai o som; em economia de bateria sai o
      toque, que é o estímulo barato.
- [x] Sinais distintos e curtos: gravado (suave, 880 Hz), já conferido (médio,
      1040 Hz e toque duplo), não gravado (grave e curto, 220 Hz e um toque
      seco).
- [x] Aviso «a gravar…» enquanto a gravação corre, sem som de sucesso.
- [x] Recusa mostra «Código lido — NÃO gravado» com o motivo, e o botão «Repetir gravação» funciona.
- [x] Guardar o tempo de gravação no diagnóstico (etapa 1).
- [x] Testes: sem sinal antes do fim da gravação; um sinal por gravação; recusa não dá sinal de sucesso; economia de bateria não corta a vibração.
- [x] Portões e PR.

**Como ficou:** `scanFeedback.ts` tem `resolveFeedbackChannel` (som, toque ou
nada) e os padrões `read`, `alreadyChecked` e `refused`. O leitor nativo mostra
«A gravar…» (`#scanner-saving`) enquanto a promessa está aberta, dá o sinal da
recusa quando a base devolve `false` ou rebenta, e deixa o cartão «Código lido —
NÃO gravado» com o motivo e o botão «Repetir gravação». Uma leitura sem
gravação (`void`) é tratada da mesma maneira: lido, não gravado — sem «Lido!» e
sem sinal de sucesso, com o texto retido para repetir. O sinal dela é neutro
(`unsaved`, 660 Hz) e sem flash vermelho: nada falhou, a base só não gravou. O diagnóstico ganha
«Tempo de gravação: N ms · n=N», no painel e no COPIAR DIAGNÓSTICO, que mede a
chamada à base (gravada ou recusada; uma leitura sem gravação, `void`, não
conta). O leitor web segue a mesma classificação (`classifyReadingOutcome`) e
mostra o cartão com o motivo na recusa (`false`). A ficha de confirmação a
espera de toque deixou de devolver `false`: devolve `painel`, para o cartão de
«não gravado» não mentir. Nada disto foi visto num telemóvel: os sons, o toque
e o aviso «a gravar…» ficam para o teste de campo (SC-13).

**Pronto quando:** o sinal só aparece com a gravação feita, e a recusa tem som próprio.
**Risco:** leitura lenta parece leitor avariado. O aviso «a gravar…» tem de aparecer sempre.

---

## Etapa 5 — Votos 10 → 2 com consenso

**Porque vale:** o plugin espera 10 leituras iguais antes de entregar. É a maior
fonte de atraso. Com o filtro da etapa 2, dois votos iguais bastam.

**Ficheiros previstos:** o fork do plugin (`android/` do plugin ML Kit), ou uma
política própria no lado da app se o fork não for possível, testes.

> **Bloqueada nesta máquina (2026-12-23):** o limite está no Java do plugin
> (`node_modules/@capacitor-mlkit/barcode-scanning/.../BarcodeScanner.java`,
> `if (votes >= 10)`), e o plugin só emite leitura depois dos 10 votos — a app
> não pode baixar o limite. Um fork exige compilar Java e Android, e aqui não
> há JDK nem Android SDK. A etapa 6 foi feita primeiro, por decisão do
> utilizador; esta fica à espera de uma máquina com o build Android.
>
> **Passo a passo pronto:** [ETAPA5_VOTOS_FORK_MLKIT.md](ETAPA5_VOTOS_FORK_MLKIT.md)
> — onde baixar o limite, como instalar o fork, como compilar o APK e como
> validar com números no aparelho (SC-17).
>
> **Preparado sem JDK (24/12/2026):** a versão do plugin está fixa em `6.2.0` e
> o patch `patches/@capacitor-mlkit+barcode-scanning+6.2.0.patch` troca a linha
> dos votos de 10 para 2. O `postinstall` corre o `patch-package`, por isso
> cada instalação aplica o patch. O comando `npm run check:mlkit-votos` falha se
> a versão ou a linha dos votos mudarem, e diz «limite 2 (patch aplicado)»
> quando o patch está no lugar. Falta compilar o APK numa máquina com JDK e
> Android SDK.

- [x] Confirmar no plugin instalado onde o limite está (`BarcodeScanner.java`, `if (votes >= 10)`).
- [ ] Decidir entre fork e política própria. Regra: fork só se o código estiver
      acessível e o build funcionar neste ambiente.
- [ ] Baixar o limite para **2 votos iguais consecutivos**.
- [ ] Zerar os votos quando o texto muda, quando a câmara reinicia e quando o leitor fecha.
- [ ] Manter o texto do primeiro voto; o segundo só confirma.
- [ ] Números no diagnóstico: votos por leitura, média e máximo.
- [ ] Testes: dois votos iguais entregam; um voto só não entrega; texto diferente
      no meio reinicia a contagem; leitor fechado não guarda votos.
- [ ] Portões e PR.

**Pronto quando:** o tempo até à primeira leitura desce de forma medida, sem
nenhuma plaqueta errada nas 3 sessões do registo.
**Risco:** dois votos podem aceitar leitura parcial de um código longo. Se
aparecer, subir para 3 e registar.

---

## Etapa 6 — Câmara sem reinícios e sem pausas duplas

**Porque vale:** a câmara pára quando uma janela abre e reinicia por falta de
recorte. Cada reinício custa segundos e pode perder a etiqueta.

**Ficheiros previstos:** `src/components/NativeScanner.tsx` (`isCoveredByModal`, rearme por falta de recorte), testes.

- [x] Uma só paragem por janela aberta. Fechar a janela devolve a câmara viva, sem ecrã preto.
- [x] Um rearme por série sem recorte, não um ciclo. Manter o limiar de 3 s já testado.
- [x] Não reiniciar a câmara nos primeiros instantes de arranque.
- [x] Não pedir permissão outra vez depois de uma janela.
- [x] Lanterna e zoom mantêm o valor depois de uma janela e depois de um rearme.
- [x] Contadores de paragens e rearmes no diagnóstico, com o motivo.
- [x] Testes: abrir e fechar cada janela devolve a câmara uma vez; falta de
      recorte dá um rearme; zoom e lanterna sobrevivem; sem permissão repetida.
- [x] Portões e PR.

**Como ficou:** no leitor nativo, `stopScanner` recebe o motivo da paragem
(`janela`, `pausa`, `erro`, `fecho`) e não faz nada quando a câmara já está
parada — era isso que dava a pausa dupla. O cleanup do efeito do ciclo de vida
deixou de parar a câmara: o desmonte já pára no efeito de arranque. Um
`startScan` que acaba depois de uma paragem é travado por um número de
arranque (`startTokenRef`), porque uma paragem pode correr antes de o arranque
ter aberto a câmara — aí não há referência nenhuma para comparar. O teste
«uma janela aberta a meio do arranque» falha sem essa guarda. A permissão
concedida fica em memória e não volta a ser pedida. O diagnóstico
ganha «Câmara: N paragens (motivos) · M reaberturas», no painel e no COPIAR
DIAGNÓSTICO. O rearme por falta de recorte é do leitor web e ficou como estava
(um por série, limiar de 3 s). Nada disto foi visto num telemóvel: fica para o
teste de campo SC-06 a SC-08, SC-11 e SC-14.

**Pronto quando:** o checklist de campo SC-06, SC-07, SC-08 e SC-11 passam no aparelho.
**Risco:** o ciclo depender do aparelho. Se só um modelo falhar, registar o modelo.

---

## Etapa 7 — Formatos, deduplicação e fecho

**Porque vale:** fecha as pontas soltas e deixa o teste de campo pronto a repetir.

**Ficheiros previstos:** `src/components/NativeScanner.tsx` (`lista[0]`, guarda de 2 s), `src/utils/mlkitScanner.ts` (`mlkitFormatsFor`), `docs/CHECKLIST_TESTE_CAMPO_SCANNER.md`, `docs/MEDICAO_LEITOR.md` (a criar).

- [x] Um só formato por modo. Não escolher o primeiro da lista sem verificar o texto.
- [x] `rawValue` quando existe; `displayValue` só como recurso, e registado no diagnóstico.
- [x] Deduplicação pela etiqueta normalizada, não pelo texto cru.
- [x] Aviso «Já conferido» distinto do «Lido!», sem som de sucesso.
- [ ] Registar a medição final na folha da etapa 1 e comparar com a primeira.
- [x] Atualizar `docs/CHECKLIST_TESTE_CAMPO_SCANNER.md` com os itens novos e com os
      contadores das etapas 1, 2, 4 e 5.
- [x] Correr `npm run check:docs`.
- [x] Decidir com números: o leitor nativo passa a ser o de omissão, ou fica como opção.
- [x] Portões e PR.

**Como ficou:** a deduplicação compara a etiqueta normalizada
(`utils/scanLabel`: sem espaços nas pontas, um só espaço dentro, maiúsculas),
nos dois leitores. O texto entregue ao inventário fica como veio — normalizar
é só para comparar. Sem geometria, o leitor escolhe o primeiro código **com
texto**, não o primeiro da lista. O `rawValue` continua a mandar; quando o
texto vem de `displayValue`, o diagnóstico mostra `displayValue N` (só quando
N > 0), no painel e no COPIAR DIAGNÓSTICO. O aviso «Já conferido» já estava
separado do «Lido!» desde a fase de sinais: o inventário devolve `false` e o
som é o médio, não o de sucesso. O leitor nativo já era o de omissão no Android
(fase 8), com o leitor web como recuo. Formatos por modo já vinham de
`mlkitFormatsFor` (barras: Code 128, EAN-13, EAN-8, Code 39, UPC-A, UPC-E; QR:
QR Code). O checklist ganha **SC-15** (mesma etiqueta não conta duas vezes) e
**SC-16** (texto do código e formatos por modo). Falta a medição final: exige
3 sessões de campo com 20 leituras cada e não se faz sem aparelho.

**Pronto quando:** a folha de medição mostra a comparação antes/depois, e o
checklist de campo cobre os itens novos.
**Risco:** declarar vitória com poucas leituras. Mínimo de 3 sessões e 20 leituras cada.

---

## 3. Metas (a confirmar com a etapa 1)

| Medida | Meta | Como se mede |
|---|---|---|
| Tempo até à primeira leitura | P95 abaixo de 500 ms | Diagnóstico da etapa 1 |
| Plaquetas erradas gravadas | Zero em 60 leituras | 3 sessões de campo |
| Arranque do leitor | Abaixo de 1,5 s | Cronómetro, 3 vezes |
| Leituras fora da caixa aceites | Zero | Contador da etapa 2 |

As metas da proposta externa ficam como alvo, não como promessa. O ML Kit não
expõe um valor de confiança por leitura: não planear nada que dependa dele.

---

## 4. O que fica de fora

- OCR de etiquetas ilegíveis. Não entra nesta agenda.
- Substituir o ML Kit por outro motor. Não é o problema.
- Três perfis de aparelho escolhidos à mão. Medir em 3 aparelhos reais, sem perfis no código.
- Mudar o modelo de dados ou a sincronização. Isso fica na agenda de desenvolvimento, no PR #444.

---

## 5. Após cada merge

- [ ] `cloud_git pull` em `main`.
- [ ] Correr `npm run lint`, `npx tsc --noEmit` e `npm test` em `main`.
- [ ] Marcar a etapa como feita neste ficheiro (PR curto de atualização).
- [ ] Atualizar a folha de medição com os números novos.
