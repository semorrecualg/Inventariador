# INVENTÁRIO · Contrato da tela (campos, validações e checks)

> **Componente:** `src/components/Inventory.tsx` (+ `AssetListItem.tsx`, `Scanner.tsx`,
> `GPSComplianceGuard.tsx`) · **Rota:** `/inventory` · **AppScreen:** `INVENTORY`
> **Fonte da verdade dos dados:** `Asset` (`src/types.ts`) e baseline Dexie v7
> (`docs/SCHEMA_BASELINE.md`).
>
> Este documento registra **o que a tela precisa contemplar** e **onde cada regra
> vive**. A coluna *Estado* usa: **OK** (renderizado e ligado), **Restaurado**
> (existia como código morto e voltou a estar acessível), **Fora** (regra de outra
> tela, referenciada aqui para não ser reimplementada).

---

## 1. Uma fase: execução

A escolha da localidade acontece **antes** desta tela, no `AddressSelector`
(`ADDRESS_SELECTION`, «Endereço Físico»), que é o **seletor único** da esteira:
ao tocar num local ele grava `current_selected_address` + `inventoryLocation` e
o `App.tsx` entra em `INVENTORY` já com o endereço escolhido. A antiga fase de
seleção dentro do `Inventory` («Mapeamento») foi removida — repetia a mesma
lista e a mesma consulta `getLocationsWithStats`.

| Fase | Conteúdo |
|---|---|
| **Execução** | cabeçalho de contexto, progresso, filtros, busca por etiqueta, ajustes de campo, lista virtualizada, barra de ação (lote/encerramento) |

O isolamento é triplo: a tela só recebe `assets` da unidade selecionada
(`filteredAssetsByUnit`), aplica filtro de unidade (`belongsToUnit`, tolerante a
`filial`/`_unitid`/código numérico) e **filtro estrito por endereço** — a lista
sem termo de busca é exatamente o universo do endereço selecionado
(`addressAssets`), usando a mesma chave do `AddressSelector`:
`_localMaster || endereco || LOCALIZACAO || CENTRO_CUSTO || 'SEM LOCAL'`
(normalizada). A busca manual continua varrendo a unidade inteira, pois é ela que
localiza ativos para adoção e busca global.

`addressAssets` lê `assets` (subconjunto indexado da unidade) e completa com
`allAssets` (base carregada), sem duplicar por `id` — se a carga indexada vier
vazia ou desatualizada (campanha/sync), o endereço ainda lista o que existe na
base. Ao escolher um endereço, o `App.tsx` grava `current_selected_address` **e**
`inventoryLocation`; sem essa sincronização a tela abria com o endereço anterior
(nulo) e devolvia lista vazia + `0/0`.

A carga indexada (`fetchUnitAssets`) filtra por campanha **somente quando o ativo
tem `currentCampaignId` gravado** — ativos de uma base recém-carregada, ainda sem
vínculo de campanha, continuam aparecendo no endereço (antes eram descartados e a
tela ficava vazia em todos os endereços).

---

## 2. Campos exibidos

### 2.1 Cabeçalho e contexto (fase B)

| Campo | Origem | Estado |
|---|---|---|
| Endereço físico selecionado | `current_selected_address` (sessionStorage) + `selectedLocation` | OK |
| Localidade em auditoria | prop `selectedLocation` | OK |
| Temperatura do aparelho | `telemetryService.getDeviceMetrics()` | OK |
| Bateria (%) | idem | OK |
| Conferidos / total da localidade | derivado de `assets` (regra do hub) | **Restaurado** |
| Barra e percentual de progresso | derivado | **Restaurado** |
| Consulta manual por ETIQUETA | campo fixo no cabeçalho (mesma busca por etiqueta/descrição) | **Movido para o topo** |

### 2.2 Linha do ativo (`AssetListItem`)

| Campo | Regra de exibição |
|---|---|
| Etiqueta / patrimônio | `formatEtiqueta(asset.etiqueta)` |
| Quantidade, descrição, série, data de aquisição | linha única `qt; descrição; S/N; mês/ano` |
| Foto | ícone quando `_photoUrl` ou foto local (`photoService`) |
| **TAG de auditoria** | `resolvePersistedTag()` — bloco sólido e colorido sempre visível (ver § 2.5), + faixa lateral na cor da tag |
| Baixa | faixa vermelha permanente "Baixado na base mestre — status permanente" quando `status` contém BAIXA ou `databaixa` preenchido |
| Adoção externa | faixa escura/âmbar "Adotado externo — registro de outra empresa" + anel âmbar no cartão |
| Divergência crítica | ícone + "Divergência Crítica" quando `_is_divergent_baixa` |
| Sincronização | `_is_synced` → "Sincronizado" / "Pendente Nuvem" |
| Registro | `asset.registro` |
| Data/hora da leitura | `_dataLeitura` (somente fora de adoção) |
| Origem → destino (adoção) | bloco de comparação: `endereco` (base) → `_localMaster`/local atual |
| QR Code | botão abre o modal com `QRCodeSVG` |
| Ação de conferência | botão circular → `handleMakeDecision` |

### 2.3 Modais da fase B

| Modal | Campos | Ações |
|---|---|---|
| Confirmar inventário | patrimônio, descrição, local de origem (filial/endereço) x novo local, aviso de baixa + `databaixa` | Cancelar · Confirmar · Confirmar + Foto |
| Item já conferido / conflito de localização | patrimônio, descrição, "Local do Registro" | Atualizar dados (só no mesmo endereço) · Ficha do ativo · Entendido |
| Não localizado | código lido | Incluir Manual · Voltar |
| Busca global (divergência) | etiqueta, resultados de todas as filiais | Vincular à unidade · Incluir manual |
| Novo registro (inclusão manual) | etiqueta, descrição, nº de série, quantidade, unidade, local (GPS), status NOVO ITEM | Salvar e Conferir |
| QR Code | etiqueta, QR renderizado | Fechar |

### 2.5 Tags de auditoria — Regras de Ouro

> **Motor:** `src/services/tagService.ts` (`determineAssetTag`, `resolvePersistedTag`,
> `TAG_POLICY`). **Renderização:** `AssetListItem.tsx` (lista), `AssetDetail.tsx`
> (ficha), `PublicKardex.tsx` (consulta pública). **Persistência:** campo
> `TAG_INVENTARIO` do ativo, gravado no ato da conferência.

| TAG | Regra | Cor da faixa / cartão |
|---|---|---|
| **PENDENTE** | `STATUS = ATIVO` no `endereco` original, ainda não conferido | **Cinza aço** (`slate-600`) |
| **BAIXADO** | `STATUS` contém BAIXA **ou** `databaixa` preenchido — **permanente e imutável**: continua BAIXADO mesmo localizado fisicamente | **Vermelho crítico** (`red-600`) |
| **CONFERIDO** | localizado exatamente no `endereco` original da base mestre | **Verde esmeralda** (`emerald-600`) |
| **ADOTADO** | localizado em endereço diferente do original, mas da mesma empresa | **Indigo/azul** (`indigo-600`) |
| **RE-ADOTADO** | já conferido em um endereço e reencontrado em outro durante o inventário | **Violeta/fúcsia** (`fuchsia-600`) |
| **NOVO ITEM** | inclusão manual, fora da malha original | **Laranja** (`orange-600`) |
| **ADOTADO EXTERNO** | **só no registo copiado** de outra filial após a confirmação do utilizador (`CMD_R_…`), ou em dado antigo com o «de → para» provado (`_localMaster` noutro endereço) | **Preto + âmbar** (`slate-950` / `amber-300`, com anel) |
| **ADOTADO DE OUTRA FILIAL** | registo de **origem** que ficou inventariado por outra filial — não é exibido na filial de contrato | **Ciano** (`cyan-600`) |
| **DIVERGÊNCIA** | etiqueta física ≠ `_plaquetaMaster`, ou `STATUS` ATIVO com `databaixa` (regra de ouro) | **Rose/vermelho** (`rose-600`) |
| **FALTA ETIQUETAR** | plaqueta mestre (ou etiqueta física) com a instrução `ETIQUETAR` e emplaquetamento **não confirmado** | **Âmbar/amarelo** (`amber-400`) |
| **ETIQUETADO** | era FALTA ETIQUETAR e o auditor confirmou a etiquetagem (`_plaquetado` / `TAG_INVENTARIO = ETIQUETADO`) | **Violeta** (`violet-600`) |

Regras de cálculo (`determineAssetTag`, na ordem):

1. `STATUS` ATIVO + `databaixa` → **DIVERGÊNCIA** (regra de ouro) antes de tudo.
2. Baixado (BAIXA ou `databaixa`) → **BAIXADO**, sempre — inclusive conferido.
3. `_plaquetaMaster = ETIQUETAR` (ou etiqueta física `ETIQUETAR`) → **FALTA
   ETIQUETAR**; só vira **ETIQUETADO** com confirmação explícita do
   emplaquetamento (`_plaquetado`). Conferir a presença do bem **não** conclui
   a etiquetagem.
4. **ADOTADO EXTERNO** — duas situações, e só estas:
   - a etiqueta é uma **cópia confirmada de outra filial** (`CMD_R_<FILIAL>_*`,
     ver "não localizado" abaixo): o registo criado na filial de contrato é o
     único que recebe a legenda. A derivação lê a etiqueta porque é a única
     prova do vínculo que desce da nuvem;
   - dado antigo de outra unidade com o «de → para» **provado**: `_localMaster`
     preenchido com um endereço diferente do `endereco`. Sem marca de auditoria
     (bem nunca lido) ou no **mesmo endereço da base**, não houve adoção e a
     regra normal decide — **CONFERIDO** se conferido, **PENDENTE** caso
     contrário. Um `ADOTADO EXTERNO` gravado antes desta regra também deixa de
     ser preservado nesses casos.
5. `_isNew` / `TAG_INVENTARIO = NOVO ITEM` → **NOVO ITEM**.
6. Etiqueta atual ≠ plaqueta mestre → **DIVERGÊNCIA**.
7. Não conferido → **PENDENTE**.
8. `_localMaster` diferente do local em auditoria → **RE-ADOTADO**.
9. `endereco` original igual ao local em auditoria → **CONFERIDO**; caso contrário **ADOTADO**.

**Persistência e retorno ao usuário**

- `TAG_INVENTARIO` é calculada **sobre o estado anterior** (antes de gravar
  `_localMaster`) e gravada junto com `_conferido`, para não perder RE-ADOTADO.
- Tags de decisão explícita (`ADOTADO EXTERNO`, `NOVO ITEM`, `RE-ADOTADO`) são
  preservadas por `resolvePersistedTag` em vez de recalculadas.
- A conferência de um baixado **não** sobrescreve `status` com `CONFERIDO`.
- A ficha (`AssetDetail`) grava `TAG_INVENTARIO` ao «Salvar e Conferir»,
  calculada com a **unidade em auditoria** (prop `unit` — nunca o `tenantid`
  do contrato, que fazia todo o ativo parecer de outra unidade).
- Coluna do arquivo de retorno: `AUDITOR_TAG_REGRA_OURO`
  (`App.tsx` e `Dashboard.tsx`), o PDF do BOOK (`reportGenerator.ts`) e a
  impressão (`AssetPrintView.tsx`) leem a tag por `tagParaSaida`: o valor
  gravado, com correção do legado `ADOTADO EXTERNO` quando o ativo está no
  próprio endereço da base.
- **NÃO LOCALIZADO (regra de unidade):** o inventário acontece **sempre** dentro
  da unidade selecionada e autorizada. Quando a plaqueta lida/digitada não existe
  nela, a tela diz que o bem não foi localizado e oferece duas saídas:
  1. **Incluir manualmente** — cria um `NOVO ITEM` nesta unidade/endereço;
  2. **Pesquisar em outras Unidades** — `findAllByEtiqueta` lista os registos de
     outra unidade e abre a **Ficha do Ativo em modo leitura** (`renderFichaPreview`),
     com **"Copiar dados para novo item"** ou **"Voltar"**, que retorna ao
     formulário de origem sem alterar nada.
     A cópia usa **lista branca** (`utils/copyAssetForNewItem.ts`): só viajam
     `descricaodoativo`, `serial`, `qt`, `dataaqusic`, `nomefornecedor`,
     `notafiscal`, `vlraquisic`, `contacontabil` e `centrodecusto`. Ficam de
     fora `id`, `primarykey`, `tenantid`, `_is_synced`, `_isNew`, `_conferido`,
     `_auditor`, `_dataLeitura`, `_localMaster`, `TAG_INVENTARIO`, `subreg`,
     `databaixa` e `sn1_recno` — sem isso o registo novo podia nunca subir
     (`_is_synced`) ou apontar para o original (`primarykey`/`sn1_recno`).
     O registo novo recebe **identidade própria, única e sequencial** — não herda
     `sn1_recno` nem `registro` da origem:
       - `rad_recno` = `registro` = **`rad_<UNIDADE>_<DISPOSITIVO>_<000001>`**
         (ex.: `rad_010101_7K3F_000001`): `rad_` = REGISTRO ADOTADO, o primeiro
         token da unidade, o código curto e estável da instalação e a sequência
         de 6 dígitos. Unidade + aparelho existem para que **dois aparelhos ou
         duas unidades nunca emitam o mesmo rótulo**; a sequência sai do
         contador persistido (`gbr_rad_counter`) e dos rótulos já na base, por
         isso continua mesmo depois de o item ser apagado;
       - `subreg` = **`0001`** sempre: cada cópia abre um registro novo, logo é
         o primeiro sub-item desse registro;
       - o RAD sai no ficheiro De/Para na coluna **`AUDITOR_RAD_RECNO`**.
     Assim o registo adotado fica identificado **mesmo quando o utilizador
     esquece de preencher o `sn1_recno`** na origem, e sobe com `sn1_recno`
     nulo, sem duplicar a chave de ninguém. O `sn1_recno` e o `registro`
     originais ficam em `_copiadoDeRecno` / `_copiadoDeRegistro`.
  O registo de outra unidade **nunca** é movido, renumerado ou adoptado — o que
  existia antes ("Vincular a esta Unidade" e a adoção automática no clique) foi
  removido, e com isso a tag `ADOTADO EXTERNO` deixou de ser produzida.

### 2.4 Seleção de localidade (fora desta tela)

A lista de locais com progresso, a busca por endereço (debounce de 300 ms), o
aviso de âncora GPS, o banner de modo offline e o botão «Nova Localidade» vivem
no `AddressSelector` (`docs/COMPONENTS_MAP.md` §3) e não são reimplementados
nesta tela.

O local criado em «Nova Localidade» é gravado no índice `addresses` por
`localDb.assets.ensureLocalAddress` (contrato + filial + `codigo_endereco`) e a
lista é recarregada logo depois — o local fica escolhível sem sair do ecrã. O
registo é **aditivo**: as localidades que o ecrã já mostra são fixadas no
índice, porque `getLocationsWithStats` só deriva localidades dos ativos quando
`addresses` está vazia (gravar uma linha isolada esconderia as restantes).

---

## 3. Validações e checks

### 3.1 Bloqueios de entrada

| # | Check | Comportamento |
|---|---|---|
| 1 | **Geofence / GPS** (`GPSComplianceGuard`) | valida lat/lng contra `UnitConfig.radius_meters` (Turf); fora do raio não abre a tela (perfis ADMIN/MASTER têm bypass) |
| 2 | **Âncora GPS da unidade** (`unitConfig` nulo) | o `AddressSelector` bloqueia a abertura de localidade e a criação de local, exceto bypass `isAdminEmail`; o `GPSComplianceGuard` continua a validar a entrada em `INVENTORY` |
| 3 | **Fila de sincronização** (`isSyncLocked` em `App.tsx`) | acima de `MAX_SYNC_QUEUE_SIZE` a tela é substituída por "Sistema Bloqueado" (exceto admin) |
| 4 | **Motor Dexie** | enquanto `sqliteService` não inicializa → tela "RE-INICIALIZANDO SISTEMA GBR" |

### 3.2 Checks de leitura

| # | Check | Comportamento |
|---|---|---|
| 5 | Debounce de leitura | mesma etiqueta em < 2 s é ignorada |
| 6 | Modal aberto | leituras ignoradas enquanto há modal (`scannedAsset`, `scannedResult`, duplicado, inclusão manual) |
| 7 | Resfriamento | 500 ms entre leituras |
| 8 | Temperatura | > 48 °C bloqueia o scanner; < 45 °C libera |
| 9 | Inatividade | 30 s sem leitura → standby térmico (toque retoma) |
| 10 | Lanterna | auto-off em 15 s |

#### Regra da retomada do leitor (A9 — rescan-after-failure)

Um erro de arranque da câmara não deixa o leitor parado à espera de que o
operador repare no aviso: o arranque é **retomado automaticamente**, com
orçamento fixo (`RESCAN_MAX_ATTEMPTS = 3`, `RESCAN_DELAY_MS = 1500` ms, em
`Scanner.tsx`).

| Situação | Comportamento |
|---|---|
| Falha transitória (fonte ocupada por outra app, `NotReadableError`, track reclamado, WebView a voltar do segundo plano) | retoma sozinho até 3 tentativas; o aviso mostra o motivo real e «a retomar automaticamente…» |
| Erro **permanente**: permissão negada, aparelho sem câmara, contexto inseguro (HTTP), API ausente ou falha de enumeração | **não** retoma — repetir não muda o resultado. Fica o erro real e o botão «Tentar Novamente», que repõe o orçamento a zero |
| Pausa, segundo plano, inatividade | a retomada pendente é cancelada (não adiada) e **não consome tentativa**: a tentativa só conta quando chega mesmo a arrancar |
| Câmara viva | o orçamento volta a zero e o aviso é limpo |
| Instância que falhou | é libertada (`stop()` + `scannerRef = null`) antes da nova tentativa; sem isso a guarda de arranque devolvia cedo e nenhuma retomada corria |

**Falha de descodificação não é rescan.** `noRegion`, `regionTooSmall` e
`decodeFailed` (`utils/scanDiagnostics`, item A3, PR #268) são **diagnóstico**:
ficam num ring de 30 tentativas em memória, sem storage e sem o texto do código
lido. A única acção que desencadeiam é o rearme por `noRegion` (A9b, abaixo) —
`decodeFailed` e `regionTooSmall` não reiniciam nada.

Desde o A1a o ring tem leitor: o rodapé do leitor mostra a última tentativa e o
perfil (`Última tentativa: Sem recorte · performance 10 fps`; `regionTooSmall`
acrescenta as dimensões do recorte). É uma linha de texto, não um painel, e só
aparece depois de haver tentativa.

No **Gestor de Base** existe o painel do A1b: as últimas 30 tentativas
agregadas por motivo, com contagem e fatia, a última tentativa e os botões
«Atualizar» e «Limpar». O painel lê o mesmo ring — não guarda cópia própria e
não envia nada para a rede.

O ring é **da sessão**: o `Inventory` chama `resetScanDiagnostics()` ao montar
(A2), para a linha não mostrar um motivo do local anterior. Fechar e abrir a
câmara dentro da mesma sessão não limpa nada.

**Excepção — `noRegion` (A9b).** Recorte ausente não é enquadramento: o pipeline
está sem região e o ZXing não recebe imagem, por isso apontar melhor não
resolve. Ao terceiro quadro **seguido** sem recorte o Scanner rearma a câmara
**uma vez** (`NO_REGION_REARM_THRESHOLD = 3`). Uma série longa não entra em
ciclo; uma leitura confirmada repõe a contagem, para que uma série nova possa
voltar a rearmar. Pausa, segundo plano e inatividade não consomem o rearme —
ficam à espera da próxima tentativa.

Cada rearme incrementa um contador **da sessão** (`noRegionRearmCount`, limpo com
o ring) e, se a leitura chegar depois do rearme, também o par
`noRegionRearmResolvedCount`. O painel do Gestor de Base mostra os dois —
«Rearmes por falta de recorte: N (resolveram: M) · dispara ao 3.º quadro seguido
sem recorte» — e o «Limpar» repõe ambos. É este par que dá **veredicto** ao
limiar: 3 rearmes com 0 leituras significam que o A9b não resolve nada e deve
sair; rearmes que resolvem quase todos dizem que o limiar pode subir. O número
da frase vem de `NO_REGION_REARM_THRESHOLD`: afinar o limiar muda a constante e
o texto ao mesmo tempo, nunca um sem o outro.

**Simetria do arranque (captura 5).** O painel conta as **três** recuperações
que existem, não só o rearme do A9b: «Arranque da câmara: N retomadas
automáticas (A9) · M «Tentar Novamente»». A retomada do A9 conta quando chega a
arrancar — uma retomada agendada e cancelada por pausa, segundo plano ou
inatividade não gasta orçamento nem entra no número —, e o toque manual tem
contador próprio, para o par ter leitura: «3 retomadas, 0 toques» diz que o
leitor volta sozinho; «0 retomadas, 3 toques» diz que só o operador o traz de
volta. Os dois contadores são da sessão e o «Limpar» repõe-nos, como o ring; a
mesma linha segue no texto exportado (`utils/scanDiagnosticsExport`).

**Feedback por motivo (captura 11).** O rodapé diz o motivo a quem olha; o som
e a vibração dizem-no a quem aponta. `playScanFeedback` passou a receber o
desfecho: «lido» mantém o bip de 880 Hz e a vibração de 100 ms; `decodeFailed`
dá um toque curto e agudo (25 ms); `noRegion` dá **três toques graves** — o gesto
é parar de insistir no mesmo sítio, não aproximar. O estímulo só dispara ao
segundo quadro **seguido** com o mesmo motivo (no arranque o primeiro quadro
ainda não tem recorte e não apita) e nunca duas vezes em menos de 2,5 s: a
10 fps, um bip por quadro seria uma vibração contínua e um ecrã a oscilar de
motivo não pode virar uma metralhadora de bips. `regionTooSmall` fica **sem**
estímulo próprio — continua no rodapé, e o zoom é uma decisão do operador. O
modo «Silencioso» e a economia de bateria continuam a mandar (o padrão encurta
para metade). No APK o toque vai pelo Haptics **nativo**, não pela
`navigator.vibrate`: a WebView expõe a API da Web mas descarta a chamada sem um
toque de confiança do utilizador, e o operador aponta a câmara sem tocar no
ecrã. Os tempos são os mesmos (`100`/`25`/`[40, 70, 40]`). O que só um aparelho
valida: o timbre e o padrão táctil distinguirem-se com o telemóvel na mão; no
jsdom provam-se as chamadas, não o estímulo.

**Um sinal por desfecho (etapa 4 da agenda do leitor).** `resolveFeedbackChannel`
decide **um** canal: «Som» toca, «Vibrar» vibra, e «Som e vibração» fica com o
som — dois estímulos ao mesmo tempo pareciam dois acontecimentos. Em economia
de bateria «Som e vibração» passa a vibrar, que é o estímulo barato; quem
pediu «Som» continua a ouvir. Os padrões distinguem-se: `read` é o gravado
(880 Hz, 100 ms), `alreadyChecked` é o já conferido (1040 Hz, toque duplo) e
`refused` é o não gravado (220 Hz, um toque seco) e `unsaved` é a leitura
entregue sem gravação (660 Hz, neutro). O sinal só sai **depois** de
a promessa da gravação fechar: no leitor nativo há o aviso «a gravar…» nesse
intervalo, e uma recusa (a base devolve `false` ou rebenta) leva o sinal grave
e o cartão «Código lido — NÃO gravado», nunca o «Lido!».

**Orçamento térmico medido antes do degrau (captura 7a).** O bloqueio dos 48 °C
(regra térmica) pára as leituras, e a captura 7 é baixar os fps antes de ele
chegar; mas um degrau escolhido por intuição pode só tornar o leitor mais lento
sem adiar nada. `utils/thermalBudget` mede primeiro: o tempo de **leitor a
correr** até ao bloqueio — em standby, em pausa ou já bloqueado a câmara está
parada e conta como tempo fora —, uma amostra por episódio (o poller de 5 s volta
a ver 49 °C e não conta duas vezes), e um episódio abaixo de 1 s não é amostra (o
leitor abriu já a 48 °C). O anel guarda as últimas 10 e o painel mostra a
mediana («Leitor até 48 °C: 12,4 min (n=1)»): é a mediana, e não o pior caso,
que decide o degrau. A regra térmica e o relógio vivem juntos em
`hooks/useThermalBudget`, alimentado pelos três sinais que o ecrã já tem —
temperatura do poller, leitor aberto, standby —, para a regra que pára as
leituras e a medição que decide o degrau não poderem divergir. **O rótulo
antigo «CPC 27» estava errado e saiu**: CPC 27 / NBC TG 27 é a norma do ativo
imobilizado (depreciação, laudo imutável — `services/depreciationService`,
`createCampaignSnapshot`) e o *impairment* é o CPC 01; esta é uma regra de
hardware. Nada em storage:
o reset da sessão (entrada no inventário) e o «Limpar» do painel são o mesmo
reset e repõem o anel e o relógio. O degrau de fps (7b) fica para depois de
haver números; o que só um aparelho valida é se o degrau adia mesmo os 48 °C e
se o tempo medido corresponde a calor (armazém quente ≠ sala fria).

**Onde está a temperatura (e o que é simulado).** Até aqui a ponte
`window.ThermalModule` era uma promessa: o JS procurava-a, nada a definia (o
repositório não versiona `android/` — o APK nasce com `npx cap add android`) e
em todo o aparelho a leitura caía nos 35–42 °C simulados, o que tornava a regra
dos 48 °C inerte e mandava números inventados para o log térmico da nuvem. O
casco versionado em `android-overlay/MainActivity.java` registra agora a
interface no WebView (`addJavascriptInterface(…, "ThermalModule")`) e devolve
JSON com a temperatura **da bateria** (`EXTRA_TEMPERATURE`), o nível e o
`thermalStatus` do sistema (`getCurrentThermalStatus`, API 29+); sem leitura do
sensor devolve `null` e `source: "unavailable"`. A leitura chega marcada
(`DeviceMetrics.source`): só `device` bloqueia leituras, entra no orçamento
térmico e vai para `log_inventario_termico`; a simulada serve o preview e a
faixa de homologação mostra «(simulada)». O que só um aparelho valida: o APK
compilar com a classe (precisa de um build `/apk`), o modelo expor
`EXTRA_TEMPERATURE`, e se a bateria chega aos 48 °C em armazém quente — o sensor
é a bateria, não a junção do SoC, pelo que o limiar pode ter de ser outro,
escolhido com os dados que a 7a passa a poder recolher — o **protocolo dessa
recolha** (que amostras, que campos, o que se descarta e a regra da margem)
está em `docs/PROTOCOLO_CAPTURA_7A.md`.

**Exportar o diagnóstico (captura 4).** «COPIAR DIAGNÓSTICO» põe na área de
transferência um bloco de texto com o agregado das tentativas, o par de rearmes
com o limiar e a mediana até ler (formato em `utils/scanDiagnosticsExport`). O
texto é lido **no momento do clique** e mostrado por baixo do botão, para se
poder seleccionar à mão quando o navegador recusa a cópia — nesse caso o botão
diz «NÃO COPIÁVEL», não finge que copiou. Não leva o código lido nem dados do
ativo: pode ir por mensagem ou email sem expor inventário.

**Prova de leitura (captura 6).** A descodificação real é provada fora do jsdom:
`tests/e2e/provaLeitura.spec.ts` abre `/prova-leitura.html`, monta o `Scanner` e
troca a câmara por um `MediaStream` gerado num `<canvas>` com um QR de texto
conhecido — o mesmo caminho html5-qrcode + ZXing que corre no aparelho. A página
só entra no build com `VITE_PROVA_LEITURA=1` (é o job de E2E do CI que a pede);
o artefacto que vai para o telemóvel não a leva. Não substitui a prova num
aparelho: prova que o pipeline descodifica, não que lê numa etiqueta suja, torta
e mal iluminada.

**Câmara listada (captura 6b).** Quando o `Html5Qrcode.getCameras()` devolve
câmaras, o leitor abre pela última (a traseira principal) e **fica aberto**: a
lista é informação para a UI — é ela que faz aparecer o botão de troca —, não
uma entrada do arranque. Só a troca de câmara fecha e reabre o leitor. Antes
desta correção a lista entrava em estado, mudava a identidade do arranque e o
efeito desmontava a câmara acabada de abrir: o vídeo parava em «Scanner paused»
sem erro visível e sem segunda tentativa.

É também este o caminho que a prova de leitura atravessa: o harness responde ao
`enumerateDevices` com **duas câmaras sintéticas**, e a spec exige que «Trocar
Câmera» apareça (o botão só existe com 2+) antes de esperar a leitura. Assim o
E2E não fica no `facingMode` que a captura 6 usou para contornar o defeito: ele
prova o arranque por `deviceId` e que a câmara continua viva depois da lista.

**Tempo até ler (captura 2).** Por leitura confirmada, o Scanner guarda quanto
tempo passou desde o primeiro quadro com recorte válido que o ZXing não
descodificou (`decodeFailed`). O painel mostra a mediana e o P95 — «Mediana
até ler: 840 ms · P95 1150 ms · n=5», ou «sem amostra» quando ainda não há. `regionTooSmall` e
`noRegion` **não** abrem o relógio (aí o problema é zoom/pipeline, e já tem
contador próprio), e um rearme reinicia-o: o tempo de arranque não pode entrar
na conta como se fosse o operador a demorar.

**Tempo até confirmar (captura 2b).** Por leitura confirmada, o Scanner guarda
também o intervalo entre a descodificação e a confirmação — o tempo que o
operador espera entre o código lido e o «Ativo Conferido com Sucesso» (consulta
à base, regra de ouro e log de auditoria). O painel mostra a mediana —
«Confirmação após descodificar: 42 ms · n=5», ou «sem amostra» quando ainda
não há —, e o texto exportado leva a mesma linha. Uma leitura descartada
(`handleScan` devolve `false`) ou **recusada** pelo banco não entra: não houve
confirmação. É este número, lido antes e depois da v13 com as mesmas etiquetas
reais, que mede o ganho dos índices: 20 leituras seguidas de «Atualizar» dão a
mediana da versão instalada, e a mesma ronda na versão anterior dá a linha de
base. O que só um aparelho valida é a comparação entre as duas versões —
não o formato das linhas.

**As fases do tempo de confirmação (captura 2c).** O total da 2b é desdobrado
em quatro linhas — `Confirmação — leitura`, `— gravação`, `— auditoria` e
`— callback` —, cada uma com a sua mediana e `n`, no painel e no export. A
leitura é o `scanAsset`; a gravação é o `update` dos dois espelhos (`ativos` e
`local_assets`, com a manutenção dos índices); a auditoria é o `auditLogs.add`
da conferência; o callback é o `onUpdateAsset`, que actualiza o estado global.
Só o caminho que grava entra, e o total e as fases são fechados **juntos**,
só quando o `handleScan` devolve `true` (gravação confirmada): o Scanner abre a
medição na descodificação, o `handleScan` acumula as fases e o fecho grava as
cinco amostras — ou nenhuma, se a leitura for descartada, recusada ou resolvida
sem confirmar a gravação. Assim o `n` do total e o `n` de cada fase são os
mesmos, e as medianas comparam a mesma população (antes, uma leitura sem
gravação entrava no total e ficava fora das fases). Repetir uma gravação
(captura 3) não abre medição, logo também não entra. A soma das fases pode ser
menor que o total porque há trabalho entre elas. É este desdobramento que
decide a próxima optimização: sem números de aparelho, qualquer escolha é uma
inferência.

**Etiqueta repetida.** A mesma etiqueta lida outra vez dentro de 2 s não grava:
o `handleScan` devolve `painel` e o aviso «Leitura repetida» diz o motivo real,
com o leitor calado por baixo. O cartão âmbar «não gravado» seria uma segunda
resposta para a mesma leitura.

**Repetir a gravação (captura 3).** Quando o banco recusa uma leitura, o texto
já descodificado fica retido **em memória** (nunca em storage) e o cartão «Código
lido — NÃO gravado» oferece «Repetir gravação»: a repetição segue o mesmo caminho
de gravação, sem passar pela câmara, e só confirma com som, flash e «Lido!» se o
banco aceitar. Uma repetição que falha mantém o texto, para se tentar outra vez.
O texto morre com o leitor — fechar e reabrir não deixa gravação pendente — e
morre também quando o contexto muda: o `Inventory` passa `scanContext` (unidade
e local), porque repetir noutro sítio gravaria o item no inventário errado; essa
validação tem uma regra só, no leitor.

«Aceitar» é literal: **resolver a promessa não é gravar**. O `handleScan`
devolve `false` quando descarta a leitura sem gravar — cooldown de 500 ms,
standby térmico ou modal aberto —, e nesse caso não há som
nem «Lido!», na leitura directa como em «Repetir gravação» (na repetição o
texto fica retido e o aviso diz que não chegou a ser tentada). Rejeitar continua
a significar lido-mas-recusado, que é o cartão de aviso.

**As outras saídas do `handleScan` também não confirmam.** A ficha de
confirmação (auto-confirmação desligada) e o ativo divergente leem o código e
não gravam nada: a primeira fica à espera do toque em «Confirmar», o segundo
grava só o log de divergência e abre a resolução global. Também aí o
`handleScan` devolve `false`: sem som, sem flash verde e sem «Lido!», porque
nada foi gravado. O passo que falta diz-se na própria ficha ou na resolução,
que abrem por cima do leitor e o pausam — um aviso do leitor ficaria por baixo
do modal.

`decodeFailed` e `regionTooSmall` continuam a **não** reiniciar nada: esses têm
recorte, e aí o problema é do operador. Reiniciar a cada quadro não
descodificado gastaria sensor e bateria sem ganho. As recuperações automáticas
são, portanto, duas: a de **arranque** (A9) e a de `noRegion` (A9b).

#### Leitor nativo ML Kit (agenda, fases 6 e 7)

O leitor web (html5-qrcode + ZXing) continua a ser o leitor de omissão. No
Android, o Gestor de Base → **Diagnóstico de Leitura** tem o botão «Leitor
nativo (ML Kit): LIGADO/DESLIGADO». Com a marca ligada, o próximo leitor que
abrir usa o plugin `@capacitor-mlkit/barcode-scanning` (`NativeScanner.tsx`);
em qualquer outro caso, ou no botão «Usar leitor antigo», abre o leitor web.
A fase 8 só troca o leitor antigo depois do teste em campo mostrar ganho real.

- **Camada transparente:** o plugin desenha a câmara por trás da WebView.
  O body recebe `barcode-scanner-active` (esconde a app e fica transparente) e
  a camada do leitor (`.native-scanner-layer`) fica visível por cima.
- **Modal por cima do leitor:** a ficha de confirmação, o lote, o item
  duplicado e a resolução global são modais do ecrã de origem. Como a app está
  escondida, o leitor nativo recebe `isCoveredByModal`, para a câmara, tira a
  classe do body e deixa o modal visível; ao fechar o modal a câmara abre
  outra vez. Sem isto a ficha abria por baixo da câmara (teste de campo de
  21/12/2026). O leitor web não muda: o modal já fica por cima do vídeo.
- **Ciclo de vida:** a leitura pára e recomeça com pausa, segundo plano,
  inatividade, troca de modo, reinício e saída do ecrã; ao fechar, o plugin
  para (`stopScan`), os ouvintes saem e a classe do body é removida.
- **Mesma regra de leitura:** a janela de repetição de 2 s, a gravação só
  confirma com `onScan` diferente de `false`, o texto retido para «Repetir
  gravação» e os avisos são os mesmos do leitor web.
- **Foco, lanterna e zoom (fase 7):** o ML Kit faz foco automático contínuo;
  a lanterna e o zoom usam `isTorchAvailable`/`enableTorch`/`disableTorch` e
  `getMinZoomRatio`–`setZoomRatio`. O factor de zoom guardado é reposto em cada
  arranque.
- **Zoom de arranque por modo (etapa 3):** sem preferência guardada, as barras
  abrem a 1,0x e o QR a 1,5x (`utils/scannerStartZoom`, constante
  `SCANNER_START_ZOOM`). O valor nunca desce de 1,0x nem passa do máximo que o
  aparelho reporta; o botão de reduzir também para em 1,0x. A preferência do
  operador (`gbr_scanner_zoom`, relativa ao mínimo da câmara) ganha ao valor do
  modo. O número no ecrã é o zoom do aparelho, com uma casa decimal (`1.0x`), e
  o diagnóstico mostra o intervalo do aparelho e o valor de arranque
  (`zoom 1.0x–4.0x · arranque 1.0x`).
- **Diagnóstico de câmara (fase 7):** o painel e o «Copiar diagnóstico» mostram
  a linha do leitor nativo: ativo, módulo ML Kit, permissão, lanterna, zoom e
  último erro. Sem uso do leitor nativo, o export não muda.
- **Sinal depois de gravar (etapa 4):** enquanto a chamada à base corre, o
  leitor mostra «A gravar…» (`#scanner-saving`) e não dá som nem vibração. No
  fim há **um** sinal: o do gravado, ou o da recusa quando a base devolve
  `false`, lança, ou resolve sem dizer que gravou (`void`). Esse último caso é
  «lido, não gravado»: nada de «Lido!», cartão com o motivo e texto retido. O
  sinal dele é **neutro** (`unsaved`, 660 Hz) e **sem flash vermelho** — ali
  nada falhou; o flash e o tom grave são só da recusa. Os três desfechos e o
  que cada um pede vivem num só sítio: `utils/scanOutcome`
  (`classifyReadingOutcome`, `feedbackForOutcome`). A recusa mostra o cartão «Código lido — NÃO gravado» com o
  motivo e o botão «Repetir gravação» (o texto retido já existia para a falha).
  A repetição mostra o mesmo texto da leitura directa: sem motivo escrito, o
  texto da recusa; numa leitura sem gravação, o texto de «lido, não gravado».
  A duração da chamada entra no diagnóstico como «Tempo de gravação: N ms ·
  n=N», no painel e no COPIAR DIAGNÓSTICO. Entram só as leituras com desfecho
  da base (gravadas e recusadas); uma leitura sem gravação (`void`) não conta,
  porque nada foi gravado nem recusado. Os dois leitores seguem a mesma
  classificação: a recusa (`false`) mostra o cartão com o motivo, e a ficha de
  confirmação à espera de toque devolve `painel` — a ficha é a única resposta.
- **Contador de leituras:** a linha no fundo do leitor mostra o total de eventos
  `barcodesScanned` recebidos (`leituras N`) e o início do último texto lido
  (`último: …`). O contador sobe a cada evento, mesmo quando a app recusa a
  leitura, e atualiza no ecrã de imediato. No teste de campo: `leituras 0` quer
  dizer «o leitor não leu»; `leituras 1` com a ficha fechada quer dizer «leu e a
  confirmação não apareceu».
- **Só dentro da caixa azul (etapa 2):** o evento `barcodesScanned` traz as
  pontas de cada código já em pixels do ecrã, com rotação e recorte do
  `FILL_CENTER` incluídos (`BarcodeScannerHelper.normalizeCornerPoints`). A
  caixa do ecrã é medida no momento da leitura e convertida para o mesmo
  espaço por `devicePixelRatio` (`utils/scanBoxGeometry`). Entra só o código
  cujo **centro** cai na caixa; entre os que entram ganha o que cobre mais área
  **dentro** dela, e não o mais forte — era isso que gravava a plaqueta
  vizinha. Sem nada dentro, a leitura não é entregue: aparece «Código fora da
  caixa — aponte ao centro» e o contador sobe. Sem pontas devolvidas pelo ML
  Kit, o primeiro código é aceite como antes e contado como «sem geometria».
  A caixa do leitor nativo passa a ter o mesmo tamanho do `qrbox` do leitor
  web: largura do viewfinder e 200 px de altura para barras, e 250×250 para QR.
- **Contadores da caixa:** o painel e o «Copiar diagnóstico» mostram «Caixa
  azul: N aceites · N fora (ignoradas) · N sem geometria» e a geometria da
  última leitura julgada (tamanho e posição da caixa, centro do código). A
  geometria fica lá para corrigir um ecrã invulgar sem adivinhar. O leitor web
  filtra pelo recorte do `qrbox` e não alimenta estes contadores.
- **Manifesto:** o workflow `android-build.yml` declara
  `com.google.mlkit.vision.DEPENDENCIES = barcode_ui` no `AndroidManifest.xml`
  e falha se a linha faltar.

### 3.3 Checks de integridade do ativo

| # | Check | Comportamento |
|---|---|---|
| 11 | **Filial** | ativo de outra `filial` adotado automaticamente como `ADOTADO_EXTERNO`, com atualização de filial e `_localMaster` |
| 12 | **Endereço** | mesma filial e endereço diferente → `ADOTADO` (sobra física no De/Para) |
| 13 | **Já conferido** | clique não abre a ficha; abre o modal "Item já Conferido"/"Conflito de Localização" |
| 14 | **Etiqueta duplicada** (`TAG_DUPLICIDADE = ETIQUETA+1REGISTRO`) | confirma todos os registros pendentes da mesma etiqueta na filial/unidade |
| 15 | **Baixa ativa** (`_is_divergent_baixa`) | modal vermelho "Divergência Crítica" com `databaixa` antes de confirmar |
| 16 | **Ativo baixado** | não entra na lista de pendentes; ao ser localizado é registrado e aparece em "Conferidos" **permanentemente como BAIXADO** (o `STATUS` de baixa não é sobrescrito) |
| 17 | **Não localizado** | grava `DIVERGENCIA` em `audit_logs` e oferece busca global / inclusão manual |
| 18 | **Busca por descrição** | termo não numérico procura em `descricaodoativo` (não só etiqueta) |
| 19 | **Resultado em lote** | vários registros com a mesma etiqueta → botão "Conferir os N registros do resultado" |
| 20 | **Seleção manual** | marcar vários ativos à mão (não confundir com a conferência em lote por plaqueta, que abre sozinha); `handleBatchConfirm` confirma **apenas** os não conferidos e **exige o endereço do inventário** |
| 21 | **Persistência espelhada** | grava cópia em `localStorage` (`gbr_backup_<tenant>_<filial>`) antes de atualizar; recovery boot reinjeta órfãos |

### 3.4 Checks de gravação

| # | Check | Comportamento |
|---|---|---|
| 22 | Tenant/filial canônicos | `cleanAndCapitalizeAsset` normaliza `tenantid`/`filial` em maiúsculas e rejeita tenant vazio ("Erro de Governança") |
| 23 | Auditoria | cada conferência grava `CONFERENCIA` (ou `DIVERGENCIA`) em `audit_logs` via `localDb` |
| 24 | Local-first | atualização em `localDb.assets` + `_is_synced = 0`; a nuvem sobe depois pelo sync |
| 25 | Novo item | `_isNew = true`, `TAG_INVENTARIO = NOVO_ITEM`, `_conferido = true`, `currentCampaignId` da campanha ativa, `endereco`/`AUDITOR_LOCAL_AUDITADO` = local atual |
| 26 | Encerramento | "Finalizar lote" abre a `SIGNATURE` (assinatura do auditor) |
| 27 | TAG de auditoria | `TAG_INVENTARIO` calculada e gravada em toda confirmação (scanner, decisão na lista, modal, lote); coluna de retorno do inventário |
| 28 | **Escopo de endereço** | sem termo de busca, a lista só contém ativos cujo endereço efetivo (`_localMaster` → `endereco` → `LOCALIZACAO` → `CENTRO_CUSTO`) é o do endereço escolhido; o estado vazio informa o endereço e a aba (pendentes/conferidos) |

### 3.5 Regras que vivem em outra tela (não duplicar aqui)

| Regra | Onde |
|---|---|
| Foto obrigatória em divergência / novo item | `AssetDetail.tsx` (bloco Evidência Fotográfica: «Adicionar foto»/«Trocar foto» e foto em ecrã inteiro ao toque) |
| Campos editáveis da ficha e campos do QR | `AssetDetail.tsx` / `FieldConfigurator.tsx` (`editableFields`, `qrCodeFields`) |
| Edição de endereço, conta, centro de custo, valor, fornecedor, NF | FICHA DO ATIVO (`AssetDetail`) |
| Termo de aceite e assinatura | `Signature.tsx` |
| Criação/edição de localidades | `UnitConfigurator` / modal "Nova Localidade" |

---

## 4. O que estava inacessível e foi restaurado

A tela tinha as funções implementadas, mas sem gatilho na interface — várias
presas em um bloco `if (isOfflineValidationEnabled)` (constante `false`) usado
apenas para calar o ESLint:

| Item | Antes | Depois |
|---|---|---|
| Campo de busca | `readOnly` e o teclado numérico nunca era renderizado → **impossível digitar** | input editável no **cabeçalho** (etiqueta e descrição), no lugar da barra grande acima da lista |
| Teclado numérico | componente morto | removido (não servia para busca por descrição) |
| Busca por foto (OCR) | botão chamava `ocrInputRef.click()` sem `<input type="file">` na árvore → inerte | **removida**: apontava para `/assets/ocr/*` inexistente e falhava em silêncio; a leitura fica com o leitor de câmera (código de barras/QR) |
| Progresso da localidade | só no `AddressSelector` | barra + `conferidos/total/%` no cabeçalho e na barra de ação |
| Seleção manual | estado inalcançável | botão no cabeçalho + barra "selecionados / Conferir / Cancelar" |
| Finalizar lote | `onOpenSignature` sem botão | "Finalizar lote" na barra de ação |
| Conferir resultado da busca | `handleConfirmSearchBatch` sem botão | botão quando há vários registros da mesma etiqueta |
| Incluir novo registro | `handleCreateNew` sem botão | botão no estado vazio com termo buscado |
| Digitar código manualmente (leitor) | abria direto o formulário **NOVO REGISTRO** | fecha a câmera e devolve o foco à busca para digitar o código; a criação continua em "Incluir novo registro" |
| Formulário de novo registro | `onChange` gravava `ETIQUETA`/`DESCRICAODOATIVO`/`SERIAL`/`QT` (maiúsculas) enquanto os `value` liam minúsculas → **campos não aceitavam texto** | bindings corrigidos (`etiqueta`, `descricaodoativo`, `serial`, `qt`) + `endereco` do local atual |
| Restauração de scroll | `handleRangeChanged` nunca ligado ao Virtuoso | `rangeChanged` conectado |
| `isSearchVisible` / `showScrollTop` | estado morto | removido |

---

## 5. Pendências conhecidas (não implementadas)

1. **Flags de `unit_configs`** (`requireNf`, `requireSeriado`, `requirePlaqueta`,
   `allowNewAssets`, `allowWriteOffs`, `hasGps`) existem na tabela Dexie, mas **não**
   no tipo `UnitConfig` consumido pela UI — nenhuma tela as valida hoje.
2. **Filtros de lista** limitam-se a `Ativos` / `Conferidos`; não há filtro por
   conta contábil, centro de custo, faixa de valor ou divergência.
3. **Campos contábeis** (conta, centro de custo, valor, fornecedor, NF, recnos
   Protheus) aparecem na ficha do ativo, não na linha do inventário.
4. **Foto obrigatória** é aplicada na ficha (`AssetDetail`), não no momento da
   confirmação na lista.
5. **DIVERGÊNCIA no EMPLAQUETAR** (plaqueta de substituição) é apenas exibida na
   tela de etiquetagem; não há fluxo dedicado de troca de plaqueta com registro
   da etiqueta antiga → nova.
