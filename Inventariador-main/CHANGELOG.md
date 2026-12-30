# Changelog

All notable changes to the GBR KARDEK Inventariador project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Corrigido — a âncora aparece já e a busca distingue os motivos da falha

- **O que era:** a tela de âncora esperava pelas consultas à nuvem
  (`inventory_config` e `unit_configs`) sem prazo. Com a rede pendurada, a
  filial aparecia «AGUARDANDO LIBERAÇÃO · FALTA ÂNCORA» mesmo com a âncora
  gravada no aparelho. A busca por nome de filial («CICOPAL») chamava o
  Nominatim, que não conhece nomes de filial, e mostrava «SEM REDE» mesmo
  quando o servidor não respondeu ou o tempo esgotou. O espelho
  `localDb.unitConfigs.toArray()` devolvia sempre `lat: 0, lng: 0`.
- **Agora:** `fetchUnitConfigs` entrega as âncoras locais antes da nuvem
  (`aoCarregarLocais`) e as consultas à nuvem têm prazo de 6 s (`PRAZO_NUVEM_CONFIGS_MS`).
  A busca usa a âncora da filial; uma filial sem âncora mostra «ESTÁ SEM
  ÂNCORA GPS GRAVADA» e não chama o Nominatim. As mensagens separam sem rede,
  tempo esgotado (6 s), servidor sem resposta e sem resultado. O espelho
  `localDb.unitConfigs.toArray()` devolve lat, lng, raio, tenant e proveniência
  reais. A unidade herdada só é escolhida antes da nuvem quando já tem âncora
  local (se a âncora está só na nuvem, a escolha espera pela resposta).
- **Testes:** `ancorasLocaisAntesDaNuvem.test.ts`,
  `ancoraLatLngEspelho.test.ts` e os novos casos em
  `unitConfiguratorBuscaLocal.test.tsx`.

### Corrigido — a fila de dados envia em lotes

- **O que era:** o envio fazia uma chamada ao Supabase por ativo. 120 ativos
  pendentes davam 120 pedidos `upsert` de uma linha.
- **Agora:** a fila prepara cada registo como antes (filtros, conflito por
  campo, exclusão vence) e envia até 50 registos por chamada (`LOTE_MAX` em
  `syncService.ts`). Um lote com um só item continua a enviar o objeto único.
  Se a nuvem recusar o lote, cada registo do lote volta sozinho, para manter o
  tratamento de erro por registo. Se faltar uma coluna (PGRST204), ela sai de
  todos os payloads do lote e o envio repete.
- **Testes:** `filaEnvioEmLotes.test.ts` (120 pendentes em lotes de 50, 50 e
  20, cada chave uma só vez; lote recusado cai para envio um a um; coluna em
  falta sai do lote).

### Corrigido — a fila de dados envia um ciclo de cada vez

- **O que era:** o loop interno (30 s) e o ciclo de fundo (60 s, o evento
  «online» e o regresso ao primeiro plano) chamavam a fila em separado. Sem
  uma trava comum, os dois liam os mesmos pendentes e enviavam as mesmas
  linhas duas vezes. Na medição da fila offline: 3 ativos, 5 envios.
- **Agora:** uma guarda única em `processDataSyncQueue` (`syncService.ts`). Um
  ciclo completo novo sai sem enviar enquanto outro está em curso (o que está
  em curso leva os mesmos pendentes). Um pedido dirigido a um ativo espera que
  o ciclo em curso acabe e só depois corre. Se o operador toca em «Sincronizar
  Agora» com um ciclo em curso, o app diz «Envio em curso: o envio já está a
  decorrer neste aparelho», em vez de mostrar 0 enviados em silêncio.
- **Testes:** `filaUmCicloDeCadaVez.test.ts` (3 casos) e
  `resultadoEnvioManual.test.ts` (caso do ciclo em curso).

### Corrigido — o envio automático não abre janela de erro

- **O que era:** no login, ao escolher contrato ou filial e no aviso de carga
  nova, o app pedia a nuvem sozinho. Sem rede real (Wi-Fi sem internet, dados
  sem pacote), a falha abria a janela «Nuvem sem resposta» por cima do
  trabalho — a cada passo, e não a cada pedido do operador.
- **Agora:** só um envio pedido pelo operador («Enviar», «Sincronizar», troca
  de base) mostra a janela com o motivo. O envio automático guarda a falha no
  selo e no cartão de pendentes; a base do aparelho continua a servir as telas
  e nada é apagado.
- **Testes:** `syncAutomaticoSemJanela.test.ts` (3 casos).

### Corrigido — ENDEREÇO FÍSICO não fica preso em «Carregando Endereços»

- **O que era:** a lista do ENDEREÇO FÍSICO mostrava o rodinha de carga
  enquanto a flag de importação estivesse ligada — numa base grande isso dura
  minutos, e o operador ficava sem escolher o local. Uma leitura da base local
  que não respondesse (base a abrir, tabela segura por uma importação) também
  deixava o ecrã em carga para sempre, sem aviso e sem saída.
- **Agora:** a lista local aparece mesmo com importação em curso; um selo azul
  avisa que os números podem mudar, mas o toque no local continua a funcionar.
  Toda a leitura dessas telas corre contra um prazo de 20 s
  (`utils/prazoDeLeitura`); sem resposta, o ecrã mostra «Falha ao Ler a Base
  Local» com o motivo e o botão «Tentar novamente». O mesmo prazo protege a
  lista de áreas do inventário, que parte dos ativos já carregados.
- **O que não mudou:** nada disto toca a rede. Offline ou online, a lista vem
  do aparelho; o envio pendente continua na fila até haver ligação.

### Alterado — Consulta, Etiquetas, Dashboard e Mapa usam o mesmo prazo de leitura

- **O que era:** cada tela repetia a sua própria leitura da base local com
  `then/catch/finally`. A Consulta e o Mapa mostravam «Carregando ativos…» até
  a promessa responder; o Painel e as Etiquetas ficavam com uma lista vazia em
  silêncio quando a leitura falhava. Sem resposta da base, o ecrã de Consulta
  e o Mapa ficavam em carga para sempre.
- **Agora:** `hooks/useLeituraLocal` é o ponto único: prazo de 20 s, erro
  legível, botão «Tentar novamente» e a lista anterior não é apagada por uma
  falha (só muda quando muda a filial). A Consulta e o Mapa mostram «Falha ao
  Ler a Base Local»; as Etiquetas mostram o aviso acima da lista; o Painel
  registra o motivo e fica com os ativos da memória.
- **Importação em curso:** nenhuma destas quatro telas esconde a lista por
  causa da flag de importação — leem a base local e continuam a mostrar o que
  está gravado.
- **Testes:** `useLeituraLocal.test.tsx` (4 casos) e
  `mapaLeituraLocalComPrazo.test.tsx` (2 casos).

### Corrigido — modo avião: o app deixa de pedir login sem rede

- **O que era:** ao arrancar sem rede, o app apagava a sessão do aparelho e
  abria o login. O login tentava a nuvem, falhava e voltava ao formulário — o
  ciclo que o vídeo mostra. Ao desligar os dados a meio do trabalho, a falha de
  renovação do token do Supabase também expulsava o operador para o login, onde
  não podia entrar. Um utilizador que entrou pela nuvem não conseguia voltar a
  entrar no aparelho, porque a senha nunca ficava verificável localmente.
- **Agora:** a sessão de qualquer login concluído (nuvem ou credencial local)
  fica guardada no aparelho e sobrevive a fechar e reabrir o app. Sem rede, o
  arranque e os eventos de autenticação mantêm essa sessão em vez de a
  destruir. O login da nuvem grava a senha como verificador PBKDF2 (hash + sal,
  nunca texto), por isso a mesma conta volta a entrar em modo avião.
- **Wi-Fi sem internet:** `navigator.onLine` diz «há interface de rede», não
  «chego ao Supabase». Com Wi-Fi de hotel sem saída o app voltava a expulsar
  para o login. Agora um erro de canal (`Failed to fetch`) ou uma sondagem
  curta sem resposta ao Auth contam como falta de rede: a sessão do aparelho
  fica. Só uma resposta HTTP da nuvem sem token purga a sessão (token
  revogado a sério). O botão «Sair» continua a sair mesmo offline.
- **O que não mudou:** sem rede nada sobe para a nuvem; o envio continua à
  espera de ligação. Sair da conta apaga a cópia guardada, como antes.

### Alterado — tema escuro por tokens, com contraste AA

- **O que era:** o tema escuro reusava as cores fixas da paleta clara nas
  fichas e nos selos: o património e a descrição desapareciam no cartão e os
  fundos `bg-*-50/100/200` ficavam brancos. A tinta sobre o accent era branca
  fixa, por isso o botão sólido perdia contraste.
- **Agora:** o `.theme-dark` define superfícies com profundidade, tinta
  `#F4F8FE` (16:1) e tinta secundária `#B6C4D8` (9,7:1). Os fundos suaves
  `bg-*-50/100` são tokens escuros com matiz, só para as famílias e os tons
  que os componentes usam; o texto dessas famílias sobe para o token
  `--color-tint-*`. Nenhuma regra de componente fixa um hex.
- **Novo token `--color-accent-ink`:** a tinta sobre o accent deixa de ser
  branca fixa e passa a escura no tema escuro. Vale para `.btn-primary` e
  para todos os `bg-accent text-white`.
- **Android/PWA:** o `theme-color` segue o token do tema ativo, e o
  `color-scheme` garante controlos nativos escuros.
- Fichas e listas já usavam os tokens; o cabeçalho da lista e os botões
  sólidos do inventário passaram a `border-border` e `bg-accent`.

### Adicionado — «DE → PARA» no aviso de conflito de localização

- **O que era:** o aviso de duplicado mostrava o local cru
  (`_localMaster || endereco`). Com os dois vazios ficava em branco, e o
  operador não via de onde vinha o ativo nem para onde ia. Na conferência em
  lote, o `DE_PARA` era calculado a partir do ativo **já** alterado: o endereço
  efetivo já era o do inventário e a conta dizia sempre «SEM ALTERAÇÃO» — a
  mudança de endereço não ficava registada.
- **Agora:** o aviso mostra «De / Para (Inventário)» com o local do aparelho e
  o local do inventário aberto, mais o rótulo da auditoria (`rotuloDePara`). O
  local do registo usa `effectiveAssetAddress` e o rótulo partilhado
  `SEM_LOCAL_LABEL`, por isso nunca fica em branco.
- **A gravação passou a olhar para o ativo anterior ao patch**
  (`utils/assetAddress.deParaDaConferencia`): endereço diferente do conferido
  grava «COM ALTERAÇÃO»; um `DE_PARA` já registado fica como está quando o
  endereço não mudou.
- Testes: `src/__tests__/deParaDaConferencia.test.ts`.

### Alterado — o registo do descarte de pendentes lê pela janela do índice

- **O que era:** `auditDiscardedPending` (`syncService`) procurava o aviso
  anterior com `db.audit_logs.filter(...).toArray()`, que abre a `audit_logs`
  inteira — a tabela que cresce com cada ação de campo — em cada ciclo de 60 s
  em que nenhum pendente casa com a sessão.
- **Agora:** a leitura desce pelo índice `updated_at` (já existente desde a v1)
  com a janela de 10 min que a regra já usava, e só depois filtra a ação e o
  registo nas linhas devolvidas.
- **Sem perder linhas antigas:** a linha fora da janela era descartada pelo
  teste de 10 min antes de ser lida para decidir, por isso não bloqueia nem
  antes nem agora. A linha gravada sem `updated_at` não entra no índice, mas o
  teste lia `new Date('0')` (ano 2000) e também a descartava. O aviso continua a
  nascer no máximo uma vez por janela.
- Nenhuma mudança de schema. Testes: `syncPushQueue` (a leitura não chama
  `filter` nem `toArray` da tabela; a linha dentro da janela trava, a de 11 min
  atrás não trava e a sem `updated_at` também não).
### Corrigido — a data do evento é validada antes de entrar na fila

- **O que era:** um evento com carimbo inválido (`updated_at: "nao-e-data"`) era
  aceite no aparelho e gravado como qualquer outro. A recusa só aparecia na
  nuvem (`22007 · invalid input syntax for type timestamp with time zone`), a
  cada ciclo, a gastar tentativa. Ao fim de 5 tentativas o evento ficava de lado
  sem nunca subir: a trilha perdia-o.
- **Agora:** a data do evento é validada em `construirAuditoria` (ponto único de
  escrita). Se o valor não for uma data, o evento fica com a hora local e o
  motivo vai para o log técnico. O evento entra na fila na mesma — nada é
  apagado nem recusado.
- **Defesa na fila:** `mapearLogParaNuvem` valida a data outra vez, para os
  eventos que já estão no aparelho com o carimbo inválido (gravados antes desta
  correção) subirem com data válida em vez de fazerem o lote falhar.
- Testes: `auditoriaNuvem` (carimbo inválido nasce com hora local; carimbo
  válido fica como está; sem carimbo usa agora; evento já gravado com data
  inválida sobe e fica confirmado, sem gastar tentativa).

### Corrigido — o pull já não regrava a pendência que a nuvem aceitou

- **A caixa amarela «N ativos para a Base Oficial» já não volta depois de
  «BASE SINCRIZADA».** O envio marca `_is_synced = 1` no Dexie antes de o estado
  acompanhar. Um pull que corresse nessa janela lia `prev.assets` com
  `_is_synced = 0`, o merge defendia essa pendência e `persistAssetsBatch`
  regravava `_is_synced = 0` por cima da linha aceite — o mesmo lote contava
  outra vez, sem ninguém o tocar.
- **A pendência que o pull confia passou a ser a do disco.** Antes dos merges,
  o pull lê a fila real (`sqliteService.lerChavesPendentes`, `_is_synced = 0`,
  ids e `primarykey`) e só defende as linhas que aí estão
  (`utils/pendenciaDoDisco`). O pull completo e o delta usam a mesma cópia
  (`estadoComPendenciaDoDisco`) e a mesma lista de toques (`idsPendentesNoDisco`).
- **Leitura do disco falhada não apaga trabalho de campo.** Sem as chaves
  (`null`), o merge mantém o comportamento antigo: defende a pendência do estado.
- Testes: `pullPendenciaDoDisco.test.ts` — a linha aceite pelo push continua
  `_is_synced = 1` depois de um pull que a viu a 0 em memória, e a fila do disco
  fica só com os ativos ainda por enviar.

### Corrigido — a fila de fotos e a fila de campanhas param sem sessão da nuvem

- **A foto não se perde sem token.** `photoSyncManager.processPhotoSyncQueue`
  passa a chamar `garantirSessaoNuvemParaEnvio()` depois de ler a fila e antes do
  primeiro upload. Sem sessão o ciclo devolve `{ success: false }` e não toca
  nos itens: `attempts` não sobe e nada é expurgado ao chegar a 3. Antes, três
  ciclos sem token gastavam as tentativas e a foto era removida da fila sem
  nunca ter sido enviada com sessão.
- **A campanha não repete 42501.** `processCampaignSyncQueue` usa o mesmo portão
  antes do primeiro DELETE/UPDATE. O item fica na fila à espera da entrada com
  e-mail e senha; com sessão o envio volta a passar.
- Testes: `filaSemSessao.test.ts` (foto com 2 tentativas não é tentada nem
  expurgada; DELETE de campanha não sai sem sessão e sai com sessão).

### Adicionado — ativo já inventariado no mesmo endereço: perguntar antes de regravar

- Ler (ou tocar) um ativo já conferido **no mesmo endereço do inventário** já
  não mostra só «Já conferido». Abre a janela «Item já Conferido», que diz que
  o item está inventariado naquele endereço e oferece:
  - **Atualizar dados** — grava de novo e sobrescreve a conferência do
    registro (mesmas regras da leitura: BAIXADO permanece, TAG recalculada,
    área carimbada). Fica um log `RECONFERENCIA` na auditoria local.
  - **Ficha do ativo** — abre o ativo completo, para consulta, sem gravar.
  - **Entendido** — fecha sem mexer em nada.
- **Leitura** (`Inventory.tsx`): o ramo de «já conferido» passa a abrir a
  janela quando o endereço do registro é o endereço escolhido. Fora desse
  endereço mantém-se o aviso, porque ali não há o que atualizar sem mexer no
  relatório De/Para.
- **Mesmo endereço sem `_localMaster`** (`Inventory.tsx`): a comparação passa a
  usar também `endereco` quando o registro ainda não tem local auditado.
- Testes: `inventoryScanConfirmation.test.tsx` (pergunta, sobrescreve, abre a
  ficha).

### Adicionado — contador de leituras na linha de diagnóstico do leitor nativo

- Teste de campo precisa de separar «o leitor não leu» de «leu e a confirmação
  não apareceu». A linha de diagnóstico do leitor nativo
  (`#scanner-mlkit-diagnostic`) passa a mostrar o total de eventos
  `barcodesScanned` recebidos e o início do último texto lido.
- **Contador no estado do leitor** (`mlkitScanner.ts`, `NativeScanner.tsx`):
  `MlKitDiagnostic` ganha `leituras` e `ultimoTexto`; a linha é guardada em
  estado React para atualizar a cada evento, mesmo quando a leitura é recusada
  e nada é gravado. O painel e o «Copiar diagnóstico» mostram os mesmos campos.

### Corrigido — leitor nativo ML Kit não mostrava a confirmação da leitura

- Teste de campo (21/12/2026): no leitor nativo a etiqueta era lida mas não
  aparecia confirmação nenhuma — e, depois de «Digitar Código Manualmente», a
  ficha do ativo aparecia sem nada ter sido digitado. A causa: a câmara nativa
  fica por trás da WebView e a app está escondida; a ficha, o lote, o item
  duplicado e a resolução global abriam **por baixo** da câmara. A partir daí
  o guarda de modal descartava as leituras seguintes em silêncio.
- **Leitor nativo pausa com um modal aberto** (`isCoveredByModal` em
  `scannerTypes.ts`, `NativeScanner.tsx`, `Inventory.tsx`): a leitura para, a
  classe `barcode-scanner-active` sai e o modal fica visível; quando o modal
  fecha, a câmara abre outra vez. O leitor web não muda.

### Alterado — leitor nativo ML Kit passa a ser o leitor por omissão no Android

- **Fase 8 da agenda do leitor**: no Android, o leitor nativo ML Kit
  (`NativeScanner.tsx`) abre por omissão. O leitor web (html5-qrcode + ZXing)
  passa a ser o recuo: abre quando o leitor nativo falha (módulo ausente, sem
  permissão ou erro de arranque) e volta a poder ser o leitor principal pelo
  botão do Diagnóstico de Leitura.
- **Marca local com nova regra** (`mlkitScanner.ts`): a marca
  `gbr_scanner_nativo_mlkit` guarda só a recusa (`'0'`). Sem marca, o leitor
  nativo está ligado. O botão «Leitor nativo (ML Kit): LIGADO/DESLIGADO» grava
  a recusa e vale no próximo leitor que abrir. Nada disto toca na rede.
- Na web e no iOS nada muda: continua só o leitor web. Testes:
  `mlkitLeitorNativo.test.tsx`.

### Adicionado — desvio fixo do GPS corrigido no ponto do ativo

- Teste de campo (21/12/2026, modo avião, só satélite, área livre): a app
  declarou ±7 m e o pino ficou 17 m fora. Média baixa o ruído, não um erro de
  sistema. A mediana dos três toques do ecrã do contorno (ponto onde o operador
  está de pé) passa a ser guardada por endereço em `gbr_calibracao_gps_v1`
  (`calibracaoGps.ts`), com validade de duas horas e limite de 50 m.
- **Ponto do ativo** (`gpsUtils.ts`, `App.tsx`): `capturarGpsDoAtivo` recebe a
  calibração do endereço do inventário, soma o desvio ao ponto médio e devolve
  `desvioM`; o histórico do ativo regista «desvio N m corrigido». Sem
  calibração, o ponto continua a ser a leitura crua do sensor. «Sem correção»
  no contorno apaga a calibração do endereço.

### Adicionado — leitura do GPS de satélite puro no APK Android

- Teste de campo (21/12/2026): em modo avião as quatro leituras fecharam a 1,1 m
  de média num lado de 60 m medido à fita; com dados ligados o ponto piora. A
  causa está no fornecedor: o plugin `@capacitor/geolocation` pede a posição ao
  `FusedLocationProvider`, que mistura satélite, Wi-Fi e antena de telemóvel.
- **Ponte nativa** (`android-overlay/MainActivity.java`, `window.GpsSateliteModule`):
  escuta só o `LocationManager.GPS_PROVIDER`, informa precisão, altitude e
  satélites a entrar no fix, e fecha a escuta 60 s depois do último pedido.
- **Porta no JS** (`src/utils/gpsSatelite.ts`): `lerGpsSatelite` recusa leitura
  anterior ao pedido, pede a permissão uma vez e devolve `null` quando não há
  ponte, quando o GPS está desligado ou quando não fecha um ponto fresco.
- **Captura** (`gpsUtils.ts`): `getCurrentLocation` lê o satélite puro primeiro
  e só cai no plugin de sempre quando a ponte não dá ponto. Web, testes e APK
  antigo ficam iguais — sem ponte, a via é a mesma de antes.
- **Corrente do satélite** (`assinarGpsSatelite`): a ponte abre uma vez e é lida
  a cada 500 ms; cada ponto novo chega a todos os assinantes. O **pino ao vivo**
  do contorno e o **rastreio contínuo** do app passam a segui-la quando a ponte
  existe, sem cair no `watchPosition` do plugin que mistura Wi-Fi. Sem ponte, os
  dois ficam exatamente como estavam.
- **Build** (`android-build.yml`): o passo que copia o casco passa a falhar se a
  ponte de satélite ou o `GPS_PROVIDER` não ficarem no `MainActivity`.

### Corrigido — canto do contorno medido com leituras novas e lados guardados

- Teste de campo: a área continuou errada (lados 1,56 / 1,57 / 0,06 / 2,06 m,
  área 1,26 m² numa sala de 160 m²). O erro estava no lugar dos cantos: o canto
  usava o pino ao vivo, que é uma média em movimento e fica metros atrás de
  quem anda até ao canto.
- **Canto medido no sítio** (`cantoMediano`, `LEITURAS_POR_CANTO = 5`):
  «Marcar canto N» recolhe cinco leituras novas com o operador parado no canto
  e fica com a mediana de cada eixo. Uma leitura esquisita não move o canto e o
  canto não herda o atraso da caminhada. O botão mostra «A medir canto N · x de
  5». O canto posto no mapa com o dedo entra logo, sem medição.
- **Poda só com o operador parado** (`operadorEmMovimento`): a leitura só é
  recusada quando a janela mostra o operador parado (índice de reta abaixo de
  0,5 e deslocamento abaixo de 3 m). A andar até ao canto a nuvem recomeça e a
  leitura entra, em vez de ficar recusada e de congelar o pino.
- **Lado abaixo de 1 m não grava** (`ladoCurtoDoContorno`,
  `LADO_MINIMO_DO_CONTORNO_M = 1`): o ecrã mostra o lado curto em metros,
  desativa «Gravar contorno» e pede para desfazer o canto repetido.
- **Medida de cada lado no ecrã**: o rodapé do contorno mostra as paredes
  (`1→2`, `2→3`, `3→4` e `4→1`) com os metros de cada uma (`ladosDoContornoM`,
  `rotuloDoLado`). O lado abaixo de 1 m fica a vermelho, para o operador ver
  logo qual parede repetir.
- **Medição com limite de tempo** (`medirCantoComLimite`,
  `TEMPO_MAXIMO_DA_MEDICAO_DO_CANTO_MS = 12000`): o canto junta no máximo 5
  leituras em 12 s e usa as que tiver; três falhas seguidas do sensor também
  terminam a medição. O botão «Cancelar medição» responde já e não grava
  canto nenhum. Durante a medição o pino ao vivo não lê, para as duas leituras
  não competirem pelo mesmo sinal, e cada leitura recebe o tempo que resta
  como limite de espera. Testes: `contornoDoEndereco.test.ts`,
  `contornoModalRoteiro.test.tsx`.
- **Pino volta a ler logo**: ao terminar ou ao cancelar a medição o pino ao vivo
  lê no momento (`acordar`), sem esperar o ciclo de 1,2 s. Se a leitura da
  medição ainda estiver em curso, o pino espera que ela acabe: nunca há duas
  leituras ao mesmo tempo.
- **Desvio do GPS é o passo 1 do contorno**: com o terreno a errar 11–23 m,
  nenhum canto caía na parede e o operador arrastava os quatro à mão. Um
  contorno novo abre agora no passo 1: pede três toques no ponto onde o
  operador está de pé, usa a mediana e aplica esse desvio aos quatro cantos
  (`aplicarDesvio`, `cantoMediano`, `lerPinoDoSensor`). O botão do canto fica
  bloqueado até o passo 1 fechar, «Saltar esta correção» segue só com o GPS e
  «Recomeçar» volta ao passo 1 quando não há correção.

### Corrigido — pino ao vivo do contorno: pulsação e desvio fixo do GPS

- Teste de campo: com o operador parado, o pino pulsava a cada 1,2 s e ficou
  entre 15 e 18 m da posição real, com a app a declarar ±7 m. Duas causas: a
  janela da média misturava leituras de nuvens diferentes e a média prometia
  precisão melhor do que o sensor declarou.
- **Poda da janela**: `leituraDentroDaNuvem` recusa a leitura que fica a mais
  de 10 m ou a mais de 2× o erro declarado do ponto médio. Três leituras
  seguidas fora da nuvem trocam a nuvem, para um primeiro fix de rede/Wi-Fi
  não prender o pino. O número mostrado tem como piso a melhor precisão
  declarada na janela (`precisaoDaJanela`).
- **Correção do desvio**: o botão «Corrigir desvio do GPS» pede um toque no
  mapa no ponto onde o operador está de pé; `desvioAteReferencia` mede a
  diferença, `aplicarDesvio` corrige as leituras do sensor e o canto é gravado
  com `desvioM`. «Sem correção» volta à leitura crua. Em campo o desvio variou
  9–39 m no mesmo ponto, por isso a correção pede 3 toques e usa a mediana
  (`desvioMediano`), com aviso de desvio provisório a meio. Um toque de referência
  com desvio acima de 50 m é recusado com aviso e pede outro toque
  (`desvioDeReferenciaAceitavel`): é dedo a escorregar, não um ponto de pé.
  Testes:
  `gpsCore.test.ts`, `contornoDoEndereco.test.ts`,
  `contornoModalRoteiro.test.tsx`.

### Adicionado — rota de retorno pelos pontos fracos

- A secção **Pontos fracos** do mapa de calor mostra agora a **rota de
  retorno**: os pontos ficam agrupados por endereço e ordenados por
  proximidade a partir do centro do mapa (endereço mais próximo primeiro e,
  dentro de cada endereço, o ponto mais perto do anterior). Cada paragem leva
  o número da ordem e a distância da paragem anterior.
- Cada ponto tem o botão **Revisitar**: marca o ativo para nova leitura. A
  marca fica guardada no aparelho (`gbr_revisitar_pontos_v1`) e sobrevive ao
  fecho do mapa; quando o ativo recebe leitura boa sai da rota.
- Cálculo puro e marcas em `utils/rotaDeRetorno.ts`
  (`construirRotaDeRetorno`, `alternarMarcaDeRevisita`,
  `lerMarcasDeRevisita`, `gravarMarcasDeRevisita`). Testes:
  `rotaRetornoPontosFracos.test.tsx`.

### Alterado — porta única do GPS e um só rastreio contínuo

- `Inventory`, `AssetDetail`, `GPSComplianceGuard` e `WorkContextSelector` já não
  chamam `navigator.geolocation` diretamente. O endereço automático usa
  `getCurrentLocation(true)`; a guarda e o contrato assinam o rastreio por
  `subscribeGpsLocation`.
- O app passa a ter **um só `watchPosition`** em `utils/gpsUtils.ts`, partilhado
  pelo rastreio do App (ecrãs de conferência) e pelos assinantes. A escuta para
  quando não há pedido do App nem assinantes.
- A geocerca do contrato pede leitura fresca sem memória; sem GPS mostra
  «SEM SINAL GPS». Testes: `portaUnicaGps.test.ts`.

### Adicionado — lista de «pontos fracos» no mapa de calor

- O painel de informações do mapa de calor mostra uma secção **Pontos fracos**
  com os ativos que precisam de nova medição: GPS com precisão acima de 25 m
  (fraca ou pior) e pino manual. Usa a mesma população e os mesmos filtros do
  mapa (origem e localidade); sintético e ruído acima de 150 m ficam de fora,
  salvo endereço com contorno marcado à mão.
- Cada item mostra etiqueta, endereço, descrição e motivo (`GPS ±N m` ou
  `Pino manual`). O toque centra o mapa no ponto (zoom 18) e abre espaço para
  o auditor voltar a medir. A lista mostra até 8 itens e conta os restantes.
- Cálculo puro em `utils/pontosFracos.ts` (`motivoDoPontoFraco`,
  `listarPontosFracos`). Testes: `pontosFracosMapa.test.tsx`.

### Adicionado — contorno do endereço: botão «Marcar canto N» e aviso de precisão

- O cartão do roteiro no ecrã de mapear contorno ganha um botão grande
  **Marcar canto N**: fica no topo, aponta o próximo canto e usa a mesma
  leitura de GPS (média de 3 leituras frescas, até 25 m).
- O ecrã avisa quando a precisão de um canto lido com GPS passa de metade do
  menor lado do contorno (ex.: canto com ±8 m num lado de 11 m). O aviso não
  bloqueia a gravação: pede para repetir a leitura ou tocar no canto sobre o
  satélite. Cálculo em `menorLadoDoContornoM` e
  `cantosComPrecisaoAcimaDeMetadeDoMenorLado` (`utils/contornoDoEndereco.ts`).
- Testes: `contornoDoEndereco.test.ts` e `contornoModalRoteiro.test.tsx`.

### Alterado — andar sem altitude GPS e qualidade do ponto na nuvem

- A captura de GPS do ativo deixa de derivar `_id_andar` da altitude
  (`convertAltitudeToFloor` foi removida). O andar fica o do cadastro do ativo
  ou a escolha do auditor, e o histórico/log do GPS já não escreve «Andar».
- A nuvem `assets` recebe `gps_accuracy`, `gps_source` e `gps_at` (migração em
  `scripts/assets-gps-qualidade.sql`). O envio leva o trio junto do ponto;
  um ponto manual envia `gps_accuracy = null` e `gps_source = 'manual'`. O pull,
  o tempo real e o conflito de subida traduzem o trio para
  `_gps_accuracy`/`_gps_source`/`_gps_at`, para o ponto fraco de outro aparelho
  não parecer ponto bom.
- Testes: `gpsQualidadeNaNuvem.test.ts`.

### Adicionado — pino manual do ativo no satélite e captura de GPS mais longa

- A ficha do ativo ganha «Ajustar no mapa de satélite»: um mapa Esri com pino
  arrastável (ou toque no lugar certo) para o auditor corrigir a posição física
  do ativo dentro de galpões e salas cobertas. O ponto grava origem `manual`,
  sem precisão de sensor, mantém o ponto anterior no histórico e entra no mapa
  de calor; a lista mostra «Pino manual». Enquanto o ponto for manual, editar a
  ficha não volta a pedir GPS ao sensor.
- A captura de GPS do ativo pede 5 leituras frescas com 700 ms de pausa, exige
  3 boas e recusa o conjunto com dispersão acima de 8 m; com sinal fraco cai
  na contingência curta (3 leituras, mínimo 2). A precisão ganha classe
  (`classificarQualidadeGps`): boa até 10 m, média até 25 m, fraca até 50 m.
- Testes: `assetDetailPinoManual.test.tsx`, `gpsCapturaDoAtivo.test.ts`,
  `gpsCore.test.ts` e `assetGps.test.ts`.

### Corrigido — leitura contínua: menos pausas, sem cooldown silencioso e zoom 1.0x nas barras

- O leitor deixou de pausar sozinho aos 30 s de inatividade; só o bloqueio
  térmico (48 °C, liberta a 45 °C) pára a câmara. Janelas abertas bloqueiam a
  gravação pelo `isModalOpenRef` (inclui resolução global, ficha de leitura,
  lote e ajustes) sem desligar e religar o sensor a cada modal.
- O cooldown de 500 ms entre leituras saiu. Se uma leitura chegar durante uma
  gravação em curso, o operador vê «Leitura recebida — aguarde» e nada é
  gravado em paralelo. A guarda de 2 s para a mesma etiqueta continua.
- Um ativo já conferido mostra «Já conferido» e devolve `false`, sem gravar de
  novo nem criar outro log de conferência.
- O zoom digital do modo barras abre a 1.0x quando não há preferência guardada;
  1.5x fica como escolha manual persistida.
- O rearme A9b passa a esperar 3 s de câmara viva sem recorte (era 3 quadros),
  para não reiniciar a câmara nos primeiros quadros do arranque. Painel e
  export mostram «limiar 3 s».
- Testes: `inventoryScanConfirmation.test.tsx`, `scannerZoomPersistente.test.tsx`,
  `scannerRearmeSemRecorte.test.tsx`, `scannerFeedbackFalha.test.tsx`,
  `scanDiagnosticsRearme.test.ts`, `scanDiagnosticsPainel.test.tsx`,
  `scanDiagnosticsExport.test.ts`, `scanDiagnosticsPainelExport.test.tsx`,
  `gestorPainelDiagnostico.test.ts` e `inventarioOrcamentoTermicoFonte.test.ts`.

### Corrigido — testes lentos deixam de falhar por tempo em paralelo

- Com muitos workers, o jsdom e o fake-indexeddb ficam lentos e três testes
  estouravam o tempo limite mesmo a passar isolados.
- O Vitest passa a usar 30 s por omissão (teste e hook). Os dois testes de
  lotes de `auditoriaNuvem.test.ts` e os de `marcacaoEmLotes.test.ts` pedem
  120 s; `bootLogin.test.tsx` pede 90 s no teste e 20 s em cada espera.
- Nenhuma asserção mudou.

### Corrigido — edições locais nascem pendentes de nuvem

- O `localDbService.assets.update` passa a marcar a edição como pendente de
  nuvem (`_is_synced: 0` com `_lastUpdated`), tal como o `put` do buffer já
  fazia; mantém a data que o chamador trouxe em `_lastUpdated` e, sem data, usa
  agora.
- O `put` do buffer deixa de trocar uma data `_lastUpdated` dada pelo chamador:
  quando ela existe, fica.
- Testes: `localDbPendencia.test.ts` e `valorAquisicaoOutrasVias.test.ts`.

### Corrigido — valor de aquisição preservado na importação, no tempo real e nas edições locais

- A carga da planilha (`DatabaseLoaderService`, três vias) passa a gravar com
  `preservarValorDeAquisicaoLocal` e a ler o valor pela regra única
  (`parseValorAquisicao`), sem cópia local do parser: qualquer texto numérico
  da planilha (`1.234,56`, `R$ 1.234,56`, `1.234`, `1,234.56`, `1 234,56` ou
  número dentro de texto) vira o número. Uma linha com a coluna `vlraquisic`
  vazia ou a zero não apaga o valor que o aparelho já tem no mesmo ativo; uma
  coluna em texto numérico fica fechada como número.
- O evento em tempo real passa pela mesma regra também no INSERT de um ativo
  que o estado ainda não tem. O registo local é procurado pelo `id` e, quando
  não bate, pelo par contrato + `primarykey`; o valor e a prova literal da
  planilha ficam.
- As edições locais (`App.tsx`, na edição e no lote, e o buffer de escrita do
  `localDbService`) aplicam a mesma regra: editar um ativo sem valor não o põe
  a zero. O `put` no buffer já marca a pendência de nuvem
  (`marcarAlteracaoLocal`) antes do `flush`.
- Testes: `valorAquisicaoOutrasVias.test.ts` e `valorAquisicao.test.ts`.

### Corrigido — «Ver ativos que ficam de fora» abre numa área visível

- O botão «Ver ativos que ficam de fora», no Gestor de Sincronização, abria o
  painel numa zona cortada por `overflow-hidden`: o conteúdo já ocupava o ecrã
  todo e a lista ficava abaixo do que se via.
- As ações e a fila passam a rolar dentro da área principal; ao abrir, o painel
  é levado à vista e o botão muda para «Ocultar ativos que ficam de fora».
- Teste: `ativosForaDoReenvio.test.ts`.

### Corrigido — o diagnóstico de acesso só chama «repetido» à mesma primarykey

- O «Ativos repetidos» passa a contar apenas os grupos com a mesma `primarykey`
  (cópia por contrato). Um grupo com a mesma etiqueta e `primarykey` diferente
  são bens distintos: aparece na linha «Etiquetas partilhadas por bens
  distintos», com os respetivos exemplos.
- `summarizeDuplicateAssetKeys` separa os exemplos em `exemplosMesmaChave` e
  `exemplosChavesDiferentes`; o diagnóstico usa cada lista na sua linha.
- Testes: `accessDiagnostics.test.ts` e `dedupAssets.test.ts`.

### Corrigido — o valor de aquisição não volta a zero no envio nem no pull

- A fila de envio (`syncService`), o envio em massa (`supabaseService`) e a
  reconciliação automática (`ativoJaNaNuvem`) leem o valor pela regra única
  (`valorDeAquisicao`): quando a coluna numérica está a zero, sobe o texto
  literal da planilha (`_sourceRow.vlraquisic`).
- O pull deixa de apagar a prova literal da planilha e o valor que só o
  aparelho tem: o merge (`mergeDeltaPull` e pull completo) e a gravação nos
  espelhos (`sqliteService`) preservam `_sourceRow` e repõem `vlraquisic`,
  mantendo o registo pendente para o valor subir.
- O evento em tempo real (`mesclarEventoDeAtivo`) usa a mesma regra
  (`preservarValorDeAquisicaoLocal`): a linha da nuvem a zero não apaga
  `_sourceRow` nem o valor.
- Testes: `valorAquisicaoNaNuvem.test.ts` e o caso do envio em
  `syncPushQueue.test.ts`.

### Alterado — recibo lê a nuvem e o motivo de rejeição por ativo (F2)

- **O que era:** no ciclo automático o recibo marcava sempre «nuvem lida: não
  correu neste ciclo», com zero recebidos, e a rejeição era uma mensagem única
  do envio (um motivo por volta), não um motivo por ativo. A porta do contrato
  (`PortaDeSync`) só existia nos testes.
- **Agora:** `comReciboDeSync` usa a porta real do contrato
  (`src/services/syncSessionPort.ts`). O envio existente continua igual: é
  chamado uma vez e o resultado é o mesmo. A porta lê os carimbos que o próprio
  envio deixou nos ativos (`_syncFailAt`/`_syncFailReason`) e monta uma
  rejeição por ativo, com o motivo. Para os recebidos, lê da nuvem só por
  contagem (`countCloudAssetsSince`, `head: true`): linhas do contrato com
  `updated_at` posterior ao checkpoint do último pull, ou o total do contrato
  quando não há checkpoint. Em BASE LOCAL, sem rede, sem sessão da nuvem ou com
  blindagem não lê: mantém «nuvem lida: não correu neste ciclo» e zero
  recebidos. O passo «aplicar» da porta não altera o estado local.
- Testes: `src/__tests__/syncSessionPort.test.ts` e
  `src/__tests__/reciboNuvemContagem.test.ts`.

### Adicionado — recibo da sessão de sincronização (F2, schema v19)

- **O que era:** a F2 estava descrita na visão (`docs/VISAO_MALHA_AUDITORIA_CAMPO.md`)
  como «em implementação», mas `src/services/syncSessionService.ts` não existia.
  O envio não deixava prova do que subiu: só o selo «N por enviar».
- **Agora:** tabela `sync_sessions` no **schema v19**. O serviço cumpre o
  contrato de seis passos — abrir → enviar → confirmar → puxar → aplicar →
  recibo. O estado local dos ativos só muda no passo 5, depois da confirmação.
  Cada lote leva uma chave estável e um lote já enviado não volta à nuvem. Se a
  rede cair, a sessão fica aberta e a chamada seguinte retoma do lote que
  faltou. O recibo fecha com `enviados = aceitos + rejeitados`, `faltantes = 0`
  e um hash; cada rejeição leva motivo. Retenção de 90 dias
  (`SYNC_SESSION_RETENTION_MS`).
- **O envio não mudou:** `comReciboDeSync` chama `processDataSyncQueue` uma vez
  e grava o recibo do que ela devolveu. O ciclo automático, o botão do Gestor
  e o selo usam-no sem alterar o envio.
- **Visível:** cartão «Recibo da Sincronização» no Gestor de Base, com as
  contagens, o hash, as rejeições com motivo e as sessões anteriores.
- **Limite:** no ciclo automático o motivo da rejeição é a mensagem do envio
  (um por volta); a lista por ativo vem pelo port do contrato.
- Testes: `src/__tests__/syncSessionService.test.ts` (seis passos, idempotência,
  corte no lote 3 de 10, recibo, rejeição, retenção e migração v19).

### Alterado — a lista da unidade lê um índice, com a regra canónica (schema v18)

- **O que era:** o `App` lia as linhas do contrato (ou a tabela inteira) e
  decidia a unidade em memória com `includes` nos dois sentidos e o `_unitid`.
  Em 50 000 linhas, ler as linhas do contrato custava ~320 ms e o filtro vinha
  depois; o ganho medido era 1,26x.
- **Agora:** as duas tabelas de ativos guardam dois campos derivados — `_pUnid`
  (a chave canónica da unidade, a mesma de `pertenceAUnidade`) e `_pCod` (os
  dígitos iniciais dessa chave) — com um índice em cada. A leitura é UMA
  consulta de igualdade pelo código (ou pela chave, quando não há código):
  descem só as linhas da unidade. Fonte: `src/services/indiceDaUnidade.ts`.
- **A regra é exata:** filial exata (maiúsculas, sem acentos, `_`/`-` como
  espaço, espaços colapsados) ou o mesmo código de unidade. O `includes` e o
  `_unitid` saem: não são a regra canónica e não cabem num índice.
- **Medido no browser** (IndexedDB real, 50 000 linhas, mediana de 3):
  `linhas da unidade 100000` 420,3 → 64,6 ms (**6,51x mais rápido**); segunda
  execução 461,5 → 64,7 ms (7,14x). Os números das duas leituras foram iguais
  nas seis linhas do benchmark.
- **Sem perder linhas antigas:** a etapa de dados da v18 carimba as linhas que
  já existiam nas duas tabelas, e os hooks `creating`/`updating` derivam os
  campos em cada escrita (`add`, `put`, `bulkPut`, `update`, `modify`) —
  inclusive num `put` que traga a linha SEM os derivados.
- **O que NÃO mudou:** `getOperationalUnitsWithStats` e `getOperationalUnits`
  ficam como estão. Perfilado no browser, a via por índice para as unidades
  custa ~290–320 ms só para descobrir as chaves distintas, mais ~420 ms a
  contar total/conferidos por unidade — mais do que os ~340–400 ms da leitura
  atual. Não se envia uma regressão.
- Testes: `indiceDaUnidade` (índice sem `toArray`, grafias canónicas, código,
  hooks, migração idempotente) e a linha do benchmark com paridade de números.

### Adicionado — benchmark de leitura no browser, com IndexedDB real

- **O que era:** a medição das leituras baratas corria só em `fake-indexeddb`
  dentro do Node. Faltava saber se o ganho vinha do motor falso.
- **Agora:** `bench/leituraBarataComum.ts` guarda os dados, as leituras antigas e
  a comparação; `bench/leituraBarata.bench.ts` (Node) e `bench/browser/`
  (Chromium com IndexedDB real, aberto com `npm run dev`) correm o mesmo banco de
  dados. Instruções e números em `docs/BENCH_LEITURA_BROWSER.md`.
- **Medido no browser** (50 000 linhas, 30 000 eventos, mediana de 3):
  `getOperationalStats()` 541,8 → 368,5 ms (**1,47x**);
  `getOperationalStats('100000 CICOPAL GO')` 558,1 → 105,9 ms (**5,27x**).
  Os números das duas leituras foram iguais nas seis linhas.

### Alterado — a contagem do painel lê índices, não a tabela (schema v17)

- **O que era:** `getOperationalStats` lia `db.ativos.toArray()` — a tabela
  inteira, com todos os campos — e contava total, conferidos, pendentes e
  divergentes em memória. Em 50 000 linhas: 523,9 ms.
- **Agora:** a tabela `ativos` guarda quatro campos derivados (`_pVivo`,
  `_pConf`, `_pDiv`, `_pFilial`) e dois índices compostos
  (`[_pVivo+_pConf+_pDiv]` e `[_pFilial+_pVivo+_pConf+_pDiv]`). A contagem é
  `count()` de intervalos de índice: nenhum registo é deserializado, por isso o
  custo deixa de depender do tamanho da linha (foto, histórico, `_sourceRow`).
  Fonte: `src/services/painelAtivosPorIndice.ts`.
- **Medido** (`bench/leituraBarata.bench.ts`, 50 000 linhas, 30 000 eventos,
  mediana de 3):
  - `getOperationalStats()` 523,9 → 413,0 ms (**1,27x mais rápido**);
  - `getOperationalStats('100000 CICOPAL GO')` 518,5 → 92,9 ms
    (**5,58x mais rápido**).
- **Sem perder linhas antigas:** uma linha fora do índice não é contada. A etapa
  de dados da v17 carimba os derivados em todas as linhas antes da primeira
  contagem, e os hooks `creating`/`updating` de `ativos` derivam em cada escrita
  (`add`, `put`, `bulkPut`, `update`, `modify`) — inclusive num `put` que traga a
  linha SEM os derivados. Os números são os de antes: `_is_deleted === 0`,
  `isConferido`, `_is_divergent_baixa === 1` e a filial em UPPER, com as mesmas
  grafias antigas (`1`, `true`, `'1'`, em falta, `AUDITOR_STATUS_CONFERENCIA`).
- **A ordem dos 5 eventos não muda:** continuam a sair da trilha pelo índice
  `id`, com o mesmo `localeCompare` descendente e `bulkGet` dos 5 ids.
- Testes: `contagemPainelPorIndice` (17 linhas de todas as grafias, total e por
  filial iguais ao laço anterior, migração idempotente, hooks em cada escrita) e
  `leiturasPorUnidade` (a contagem deixa de chamar `toArray`).

### Alterado — as pantalhas por unidade leem o contrato pelo índice

- **O que era:** o `App` lia `db.ativos.toArray()` (contagem da unidade) e
  `db.local_assets.toArray()` (lista da unidade) e filtrava o contrato em
  memória; o painel master (`getMasterDashboardStats`) fazia o mesmo com
  `db.ativos.toArray()`.
- **Agora:** `linhasDoContrato` (`src/services/leituraDoContrato.ts`) desce pela
  chave primária `[tenantid+primarykey]` em duas faixas — o contrato e as linhas
  SEM contrato (`tenantid` vazio) — e devolve as linhas sem repetir a chave
  `[tenantid+primarykey]`. Os predicados de unidade, campanha e endereço ficam
  iguais.
- **Corrigido antes do merge:** a primeira versão lia por `[tenantid+filial]` e
  perdia a linha do contrato gravada **sem `filial`** — a Dexie não indexa uma
  linha com a chave do índice incompleta, e o `toArray()` anterior mostrava-a.
  A leitura passa a usar a chave primária, onde o contrato e a chave são os dois
  lados da PK e nenhuma linha fica de fora. A faixa usa
  `Dexie.minKey`/`Dexie.maxKey`, por isso a `primarykey` numérica também entra.
  O custo é o mesmo: a faixa lê só as linhas do contrato.
- **Sem perder linhas antigas:** a carga antiga gravada sem contrato continua a
  entrar (`tenantid = ''`), tal como o filtro anterior a mostrava. O super admin
  do painel continua a ler a tabela toda, porque a visão dele é de todos os
  contratos. Nenhuma chave muda e nenhum dado é reescrito.
- Testes: `leituraDoContrato` (contrato + carga antiga, outro contrato fora, sem
  `toArray`, sem linhas repetidas) e `conferidoSitios` (o painel master mantém a
  contagem).

### Alterado — o contador de pendentes do envio também não traz as linhas

- **O que era:** `getUnsyncedAssetsCount` lia
  `db.local_assets.where('_is_synced').equals(0).toArray()` e filtrava em
  memória. Corre a cada 15 s e no fim de cada ciclo de sincronização, e cada
  leitura trazia os pendentes inteiros (com fotos).
- **Agora:** percorre o índice `_is_synced` uma vez e só soma. A comparação de
  contrato e filial é a mesma (`filialMatchesSession`), e sem sessão conta o
  aparelho todo, como antes.
- **Sem perder linhas antigas:** o índice é o mesmo de antes; nenhuma linha que
  o contador já via deixa de ser contada. Nenhuma mudança de schema.
- Testes: `contadorPendentesFilial` (a contagem não chama `toArray`; os casos de
  grafia da filial continuam iguais).

### Alterado — o selo de pendentes conta pelo índice, sem trazer as linhas

- **O que era:** o `SyncBadge` lia `db.local_assets.where('_is_synced').equals(0)
  .filter(...).toArray()` a cada 5 s, o que trazia os registos pendentes
  inteiros (com fotos) para a memória.
- **Agora:** `contarPendentesDoAparelho` (`sqliteService`) percorre o índice
  `_is_synced` uma vez e só soma — pendentes vivos e pendentes com falha de
  envio. Não guarda nenhuma linha.
- **Sem perder linhas antigas:** o filtro é o mesmo de antes. `_is_deleted`
  ausente conta como ativo vivo; só o valor `1` apaga. O índice `_is_synced` já
  existia desde a v1 e é o mesmo que a fila usa.
- Testes: `syncBadgeCounter` (a contagem não chama `toArray` e a linha sem
  `_is_deleted` conta).

### Alterado — a escolha do lote e o motivo da fila da trilha leem pelo índice

- **O que era:** `enviarFilaAuditoria` escolhia o lote com
  `orderBy('updated_at').filter(...)`, que lia a `audit_logs` inteira a cada
  ciclo, e `motivoDoBloqueioDaFila` tinha um segundo `filter(...)` sobre a mesma
  tabela.
- **Agora:** o schema local passa a v16 com o índice composto
  `[_synced+updated_at]` em `audit_logs`. A escolha do lote lê os pendentes já
  por idade (os mais antigos primeiro, como antes) e o motivo só abre a fila
  activa.
- **Sem perder linhas antigas:** a v16 só acrescenta um índice. A etapa de dados
  da v15 já carimbou `_synced = 0` nos eventos antigos sem o campo, por isso o
  índice composto vê-os.
- **Limite conhecido:** um evento sem `updated_at` (chave inválida) não entra no
  índice composto e nunca entra no lote. Não é novo: o `orderBy('updated_at')`
  anterior também o deixava de fora. Os escritores da trilha sempre gravam
  `updated_at`.
- `docs/SCHEMA_BASELINE.md` e `src/__tests__/schemaBaseline.test.ts`
  atualizados para a v16.
- Testes: `auditoriaNuvem` (o lote sai por idade e não chama `filter` nem
  `toCollection`; o motivo acha o erro do evento pendente, não o do confirmado)
  e `migracaoTrilhaSync` (base v15 → v16, nenhuma linha perdida, fila por idade).

### Alterado — a contagem da fila da trilha lê pelo índice, não pela tabela toda

- **O que era:** `contarAuditoriaPendente` usava `filter(...)` e por isso abria a
  `audit_logs` inteira em cada chamada. O cartão global de pendentes e o Gestor
  de Base repetem essa contagem sobre uma tabela que cresce com cada ação de
  campo.
- **Agora:** o schema local passa a v15 com o índice `_synced` em `audit_logs`.
  A contagem da fila activa lê só os eventos por subir; o evento de lado e o já
  confirmado ficam fora, como antes.
- **Sem subcontagem:** um evento antigo pode não ter `_synced`. A etapa de dados
  da v15 carimba `_synced = 0` nessas linhas — é o estado que a fila já lhes dava
  (`_synced !== 1`). O restauro de um pacote antigo faz o mesmo carimbo, para o
  índice não perder o evento. Nenhuma chave muda e nenhum outro campo é
  reescrito.
- `docs/SCHEMA_BASELINE.md` e `src/__tests__/schemaBaseline.test.ts`
  atualizados para a v15.
- Testes: `auditoriaNuvem` (a contagem não chama `filter` nem `toCollection`),
  `migracaoTrilhaSync` (evento sem `_synced` entra na fila; migração idempotente)
  e `restaurosVaziosPreservamBase` (pacote antigo restaurado com carimbo).

### Alterado — a contagem dos eventos de lado lê pelo índice, não pela tabela toda

- **O que era:** `contarAuditoriaDeLado` usava `filter(...)` e por isso abria a
  `audit_logs` inteira a cada chamada. O cartão global de pendentes repete essa
  contagem a cada 5 s, em todos os ecrãs, sobre uma tabela que cresce com cada
  ação de campo.
- **Agora:** o schema local passa a v14 com o índice `_syncPaused` em
  `audit_logs`. A contagem, a devolução e a leitura do motivo leem só os eventos
  postos de lado. Nenhuma chave muda e nenhum dado é reescrito (só um índice
  novo, reconstruído pelo Dexie ao abrir).
- `docs/SCHEMA_BASELINE.md` e `src/__tests__/schemaBaseline.test.ts`
  atualizados para a v14.
- Testes: `auditoriaNuvem` (a contagem não chama `filter` nem `toCollection` e
  ignora o evento de lado que já subiu; a devolução também usa o índice).

### Adicionado — eventos da trilha postos de lado à vista do operador, com devolução

- **O que era:** um evento da trilha recusado 5 vezes (`_syncPaused = 1`) saía da
  fila activa e só aparecia no Gestor de Base. No campo, o operador não sabia
  que havia eventos de lado — e a devolução à fila era um botão que só existia
  lá dentro.
- **Agora:** o cartão global de pendentes (`NuvemPendentesCard`, presente em
  todos os ecrãs depois do login) conta também os eventos de lado e mostra
  «Devolver à fila», com o número à vista. Um evento só de lado faz o cartão
  aparecer, com o motivo em texto curto.
- A devolução é local: limpa o carimbo no aparelho, por isso funciona sem rede e
  em Base Local. Com Base Oficial, sessão e rede, o envio arranca logo em vez de
  esperar o ciclo de 60 s.
- Nada é apagado: o evento continua no aparelho até a nuvem o aceitar.
- Testes: `nuvemPendentesCard` (mostra e devolve; avisa junto aos pendentes
  normais; devolve em Base Local sem chamar a nuvem; sem eventos de lado o bloco
  não aparece).

### Corrigido — sem o índice único, o evento que já estava na nuvem ficava por confirmar

- **O que era:** sem o índice único de `client_event_id`, a fila segue por
  `insert` e, para não duplicar, lê os ids que o contrato já tem. Quando o lote
  inteiro já estava na nuvem, nada era inserido e **nada era confirmado**: as
  linhas ficavam `_synced = 0` em todos os ciclos seguintes, a subir de novo à
  leitura da nuvem sem nunca saírem da fila.
- **Agora:** a leitura dos ids é a prova de presença. O evento que o contrato já
  tem fica confirmado (`_synced = 1`, sem erro e sem gastar tentativa). Num lote
  misto, os que já lá estão ficam confirmados e só os que faltam vão no
  `insert`.
- Nada é reescrito na nuvem: a confirmação é local e a leitura é só `select` do
  contrato (mesma função `buscarClientEventIdsJaNaNuvem`, sem `service_role`).
- Testes: `auditoriaNuvem` (lote todo já na nuvem fica confirmado; lote misto
  confirma os dois lados).

### Alterado — a fila da trilha esvazia em vários lotes por ciclo

- **O que era:** `enviarFilaAuditoria` subia no máximo `LOTE_AUDITORIA` (200)
  eventos por ciclo de 60 s. Um aparelho que ficava um dia offline chegava a
  milhares de pendentes e a fila levava horas a esvaziar, mesmo com o envio de
  200 a demorar ~2 s na rede boa.
- **Agora:** a mesma passagem repete lotes enquanto houver pendentes e o prazo
  do ciclo chegar. A passagem acaba quando a fila fica vazia, quando um lote não
  confirma nada (os eventos ficam com `_syncNextAt`), quando não cabe mais um
  envio completo no prazo ou ao chegar a `MAXIMO_LOTES_POR_CICLO` (25 lotes =
  5000 eventos).
- **Prazo do ciclo:** `TEMPO_LIMITE_CICLO_AUDITORIA_MS` (40 s) limita a
  passagem inteira. O ciclo de fundo tem 60 s e ainda envia ativos, fotos e faz
  a reconciliação; a trava de 2 min do ciclo continua longe.
- **Sem penalizar quem não foi tentado:** um lote que não chega a começar não
  gasta tentativa nem recebe espera. O ciclo seguinte pega nele logo no arranque.
- **Sem repetir o mesmo evento:** os eventos já tentados na passagem não voltam
  a entrar num lote seguinte do mesmo ciclo.
- O resultado passa a trazer `lotes` (quantos lotes subiram) e o total de
  `enviados` do ciclo.
- Testes: `auditoriaNuvem` (esvazia vários lotes num ciclo; para no prazo e
  deixa o lote que não começou intacto).

### Corrigido — uma falha do lote carimbava tentativa em todos os eventos da trilha

- **O que era:** quando o lote era recusado, `enviarFilaAuditoria` carimbava
  tentativa em todos os 200 eventos. Um evento mau levava os bons ao tecto de 5
  tentativas e punha-os de lado ao mesmo tempo — os eventos bons saíam da fila
  sem terem culpa.
- **Agora:** a falha do lote não é falha de todos. O lote é dividido ao meio: o
  lado que a nuvem aceita fica confirmado e o outro é dividido de novo, até
  sobrar o evento que bloqueia. Só esse evento gasta tentativa e só ele chega ao
  tecto de 5.
- **Falha que atinge o lote inteiro** (rede em baixo, sessão expirada, coluna em
  falta): os dois lados falham e todos os eventos ficam com `_syncNextAt`, sem
  gastar tentativa. Nenhum evento bom fica de lado.
- **Tecto de chamadas:** a procura do evento mau gasta no máximo
  `MAXIMO_PEDIDOS_ISOLAMENTO` (30) chamadas por ciclo. O que não for provado
  fica à espera, sem gastar tentativa.
- **Tecto de tempo:** a procura também fecha por tempo
  (`TEMPO_LIMITE_ISOLAMENTO_MS`, 40 s). Antes, 30 chamadas de 20 s podiam prender
  o ciclo de sincronização durante 10 minutos com 200 pendentes.
- **Metades em paralelo:** as duas metades do lote seguem juntas. Em série, duas
  chamadas de 20 s davam 60 s de pior caso; agora o pior caso é 40 s, o próprio
  prazo.
- **Corte por tempo que resta:** cada pedido é cortado pelo tempo que falta até
  ao prazo, e nenhum envio começa se não couber nele. O que falta espera com
  `_syncNextAt`, sem gastar tentativa, e o carimbo guarda o erro real da nuvem
  seguido do motivo do fecho.
- Testes: `auditoriaNuvem` (falha repetida de um evento não põe os bons de
  lado; falha de rede faz esperar sem gastar tentativa; procura fecha por tempo,
  corre as metades em paralelo e guarda o erro real).

### Corrigido — um lote de 200 eventos maus bloqueava toda a fila da trilha

- **O que era:** `enviarFilaAuditoria` lia 200 pendentes sem ordenação e sem
  desvio. Um bloco de eventos que a nuvem recusa sempre (por exemplo, um
  `tenantid` inválido) ocupava o lote em todos os ciclos: os eventos seguintes
  nunca chegavam a ser tentados, e `_syncAttempts` era incrementado mas nunca
  lido.
- **Agora:** o lote é ordenado por idade (`updated_at`), do mais antigo para o
  mais novo.
- **Espera crescente:** depois de uma falha, a linha fica com `_syncNextAt` (1,
  2, 4, 8, 16 min, teto de 30 min) e não é reenviada no ciclo seguinte.
- **De lado:** ao chegar a `MAXIMO_TENTATIVAS_AUDITORIA` (5) tentativas, a linha
  recebe `_syncPaused = 1` e o motivo carimbado («posto de lado após N
  tentativas»). O evento continua no aparelho e não volta a ser tentado sozinho.
- **Gestor de Base:** o cartão «Registros de Auditoria (local)» mostra quantos
  eventos estão de lado e tem o botão «Devolver à fila» (para depois de a causa
  estar corrigida). Os eventos de lado não contam como «por subir».
- Testes: `auditoriaNuvem` (ordem por idade, espera a dobrar, tecto de
  tentativas, evento de lado que não bloqueia os seguintes, devolver à fila).

### Alterado — as quatro leituras por unidade do `sqliteService` descem aos índices

- **O que era:** `getOperationalUnits` lia `db.local_assets.toArray()`;
  `getOperationalUnitsWithStats` lia a tabela `local_assets` inteira e filtrava
  o contrato em memória; `getOperationalStats` lia `db.ativos.toArray()` e a
  `audit_logs` inteira para ordenar e cortar os 5 eventos; e
  `countAtivosByTenant` trazia os dois espelhos inteiros para contar por filtro.
  São leituras de arranque, de troca de unidade e de roteamento pós-login.
- **Agora:**
  - `getOperationalUnits` lê só as chaves distintas do índice `filial`
    (`uniqueKeys`) e confirma cada uma com uma leitura pequena pelo mesmo
    índice.
  - `getOperationalUnitsWithStats` usa o helper único `linhasDoContrato`
    (`src/services/leituraDoContrato.ts`), que desce pela chave primária
    `[tenantid+primarykey]` (contrato + carga antiga sem contrato) em vez da
    tabela inteira. Não há cópia privada no `sqliteService`.
  - `getOperationalStats` conta o espelho `ativos` com uma leitura em bloco
    (`toArray`) e uma só passagem, e não com um cursor. A medição local
    (`bench/leituraBarata.bench.ts`, 50 000 linhas) mostrou que o cursor
    `filter(...).each(...)` paga uma chamada por registo e fica 5 a 6 vezes
    mais lento do que a leitura em bloco. Os 5 eventos mantêm a ordem de antes (`localeCompare`
    descendente no `id`): descem só as CHAVES pelo índice `id`
    (`orderBy('id').primaryKeys()`), a ordenação faz-se nessas strings e só os 5
    ids escolhidos são lidos (`bulkGet`). Uma leitura por
    `orderBy('id').reverse().limit(5)` trocava a ordem do painel: o índice ordena
    por code points e `localeCompare` não (por exemplo `LOG2` fica primeiro numa
    e último na outra).
  - `countAtivosByTenant` conta pela chave primária `[tenantid+primarykey]`.
- **Sem perder linhas antigas:** a carga antiga sem contrato (`tenantid` vazio)
  continua a entrar nas duas leituras por contrato. A linha com `tenantid` fora
  do UPPER canónico continua a contar: enquanto o marcador da migração de casing
  não existe, `countAtivosByTenant` percorre a tabela com um cursor e a mesma
  comparação de antes; depois da migração, a faixa do índice vê todas as linhas.
  Uma linha sem `filial` continua sem inventar unidade — nunca foi uma unidade
  real e `getOperationalUnitsWithStats` já a excluía.
- Nenhuma mudança de schema: só índices que já existiam. Testes:
  `leiturasPorUnidade` (unidades vivas ordenadas, cópia sem contrato contada uma
  vez, outro contrato fora, linha sem `filial` sem unidade inventada, números e
  eventos iguais, contagem por contrato com e sem o marcador) e
  `countAtivosByTenant` (sem alteração).

### Corrigido — a contagem do painel deixa de pagar uma chamada por registo

- **O que era:** a entrada anterior contava `getOperationalStats` com um cursor
  (`filter(...).each(...)`) para não trazer o espelho `ativos` para a memória.
  O benchmark local (50 000 linhas) mostrou o contrário do que se esperava:
  o cursor paga uma chamada por registo e a leitura ficou **7,58x mais lenta**
  do que o `toArray()` anterior (4 329 ms contra 571 ms).
- **Agora:** a contagem volta ao `toArray()` do espelho e corre numa só passagem
  (antes eram três `filter`, que criavam três arrays). A comparação de filial e
  a regra de linha apagada são as de antes: mesmas linhas, mesmos números.
  Os 5 eventos continuam a descer só como CHAVES pelo índice `id`
  (`orderBy('id').primaryKeys()`) e só os 5 ids escolhidos são lidos: essa parte
  não mudou e continua a poupar a trilha inteira.
- Medição depois da troca (`bench/leituraBarata.bench.ts`):
  `getOperationalStats()` fica igual ao `toArray()` de antes, dentro do ruído da
  medição (as três variantes em bloco mediram 480–570 ms; o cursor 2 800–3 100
  ms). Não há perda de linhas antigas nem mudança de ordem dos eventos.
- Teste: `leiturasPorUnidade` confirma uma leitura em bloco por chamada, o
  cursor com filtro fora da contagem, os mesmos números e a ordem dos eventos.

### Corrigido — «Reenviar Locais Encontrados» repetia os mesmos ativos

- A nuvem confirmava e o ativo voltava a `_is_synced = 1`, mas nada dizia que
  o local encontrado JÁ tinha subido: cada toque marcava e reenviava os mesmos
  73 ativos, e o operador via «73 de 73» outra vez.
- O reenvio confirmado carimba `_localReenviadoEm` na linha. O carimbo sobrevive
  ao pull (campo do aparelho) e só conta com `_is_synced = 1`: um ativo editado
  volta a entrar na fila normal.
- Segundo toque sem nada novo responde «Reenvio já feito» com o número de
  ativos que já subiram, em vez de prometer outro envio.

### Adicionado — fase 2 do sincronismo automático (sessão do aparelho)

- O envio automático deixa de depender da senha da nuvem. O telemóvel abre uma
  sessão anónima do Supabase (`garantirSessaoDoAparelho`) e usa-a no envio.
- Cartão «SESSÃO DO APARELHO — ENVIO AUTOMÁTICO» no Gestor de Base: mostra o
  contrato e a filial inscritos, pede o código de uso único e inscreve o
  aparelho (`claim_sync_device`).
- `utils/aparelhoSincronismo` normaliza o código, classifica o estado (inscrito,
  não inscrito, revogado, sem tabela) e escreve as mensagens do cartão.
- O App não confunde a sessão anónima com um login: `ehSessaoDeAparelho` guarda
  o arranque e o `onAuthStateChange`.
- Base Local continua hermética: a sessão do aparelho só abre em Base Oficial e
  com rede. Nada foi reaberto a `anon`.

### Adicionado — desenho do sincronismo automático sem senha

- `docs/SINCRONISMO_AUTOMATICO.md` estuda as opções (sessão de utilizador,
  `service_role` no APK, reabrir `anon`, chave fixa, Edge Function) e fixa a
  decisão: **sessão anónima do Supabase + inscrição do aparelho por código de uso
  único + RLS por aparelho**. Sem senha em campo, sem chave de base no app, com
  revogação por aparelho.
- `scripts/sync-aparelho-inscricao.sql` traz a Fase 1 pronta a correr: tabelas
  `sync_enrollment_codes` e `sync_devices`, a função `claim_sync_device` e o
  `get_tenantid()` com a inscrição como segunda fonte. Nada reabre tabela a
  `anon`.
- Fases seguintes (cliente, painel de códigos e revogação, multi-inventariador)
  ficam descritas com critérios de aceitação. Ainda não implementadas.

### Corrigido — o login do app abre a sessão da nuvem em qualquer modo

- O token do Supabase só era pedido quando o modo de base já era Base Oficial.
  Quem entrava com e-mail e senha em Base Local (o modo por omissão depois de
  uma instalação) ficava sem token: o Gestor dizia «sem sessão», o `assets`
  respondia 42501 e o envio automático não corria.
- `deveAbrirSessaoNuvemNoLogin` deixou de olhar para o modo: com rede e
  credenciais no build, o login tenta sempre abrir a sessão. Em Base Local a
  sessão é marcada como gerida pelo app antes de abrir, para o `SIGNED_IN` não
  trocar o modo nem disparar pull. Nada sobe nesse modo (`canPushToCloud`).
- O token fica guardado e serve o envio automático quando a base passa a Base
  Oficial. Só um login por aparelho, como até aqui.
- Testes: `sessaoNuvem.test.ts` (regra sem modo) e
  `envioDeltaESessaoMantida.test.ts` (marca APP antes do `SIGNED_IN`).

### Corrigido — envio delta no Gestor e sessão da nuvem que não fecha

- O «espelhamento em massa» subia a base inteira do contrato: com 12.088
  ativos e menos de 100 alterações, o operador enviava 12.088 linhas. Em Base
  Oficial o envio passa a levar só os registos pendentes (`_is_synced != 1`).
  A base inteira só sobe na primeira semente, quando a nuvem está vazia para o
  contrato. Sem pendentes, o terminal diz que nada há a enviar.
- No fim do envio em massa a sessão da nuvem era encerrada. O ciclo automático
  de 60 s voltava então a dizer «sem sessão» e o operador tinha de escrever
  e-mail e senha em cada envio. Em Base Oficial a sessão fica aberta; em Base
  Local continua a ser temporária, porque a base é hermética.
- O envio de entrada (nuvem → aparelho) já era delta por checkpoint
  (`[tenant|filial]`) e não mudou.
- Testes: `envioDeltaESessaoMantida.test.ts` (delta, primeira semente, sem
  pendentes e a sessão que fica aberta em Base Oficial).

### Corrigido — a colcha e a área em m² seguem o contorno marcado à mão

- O mapa ainda desenhava a colcha hexagonal dentro da nuvem de GPS: o contorno
  marcado à mão mudava a linha da área, mas os hexágonos e a área em m² (cartão
  da área, «Retalhos visíveis», laudo) vinham dos pontos.
- O `AssetMap` calcula agora um contorno por endereço (`contornoPorLocal`) e a
  área da vista nasce dele: `processarAreaComContorno`
  (`utils/areasInventario.ts`) recorta a malha DENTRO do desenho, mede a área
  do desenho e marca `metodo: 'manual'`. Sem contorno, mantém-se o côncavo dos
  pontos, como antes.
- Endereço com contorno e sem nenhuma leitura também aparece, com a área
  desenhada: o contorno é a fonte da forma.
- Testes: `colchaContornoManual.test.ts` (área do desenho, hexágonos dentro,
  área sem leituras e o mapa a usar o contorno).

### Adicionado — corrigir o contorno de um endereço já mapeado

- O cartão de um endereço com contorno ganhou a ação «marcar cantos outra vez»
  (`AddressSelector`). Abre o mesmo formulário com os cantos atuais no mapa,
  para o operador desfazer, recomeçar ou ajustar o desenho.
- O formulário em modo de correção diz «Corrigir contorno» e grava com o botão
  «Gravar contorno corrigido». A gravação substitui o registo do mesmo endereço
  (mesma chave unidade + endereço), com o mesmo contrato `local_id`/`nome`/
  `mapeado`/`perimetro`. A correção não entra no inventário: fica na lista.
- O cartão passou a `div` com dois botões (abrir o endereço e corrigir o
  contorno), porque um botão dentro de outro não é válido. O nome acessível do
  cartão continua a ser o endereço completo.
- Testes: `addressSelectorCorrigirContorno.test.tsx` (3) e mais um caso em
  `contornoDoEndereco.test.ts` (gravar de novo substitui, sem registo paralelo).

### Adicionado — contorno do endereço marcado à mão (cantos)

- Ao escolher um endereço para inventariar, o `AddressSelector` verifica se ele
  já tem contorno gravado. Sem contorno, abre o formulário
  `ContornoDoEnderecoModal`: o operador marca os cantos do endereço, um a um,
  com um toque no mapa (ou com «Marcar com GPS» no canto). O ecrã diz qual é o
  canto seguinte — porta, parede da direita, fundo — e só deixa gravar a partir
  de 3 cantos que fechem área.
- O contorno gravado segue o contrato `{ local_id, nome, mapeado, perimetro }`,
  com `Polygon` GeoJSON em `[longitude, latitude]` e o anel fechado. A regra
  vive em `utils/contornoDoEndereco.ts`: canto inválido e repetido saem, e
  desenho que se cruza (`turf.kinks`) ou sem área não é contorno.
- O `AssetMap` usa o contorno marcado à mão no lugar da nuvem de GPS daquele
  endereço. Dentro da sala as leituras ficam juntas e não dão a forma das
  paredes; o desenho do operador passa a dar a área certa em m².
- O cartão de cada endereço mostra «Contorno mapeado» ou «Sem contorno —
  marcar cantos». O contorno fica no armazenamento local do aparelho.
- Testes: `contornoDoEndereco.test.ts` (anel fechado, área do retângulo,
  menos de 3 cantos, repetições, desenho cruzado, gravação e leitura).

### Adicionado — relatório dos ativos com valor de aquisição a zero

- O Gestor de Base ganhou o cartão «VALOR DE AQUISIÇÃO». Lê a base local (só
  leitura) e descarrega um CSV com os ativos a zero: chave, filial, etiqueta,
  coluna numérica, texto original da planilha (`_sourceRow`) e causa.
- A causa separa o que falta no ficheiro (`FICHEIRO_SEM_VALOR`) do que a
  leitura perdeu (`LEITURA_PERDEU_O_VALOR`). O cartão mostra as duas contagens
  e o terminal regista as primeiras 20 chaves.
- O relatório lê a tabela `ativos` pelo cursor da Dexie (`each`), um registo
  de cada vez, em vez de `toArray()` da tabela inteira: numa base de 12 mil
  ativos deixa de carregar tudo para a memória do telemóvel. Cada registo é
  reduzido logo às colunas do CSV e descartado.
- Testes: `valorAquisicaoZero.test.ts` e `valorAquisicaoZeroRelatorio.test.ts`
  (1200 ativos, base vazia e leitura sem `toArray()`).

### Corrigido — o perímetro do mapa usa o relógio real da leitura

- O `AssetMap` mandava o ÍNDICE do ativo como instante da leitura. Dois bipes
  seguidos ficavam a «1 segundo» um do outro e o filtro de salto cinemático
  (15 m/s) descartava toda a leitura a mais de 15 m da anterior: num arquivo
  com 48 ativos lidos nas bordas, só 2 entravam e o cartão dizia «sem
  contorno» e «faltam 1 leitura com GPS».
- O ponto do mapa passa a levar o instante real (`_gps_at`, `_dataLeitura`,
  `_lastUpdated` ou `updated_at`). Sem carimbo legível o salto não é medido e
  a leitura fica, como manda `filtrarLeiturasDaArea`.
- `InventarioAreas` trata a falta de carimbo do mesmo modo (`NaN`, e não
  «instante 0»).
- Teste: `perimetroRelogioReal.test.ts` (8 leituras de borda com minutos de
  intervalo fecham contorno; o relógio falso de 1 s reproduz o descarte).

### Corrigido — o valor de aquisição deixa de aparecer vazio (R$ 0,00)

- A carga do Gestor de Base lia `row.vlraquisic` direto. Com o cabeçalho em
  maiúsculas (`VLRAQUISIC`) a célula não era encontrada e o ativo entrava com
  `vlraquisic: 0`, embora a data de aquisição e os restantes campos
  preenchessem. Passa a ler por `getRowValue`, que casa o cabeçalho sem caixa.
- Nova regra única `utils/valorAquisicao` (`parseValorAquisicao` e
  `valorDeAquisicao`): a coluna numérica manda; quando está ausente ou a zero,
  o texto literal da planilha (`_sourceRow`) responde. Aceita número,
  `1.234,56`, `R$ 1.234,56` e `1234.56`.
- A ficha (`AssetDetail`), o QR, a lista e a colagem (`InventoryCard`), o
  controlo contábil, a ficha contábil, o dashboard, os relatórios de
  impairment e de baixa, o teste de impairment, a unitarização, a depreciação
  e a exportação CSV passam a ler o valor por essa regra.
- Teste: `valorAquisicao.test.ts`.
### Corrigido — o pendente que já está na nuvem fica sincronizado sem clique

- O cartão «N ativos para a Base Oficial» só zerava quando o operador carregava
  em «ENVIAR» ou espelhava a base inteira. O ciclo de fundo passou a fazer uma
  reconciliação automática: com a Base Oficial ativa, rede e sessão da nuvem,
  lê os pendentes do contrato/filial, compara cada um campo a campo com a linha
  da tabela `assets` (`utils/ativoJaNaNuvem`) e grava `_is_synced = 1` nos que
  já estão iguais, em lotes de 200 e até 1.000 por ciclo.
- A comparação usa a mesma projeção do envio (colunas, GPS, local encontrado,
  área, conferência, exclusão). Um registo com trabalho local mais recente
  continua pendente para o envio normal — nada se perde e nada é reenviado.
- A entrada da outbox dos registos reconciliados é limpa no mesmo passo.
- A reconciliação corre logo no arranque e no instante da troca para a Base
  Oficial, sem esperar o primeiro ciclo de 60 s. O modo entra nas dependências
  de `useBackgroundSyncTimer`, por isso ativar a Base Oficial dispara o ciclo
  na hora.
- Testes: `reconciliacaoAutomaticaPendentes.test.ts` (regra de comparação e
  encaixe no ciclo) e `backgroundSyncTimer.test.tsx` passou a exigir a chamada
  da reconciliação em cada ciclo de 60 s, no arranque e na entrada na Base
  Oficial.

### Corrigido — o espelhamento do Gestor passa a zerar os pendentes do aparelho

- O «ENVIAR BASE PARA NUVEM» do Gestor de Base (SRE) usava
  `syncAssetsToCloud`, que sobe as linhas mas não escreve `_is_synced = 1`
  localmente. O log dizia «12088 ativos sincronizados na Nuvem» e o cartão
  continuava a contar milhares de pendentes, porque `getUnsyncedAssetsCount` lê
  exactamente esse selo em `local_assets`. O ecrã passou a usar
  `syncAssetsToCloudAndMark` (→ `markAssetsSynced`, que escreve nos dois
  espelhos) e diz no log quantos ativos ficaram marcados neste aparelho.
- Novo teste `espelhamentoMarcaLocal.test.ts`: falha se o Gestor voltar a usar a
  variante crua, se o log perder a contagem de marcados, ou se
  `syncAssetsToCloudAndMark`/`markAssetsSynced` deixarem de escrever o selo.

### Alterado — a vista de Auditoria desenha o perímetro real de cada área

- A colcha H3 antiga saiu da vista de Endereço (`#/map`): deixaram de aparecer
  hexágonos vazios fora dos pontos lidos.
- Cada área tem agora o contorno real das leituras (`concave`, com `convex` como
  contingência e folga de 1,5 m), sólido a 2,5 px e com cor própria — GALPÃO
  `#2563EB`, SALA `#059669`, PÁTIO `#D97706`.
- A malha hexagonal de 3 m nasce recortada dentro do contorno (`intersect` célula
  a célula), com `fill-opacity` 0,25 e costura branca a 60%.
- Os pontos pretos (3,5 px, borda branca de 1 px) ficam na camada de cima.
- Novo cartão resumo acima do chip «por enviar»: nome e cor da área, ativos
  lidos, área em m² e botões `-`/`+` para a aresta do contorno. A posição parte
  do mesmo `5.5rem` do chip e soma `7.5rem`, por isso fica 21 px acima do chip
  (medido a 360×640 e a 320×568, com o chip aberto).
- Os testes `colchaDoAssetMap` e `colchaNoMapa` passaram a travar as três
  camadas novas (`area-colcha`, `area-perimetro`, `area-pontos`) e o cartão.
- Área que ainda não fecha mostra «sem contorno» no cartão, em vez de «0 m²».
- O laudo PNG passou a usar o mesmo contorno da tela: o polígono de
  `processarArea` (côncavo com a aresta pedida, convexo de contingência, folga
  de 1,5 m). Antes vinha de `perimetroDoEndereco` (convexo + 10 m), e a área em
  m² do «ÁREA DA COLCHA» não batia com o cartão.

### Alterado — o ecrã de inventário mostra a área numa linha só

- O cabeçalho tinha duas linhas com o mesmo texto: «ENDEREÇO:» (só leitura) e o
  seletor «ÁREA». A linha «ENDEREÇO:» lia o valor da sessão ao abrir o ecrã e
  ficava parada quando a área mudava no seletor. Removida.
- A linha que fica chama-se «ENDEREÇO» e leva o seletor da área (antes chamava-se
  «ÁREA», abaixo da busca). O ecrã ganha uma linha e «CONFERIDOS» sobe.
- O nome deixou de ser cortado: um `<select>` nativo corta o texto, por isso o
  nome é escrito num `span` que quebra linha dentro do cartão (`break-words`). O
  `<select>` fica invisível por cima, para o toque abrir a lista de áreas.
- A versão aparece agora uma só vez por ecrã — na barra do topo. Saíram as
  segundas cópias: rodapés «MOBILE SOBERANO» (inventário, etiquetas, consulta,
  conciliação), `AssetDetail` (título e bloco AUDIT AUTHORITY), linha SRE do
  GESTOR DE BASE, `FieldConfigurator` («Protocolo» e «Aplicar»), `AssetMap`,
  `Signature` e os relatórios PDF passaram a usar a etiqueta do versionador.
- Novo teste `versaoNuncaEscritaAMao.test.ts`: falha se algum ficheiro voltar a
  escrever a marca com um número de versão, ou a copiar a versão atual do
  `package.json` como texto.
- O selo de versão flutuante (`AppVersionStamp`, canto inferior direito) saiu:
  cada cabeçalho mostra a versão e o selo era a segunda cópia no mesmo ecrã.
- A versão passou a vir só de `src/utils/appVersion.ts` (lida do `package.json`)
  nos textos que ainda escreviam `GBR v2.6` à mão (`Inventory`, `AssetDetail`,
  `Labeling`, `AccountReconciliation`, `CampaignManager`, `UnitConfigurator`),
  no título da aba (`src/index.tsx`) e em `index.html`.
- O rodapé do inventário já não repete «Conferidos no local» com o mesmo
  número do topo. Fica só o botão «Finalizar lote», alinhado à direita.
- O topo do inventário passou a ter os contadores numa linha baixa
  (`CONFERIDOS 8/45`, barra fina e `18%`), com a temperatura e a bateria do
  aparelho à direita. A barra verde em marquee (`GPSComplianceGuard`) saiu: ia
  de lado sem parar e repetia esses dados.
- O seletor «ENDEREÇO» desceu para a segunda linha do topo, abaixo dos
  contadores.
- O ecrã tinha dois botões de voltar: «VOLTAR» na barra do topo e uma seta
  na linha da busca. Os dois chamavam `popScreen`. A seta saiu (`onBack` deixou
  de existir em `Inventory`), porque a barra do topo já está visível e é o
  primeiro elemento do Tab. A busca ganha a largura da seta.
- O `<select>` invisível não mostrava o foco do teclado. A linha inteira passa
  a ganhar contorno com `focus-within` (borda accent + anel), sem segunda linha.
- `currentSelectedAddress` e o `Marquee` deixaram de ser usados em
  `Inventory.tsx` (o endereço continua gravado na sessão para os outros ecrãs).

### Corrigido — o registo local do dono deixa de gravar a sentinela TODAS

- A sanitização do dono em `app_users` gravava `filial = 'TODAS'` para apagar
  filiais obsoletas (ex.: `MATRIZ` de sessão antiga). O valor seguia para o
  `syncUsersToCloud` (upsert por e-mail) e voltava em qualquer leitura do
  registo. Agora a filial fica vazia e `units` continua vazio.
- O login do dono (`Login.tsx`) também gravava `unitId = 'TODAS'`; passa a
  entrar sem filial. A filial vem do CONTRATO DE TRABALHO, como na sessão.
- Quem dependia do valor: ninguém compara com a sentinela como filial.
  `isInvalidFilial` / `resolveUnitFilter` já a tratam como ausente e
  `buildWorkContexts` a descarta (os contextos vêm das filiais da base).
  Nada mudou para auditor ou para a escolha de contrato.
- Gate novo: `sentinelaTodasNuncaEscrita` (3 testes) lê as fontes e falha se
  `filial`/`unitId` voltar a receber `'TODAS'`.

### Corrigido — telas do dono que precisam do contrato inteiro

- Com a sessão do dono numa filial (sem `TODAS`), duas telas de governança
  passaram a receber só a unidade ativa:
  - **CAMPANHAS** filtrava por filial, apesar de ser a visão de manutenção
    agrupada por filial. Para o dono/admin a tela volta a listar as campanhas de
    todas as filiais do contrato; o atalho do chip CAMPANHA (`unitName`) mantém
    a filial escolhida.
  - **DESEMPENHO GLOBAL** (relatório do contrato inteiro) mostrava só a
    unidade. Para o dono/admin lê todos os ativos carregados do contrato; os
    outros perfis continuam limitados à sua unidade.
- Sem mudança: PAINEL DE CONTROLE (utilizadores, liberações, cópia de
  segurança) já lê o contrato inteiro; o livro/ficha do inventário continua por
  unidade, como um termo de encerramento.
- Provas: lint 0, tsc 0; no browser, CAMPANHAS e DESEMPENHO GLOBAL abertos com a
  sessão do dono.

### Alterado — o login do dono abre na filial do CONTRATO DE TRABALHO

- A conta de dono (perfil global) gravava `TODAS` como unidade da sessão no
  login em nuvem e na restauração de sessão. A sessão passava a dizer «todas as
  filiais» até alguém escolher no contrato.
- `filialInicialDoDono` (`utils/workContextUtils`): a sessão do dono abre na
  filial escolhida no CONTRATO DE TRABALHO, desde que a escolha seja do mesmo
  contrato. Sem escolha guardada a unidade fica vazia e o contrato pede a filial
  — nunca se grava uma sentinela como unidade de trabalho.
- Aplicado nos quatro pontos que escreviam a unidade: restauração da sessão,
  login em nuvem, contexto recuperado do SQLite e estado inicial de
  `selectedUnit`.
- Provas: `workContextUtils` 40/40 (inclui escolha de outro contrato e escolha
  gravada com sentinela).

### Corrigido — a barra do app mostra a filial em uso, não «TODAS»

- **A barra do topo dizia «TODAS».** O perfil global (dono/admin) entra com a
  sentinela `TODAS` em `selectedUnit`; a barra imprimia esse valor como se fosse
  o local de trabalho, apesar de a sessão já estar na filial do CONTRATO DE
  TRABALHO (ex.: `010101 CICOPAL GO`).
- `nomeDaFilialDaBarra` (`utils/workContextUtils`): usa a filial activa, senão a
  última escolha do contrato, senão a filial do perfil, e só no fim «CONTRATO».
  A sentinela nunca é apresentada como filial.
- O inventário continua a trabalhar na filial escolhida no contrato; a escolha
  do contrato é que define a base carregada.
- Provas: `workContextUtils` 36/36 (inclui `TODAS` → filial do contrato).

### Corrigido — cabeçalho do inventário sem texto repetido nem sobreposto

- **«TODAS AS LOCALIDADES» aparecia três vezes na barra de endereço.** O
  `Marquee` repetia sempre o conteúdo para encher a linha, mesmo quando o texto
  cabia. Agora mede primeiro: texto que cabe fica parado numa única cópia;
  só o texto maior que a linha rola, com as cópias extra escondidas dos
  leitores de ecrã.
- **O texto da barra caía por cima da linha seguinte.** As cópias animadas
  (`will-change: transform`) desenhavam fora da barra em ecrãs estreitos. Sem
  cópias nem camada animada quando o texto cabe, a barra mostra o endereço uma
  vez, dentro do próprio retângulo.
- Provas: `marquee` 4/4 (texto que cabe = uma cópia e sem `marquee-track`;
  texto maior = várias cópias com `aria-hidden`).

### Corrigido — a legenda ADOTADO EXTERNO voltou aos registos certos

- **O cartão marcava dezenas de ativos com «ADOTADO EXTERNO — registro de outra
  empresa».** O `_localMaster` vazio (bem ainda não lido) era lido como «o bem
  não está no endereço da base», e a `filial` divergente fechava a conta: todo o
  registo pendente de outra filial aparecia como adoção externa nunca feita.
  Agora `determineAssetTag` e `tagParaSaida` tratam `_localMaster` vazio como
  «nunca saiu da base» — só há «de → para» com a auditoria gravada noutro
  endereço.
- **A legenda de adoção é do registo copiado.** Quando o utilizador lê uma
  etiqueta que não é da filial do contrato, o app pergunta se deve procurar nas
  outras filiais; localizado e confirmado, o registo é **copiado** para a filial
  em andamento e é essa cópia (`CMD_R_<FILIAL>_*`) que recebe `ADOTADO EXTERNO`,
  com a faixa «registro de outra empresa». A cópia continua a ser derivada da
  etiqueta, por isso a legenda sobrevive ao pull e à reinstalação. A cópia
  gravada com a tag antiga (`ADOTADO DE OUTRA FILIAL`) passa a mostrar a mesma
  legenda; o registo de **origem** mantém a tag ciano dele.
- Provas: `tagService` (30) e `copiaDeOutraFilial` (14), verdes.

### Corrigido — endereço com todas as leituras fora do limite de precisão

- **A colcha ficava vazia sem explicar porquê.** Quando nenhuma leitura de um
  endereço passa o limite de 20 m, o mapa mostrava zero hexágonos, zero
  perímetro e zero retalhos — e a única pista era um contador no rodapé. Agora
  há um aviso explícito em ambos os ecrãs: no `AssetMap` (banner âmbar
  «Leituras fora do limite de precisão») e no `InventoryHeatmapCard` (substitui
  o «Sem leituras para desenhar» enquanto o motivo for a precisão).
- **`avisoDeLeiturasForaDoLimite`** (novo, em `utils/h3InventoryProcessor.ts`)
  devolve a mensagem só quando não há nenhuma leitura utilizável e o descarte
  foi por precisão, com o número de leituras e a mediana do erro descartado —
  «3 leituras ficaram fora da colcha por precisão acima de 20 m (mediana
  ±38 m)». `QualidadeDoGps` ganhou `precisaoMedianaDescartadaM`.
- A mensagem diz explicitamente que **nada foi apagado** e como repetir a
  leitura (parado, sem cobertura, alguns segundos de fix antes de bipar).

### Alterado — mapa de calor pronto para touch e salas de alta densidade

- **`components/InventoryHeatmapCard.tsx`, micropontos discretos**: a camada
  `asset-points-layer` deixou a borda branca (`stroked: false`) e passou a
  `getRadius: 0.15` m, `1,5–2,5` px de raio em ecrã e preenchimento
  `[15, 23, 42, 130]`. Numa sala de 10 m² com 146 ativos os pontos
  sobrepõem-se numa nuvem sutil e a cor do hexágono continua a ler-se por baixo.
- **Contraste do seletor de resolução**: o botão inativo do `BotaoSegmentado`
  passou a `bg-slate-900/75 text-white backdrop-blur-md border-white/15`
  (com `hover:bg-slate-900/90`) e o ativo a `bg-blue-600 text-white shadow-md`,
  legível tanto no mapa limpo como no satélite. O cartão não tem botões
  flutuantes sobre o mapa; o `FILTROS` vive no `AssetMap` e não foi tocado.
- **Card do endereço tocado (touch)**: `inventory-patchwork-layer` e
  `address-boundary-layer` ganharam `onClick`; o hexágono tocado abre um
  mini-card no rodapé do mapa com nome/código do endereço, total de ativos do
  endereço, ativos do retalho tocado e área dimensionada, e botão `X` para
  fechar. Tocar numa área vazia (nenhum objeto escolhido) limpa a seleção.

### Corrigido — a precisão do GPS chegava ao mapa sem a colcha a ver

- **A colcha H3 recebia `lat`/`lng` e mais nada.** O pipeline documenta (e testa)
  o descarte de leitura com `accuracy > 20 m`, mas o `AssetScanPoint` construído
  no `AssetMap` não levava a precisão do ativo (`_gps_accuracy`): nenhuma
  leitura era recusada e uma leitura a 45 m de erro pintava hexágonos a dezenas
  de metros da sala onde o ativo foi bipado. `PontoDoMapa` passou a carregar
  `accuracy` e o `AssetMap` lê-a com `precisaoDoAtivo` (nulo, `''` e `'n/d'`
  são ausência de leitura, não um `0` de precisão perfeita).
- **A camada de pontos desenha só o que a colcha aceitou**
  (`filtrarPontosDoInventario(pontosDaColchaH3).validos`): antes o
  `ScatterplotLayer` recebia a lista crua e mostrava pontos que não contavam
  para a área.
- **A vista enquadra-se pelo contorno H3**, e não pela nuvem convexa: o
  `fitBounds` voltava a incluir a leitura recusada e afastava o zoom da sala
  (a nuvem continua a ser a contingência quando não há células).
- **O painel mostra a qualidade do GPS que desenhou a colcha.**
  `qualidadeDoGps` (em `utils/h3InventoryProcessor.ts`) devolve a mediana da
  precisão declarada, as leituras sem precisão (registo legado) e o descarte
  por coordenada e por precisão; o resumo do endereço passou a mostrar
  `GPS ±N m` e `N leituras acima de 20 m`, que é o que explica a diferença
  entre «inventariados no endereço» e «ativos no retalho».

### Alterado — mapa de calor em hexágonos H3 sobre Deck.gl

- **O mapa de calor passou a ser a colcha hexagonal H3.** Cada ativo bipado
  converte-se numa célula Uber H3 (`latLngToCell`) e o conjunto das células de
  um mesmo endereço desenha a colcha; a fusão das bordas externas
  (`cellsToMultiPolygon`) dá o perímetro real e a soma de `cellArea(célula,
  'm2')` dá a área do endereço — nada de nuvem convexa nem círculo de
  contingência.
- **`utils/h3InventoryProcessor.ts`** fecha o pipeline fora do React: descarta
  leitura com `accuracy > 20 m` e coordenada impossível, agrupa por endereço e
  célula com `assetCount`, fecha corredores internos com `gridDisk(célula, 1)`
  (só células com dois lados ocupados, `assetCount = 0`, marcadas como
  `preenchimento`) e devolve retalhos, `FeatureCollection` de perímetros e os
  totais. Resolução configurável: 14 (sala, ~6 m²), 13 (galpão, ~43 m²) e 12
  (pátio, ~307 m²).
- **`components/InventoryHeatmapCard.tsx`** monta o MapLibre com
  `MapboxOverlay` do Deck.gl e três camadas ordenadas:
  `inventory-patchwork-layer` (`H3HexagonLayer`, cor por quantidade de ativos,
  costura branca e extrusão opcional `assetCount * 2`),
  `address-boundary-layer` (`GeoJsonLayer`, contorno de 2,5 px) e
  `asset-points-layer` (`ScatterplotLayer`, só a partir do zoom 17). O cartão
  traz resumo no cabeçalho, seletor de retalho, alternância mapa/satélite
  (OpenFreeMap Positron e Esri World Imagery, ambos sem token), 2D/3D, tooltip
  que segue o cursor e legenda de calor. `fitBounds` enquadra os endereços
  carregados.
- **O ecrã «Mapa de calor» (`AssetMap`) usa a mesma colcha H3.** A malha
  quadrada de 5 m desenhada à mão no MapLibre saiu: as leituras do perímetro
  passam por `processarInventarioH3` e o `MapboxOverlay` do Deck.gl desenha
  `layer-colcha-h3` (`H3HexagonLayer`), `layer-perimetro-enderecos`
  (`GeoJsonLayer` com o contorno fechado por `cellsToMultiPolygon`) e
  `layer-ativos-pontos` (`ScatterplotLayer`). A dica do mapa passou a ser a do
  retalho (endereço, ativos na célula e área H3 do endereço) e o painel mostra
  os retalhos e a área em m².
- **`utils/h3Demo.ts`** gera 180 leituras determinísticas em quatro endereços
  (Galpão Produção, Administrativo, Almoxarifado e Pátio Externo), com ~5% de
  leituras imprecisas para o filtro ser visível.
- **O endereço passou a viajar com a leitura**: `PontoGps.endereco` é
  preenchido por `leiturasDoDia` com `effectiveAssetAddress`, para as leituras
  do dia caírem na colcha do endereço certo.
- Saíram `SpatialHeatmapCard` e o respetivo teste: a interpolação IDW em malha
  quadrada deixou de ser a implementação montada no Dashboard. O mapa de calor
  passou a ser lido só pela quantidade de ativos — sem valores financeiros e
  sem popups escuros sobre o mapa (que já tinham saído na vista de Endereço).

### Adicionado — dicas nos cinco modos do mapa

- Os cinco botões do seletor de modos (Endereço, Calor, Grade, Área, Valor)
  passaram a trazer `title`, `aria-label` e `aria-pressed` a dizer o que cada
  um desenha. Em ecrã pequeno o rótulo está escondido (`hidden md:inline`) e o
  ícone sozinho não identificava o modo; a lógica de desenho não mudou.

### Alterado — vista de Endereço desenha a colcha de retalhos real

- **Saíram os cartões escuros sobre o mapa e os círculos radiais genéricos.**
  Os rótulos eram marcadores HTML com fundo `rgba(15,23,42,0.88)` (nome, área,
  itens e valor) por cima de cada retalho, e o modo Endereço ainda ligava o
  heatmap radial; ambos desapareceram. A leitura passou a ser a malha e a dica
  do perímetro.
- **O módulo `colchaDeEnderecos`** (removido pela colcha H3) fechava a regra
  espacial fora do React: por
  endereço, ≥ 4 pontos → `turf.concave` (aresta máxima 50 m) com `turf.convex`
  de recurso; 3 pontos → `convex`; 1–2 pontos → `turf.buffer` de 15 m; no fim,
  folga de 3 m. A malha é `turf.squareGrid` de 5 m, cada célula recortada com
  `turf.intersect` e contada com `turf.pointsWithinPolygon` — o calor mede
  QUANTIDADE de ativos, nunca valores em R$. Endereços grandes alargam a célula
  (tecto de 1 200 células por endereço e 12 000 retalhos no total) em vez de
  travar o ecrã.
- **`components/AssetMap.tsx`** passa a desenhar exatamente três camadas
  GeoJSON na vista de Endereço: `layer-colcha-retalhos` (fill a 0,75, borda
  branca fina, verde → amarelo → laranja → vermelho por ativos; zero ativos
  quase transparente), `layer-perimetro-enderecos` (linha sólida de 2 px) e
  `layer-ativos-pontos` (círculo de 3 px). Passar o rato sobre o perímetro
  mostra só o nome do endereço e o total de ativos inventariados; o painel de
  informação passou a listar área e ativos, sem R$.
- Provas: `colchaDeEnderecos` (10 — côncavo com todos os pontos dentro,
  convexo com 3, área mínima com 1–2 e com colineares, recorte e contagem por
  célula, células vazias, tecto do endereço grande, um contorno por endereço e
  lista vazia) e `colchaNoMapa` (4 — sem cartões por baixo do mapa, painel com
  laudo, as três camadas e ausência de rótulos escuros/heatmap na vista).

### Adicionado — mapa de calor do levantamento (colcha de retalhos)

- **O levantamento de campo passa a ser lido como área, não como pontos.**
  `utils/spatialProcessor.ts` fecha o pipeline em quatro funções puras:
  `filterGpsOutliers` recusa HDOP acima de 15 m (ajustável), leitura a mais de
  50 m da área planejada e coordenada impossível, contando cada motivo;
  `computeBoundaryPolygon` abraça os pontos externos com `turf.concave`
  (`maxEdge` 50 m), cai para `turf.convex` quando o côncavo não existe e
  devolve `null` com menos de 3 leituras — nunca inventa uma área;
  `generatePatchworkHeatmap` cria a malha quadrada (célula de 5 m por padrão,
  engrossada acima de 4 000 células em vez de travar o ecrã), interpola cada
  célula por IDW (p = 2) e normaliza 0–1 na rampa azul → verde → amarelo →
  vermelho; `clipPatchworkToBoundary` recorta cada célula pelo contorno com
  `turf.intersect`, descartando as que só tocam a linha.
- **Cartão do levantamento** (à data `SpatialHeatmapCard`, entretanto
  substituído pela colcha H3) mostra as quatro camadas do levantamento no
  MapLibre já usado pelo mapa (perímetro planejado tracejado,
  colcha a 0,75 de opacidade, contorno real em linha sólida e pontos brutos
  com interruptor), com estado da coleta («Coletando»/«Concluído»), pontos
  válidos, área em ha/m², sliders de resolução e de raio do côncavo, botão
  «Simular leitura GPS», legenda e os descartes por motivo.
- **Talhão de teste determinístico** (`utils/spatialMock.ts`): «L» de
  120 m × 80 m com ~59 leituras válidas em contorno e interior e 4 de ruído
  (2 com HDOP 33–40 m, 2 a mais de 1 km) — o cartão abre com um desenho
  irregular real e cada teste vê os mesmos números.
- Integrado no painel de controle (aba operacional) logo abaixo dos cartões de
  estatística; nenhuma base é lida ou escrita pelo cartão.
- Provas: `spatialProcessor` (18 — filtro por motivo, contorno com todos os
  pontos dentro, tecto da folga contra o convexo, colinear → `null`, malha só
  dentro do contorno, normalização e rampa, superfície constante a 0,5, IDW
  monótono e recorte sem área fora do contorno) e `spatialHeatmapCard` (4 —
  montagem, contadores, simulação/reinício, interruptor e slider, e leituras
  por props).

### Alterado — a colcha de retalhos lê as leituras reais do dia

- **O cartão deixou de pintar sempre o talhão de teste.** A nova ponte
  `utils/leiturasDoDia.ts` converte os ativos do painel em leituras de campo:
  só entra o ativo CONFERIDO (`isConferido`), com ponto utilizável
  (`mapPointOf` — coordenada válida, sem `_gps_source = 'synthetic'`, sem
  precisão acima do limite de descarte) e com carimbo `_dataLeitura` — ou
  `_gps_at` em recurso, porque o GPS chega depois da conferência e nesse
  caminho só a posição é carimbada; o valor pintado é o `vlraquisic` do ativo
  e a precisão é o `_gps_accuracy`. O dia é o
  local de hoje e, quando hoje ainda não há leituras, o dia mais recente que
  tem — nunca se misturam dois dias na mesma interpolação, e o título diz qual
  é o dia e se é hoje.
- **`components/Dashboard.tsx`** entrega ao cartão os mesmos ativos que o
  painel conta (memória ou Dexie, filtrados pela campanha quando o filtro está
  ligado); o `stats` passou a usar essa mesma lista, para os dois números não
  divergirem.
- **Demonstração deixa de se confundir com levantamento.** O cartão só usa o
  talhão de teste quando a prop `pontos` é omitida; nesse caso mostra o selo
  «Demonstração», avisa que o desenho é fictício e mantém os botões de
  simulação. Com leituras reais os botões de simulação desaparecem, e sem
  leituras nenhumas o cartão mostra um vazio explicado em vez do «L» de teste.
- Provas: `leiturasDoDia` (9 — dia local, filtragem por conferência, ponto e
  carimbo, `_gps_at` como carimbo de recurso e `_dataLeitura` a mandar sobre
  ele, escolha do dia mais recente, sem misturar dias, grafias legadas e lista
  vazia) e `spatialHeatmapCard` (7 — as anteriores mais o selo de demonstração
  e o vazio real).

### Adicionado — a guarda do «só leitura» do diagnóstico de origem

- **O diagnóstico da origem passou a ter uma cerca, não só uma promessa.**
  `src/__tests__/origemDiagnosticoSomenteLeitura.test.ts` falha se o script
  `scripts/avaliar-origem-historico.mjs` passar a importar outra coisa que não
  `readFileSync`/`process`, se aparecer nele qualquer escrita em ficheiro ou
  acesso a base/rede, se a avaliação do app importar outro módulo que não a
  regra da conferência, ou se o cartão do Gestor de Base abrir outra porta da
  base que não `localDb.assets.toArray()`. Falha também em execução: o script
  corre numa pasta de trabalho vazia e, no fim, nada pode ter sido criado nela,
  o backup tem de ficar byte a byte igual e com a mesma data de modificação, e
  a avaliação tem de sobreviver a uma lista congelada (uma escrita num ativo
  lançaria em vez de passar em silêncio).

### Documentado — critério do backfill da origem da conferência

- **O critério deixou de estar implícito no código.** O novo
  `docs/DECISAO_BACKFILL_ORIGEM_CONFERENCIA.md` descreve,
  a partir das quatro contagens só-leitura (`alinhadasComDataLeitura`,
  `provaAlinhadaPorCodigo`, `ambiguosPorPar`, `candidatosComTransacao`), as
  quatro condições cumulativas para um candidato poder receber
  `_origemConferencia`, a tabela de cenários que decide entre «escrever a fatia
  provada» e «não escrever nada», e os invariantes da escrita para quando ela
  for autorizada. Nada foi escrito na base e o documento não autoriza escrita:
  falta ler um backup real do aparelho.

### Removido — cartões de endereço por baixo do mapa

- **A barra de cartões («Todos os endereços» + um cartão por localidade) saiu.**
  Com 7.063 ativos e 2.393 sem GPS, a barra rolava sem fim, cada cartão repetia
  área/itens/valor já visíveis no painel «Colcha de Retalhos» e no laudo, e
  ninguém selecionava endereço por ali. O recorte por localidade continua no
  modal de Filtros («Localidade»), e o mapa, o perímetro, o calor e o «Laudo
  PNG» ficam como estavam. `colchaNoMapa` passa a fixar a ausência dos cartões
  e os números da colcha continuam presos em `colchaRetalhos`.
- **O «Laudo PNG» passou para dentro do painel de informações**, na mesma linha
  do título «Retalhos visíveis», com o aviso da gravação logo abaixo; no mapa
  fica só o «i» redondo a flutuar. `colchaNoMapa` fixa as duas coisas: com o
  painel fechado não há botão de laudo na tela, e aberto ele está ao lado dos
  retalhos.

### Corrigido — «INVENTÁRIO · 200 — 0» com ativos inventariados no mapa

- **O filtro de origem contava zero no inventário.** O número de cada opção
  saía só de `_origemTransacao`, campo que o app grava na conferência mas que
  **não é coluna da nuvem**: `downloadBaseToLocal` pede uma lista fixa de
  colunas sem ele e o upsert também não o envia. Uma base sincronizada chegava
  com o campo vazio e o filtro mostrava «INVENTÁRIO · 200 — 0» ao lado de
  2.650 ativos inventariados; todos caíam em «SEM ORIGEM». Um ativo conferido
  sem código gravado passa a contar como **INVENTÁRIO** (a conferência é a
  transação do inventário, e é a população deste mapa); quem tem 400/600/800
  registado continua a contar pelo código. A chave é comparada como texto, por
  isso um `200` numérico vindo de planilha também conta.
- **«Sem leituras GPS neste inventário» dizia o contrário do rodapé.** O aviso
  era calculado sobre `resumoPorEndereco`, que já vem recortado pela origem
  activa: escolher uma origem sem ativos acusava o inventário inteiro de não
  ter GPS, mesmo com 2.644 leituras no rodapé. Agora o aviso do inventário só
  aparece quando não há mesmo nenhuma leitura; uma origem vazia tem aviso
  próprio («Origem sem leitura GPS neste inventário», com o nome da origem e o
  número de ativos com posição). Provas: `mapaOrigemInventario` (3).
- Limite conhecido: enquanto `_origemTransacao` não for coluna da nuvem, a
  última transação não sobrevive ao pull. A **origem do inventário** deixou de
  depender dela: passa a viajar em `origem_conferencia` (abaixo).

### Adicionado — filtro «Origem dos itens inventariados» (INVENTÁRIO × CONCILIAÇÃO)

- **A origem do inventariado passa a ser um carimbo próprio.**
  `utils/origemConferencia.ts` grava `_origemConferencia` **no momento em que o
  item passa a conferido** (200 inventário · 400 etiquetar · 600 conciliação ·
  800 impairment) e não o reescreve em edições posteriores. `_origemTransacao`
  continua a ser a última transação; a leitura desce para ela nos registos
  antigos e, sem código, o conferido conta como INVENTÁRIO (como antes). O
  filtro do mapa deixa de se chamar «Origem da última transação» e passa a
  **«Origem dos itens inventariados»**, para o operador escolher entre o que
  veio do INVENTÁRIO e o que veio da CONCILIAÇÃO POR CONTAS.
- **O carimbo já não se perde na gravação.** `mapAssetToDexie` (lote/autosave/
  pull/restauro) não mapeava `_origemTransacao` nem `_origemConferencia`, e o
  `bulkPut` substitui o registo inteiro: o primeiro save apagava a origem. Os
  dois campos entram no mapeamento e na lista `CAMPOS_DO_APARELHO`
  (`filterCrossTenantWrites`), por isso um pull de base sem a coluna não apaga
  o que o aparelho afirmou.
- **Nuvem:** `origem_conferencia` sobe no payload (omitida quando vazia, para
  não apagar a de outro aparelho) e desce em `mapCloudAssetRow`; a coluna
  ausente é descartada do lote pelo laço PGRST204, como `conferido`/
  `auditor`/`data_leitura`. Script novo e idempotente:
  `scripts/assets-origem-conferencia.sql`.
- Provas: `origemConferencia` (9, precedência e momento do carimbo),
  `origemConferenciaPersistida` (3, lote, pull sem a coluna e ponte da nuvem),
  `mapaOrigemInventario` (4, contagem por origem e avisos de GPS) e
  `origemConferenciaFluxo` (3, o `App` montado: a leitura no `Inventory` real
  grava `200` e o toque no `AccountReconciliation` real grava `600` na linha do
  Dexie — o carimbo provado no fluxo, não só na função pura —, mais o caso da
  conciliação aberta COM o inventário por baixo na pilha, que fixa a
  precedência atual e grava `200`).
- **Conciliação por contas: a quebra da origem em cada conta.** O cartão de
  cada conta contábil passa a mostrar, ao lado de «x / y ITENS», quantos dos
  conferidos têm carimbo `200` (inventário), `600` (conciliação) e quantos são
  «s/ marca» — conferidos antes de o carimbo existir, que o mapa conta como
  INVENTÁRIO. Lê o carimbo, não a última transação: é a prova por ecrã, não o
  palpite.
- **Avaliação do backfill, só leitura:** `scripts/avaliar-origem-historico.mjs`
  lê um backup exportado (lista de ativos ou `{ assets: [...] }`) e conta
  quantos conferidos têm prova do ecrã no `_history` (por código), quantos são
  ambíguos e quantos não têm prova nenhuma; não escreve nada. Com `--json`
  imprime só as contagens (objeto estável), que é o que a paridade compara.
  **Acréscimo — quatro contagens de decisão (só leitura):** antes de escrever o
  backfill, o relatório no aparelho e o `--json` dão agora quatro contagens que
  decidem em vez de afirmação:
  - `ambiguosPorPar` — quantos «ambíguos» por par de códigos (ex.: 200/600);
  - `candidatosComTransacao` — quantos candidatos têm `_origemTransacao`;
  - `alinhadasComDataLeitura` — quantos têm uma entrada do `_history` com
  timestamp a 60 s de `_dataLeitura` (o nível A que o backfill poderia escrever);
  - `provaAlinhadaPorCodigo` — dessas entradas alinhadas, o código do ecrã
  (200/400/600/800), contado só quando o código é único dentro do raio de 60 s:
  é o critério que escolhe o código a gravar sem inventar. Quando o raio tem
  códigos diferentes, o candidato não entra — fica sem carimbo.
  Provas:
  `avaliarOrigemHistorico` (6, dados sintéticos, `--json`, paridade e as quatro
  novas contagens) e `conciliacaoPorContaContabil` (3, com a quebra no cartão da conta).
- **Diagnóstico no aparelho, sem exportar nada.** No Gestor de Base, o cartão
  «Origem do Inventariado» tem a ação «AVALIAR ORIGEM (SÓ LEITURA)»: lê a base
  local e conta os conferidos com prova do ecrã no `_history` (200/400/600/800),
  os ambíguos, os que ficaram sem prova e as contradições com a última
  transação. Não grava, não apaga, não envia. A regra vive em
  `utils/avaliacaoOrigemHistorico.ts`; o script
  `scripts/avaliar-origem-historico.mjs` tem implementação própria (Node não
  importa TypeScript) e um **teste de paridade** corre os dois sobre o mesmo
  fixture e compara o `--json` com o relatório do app, campo a campo — mudar o
  formato do relatório em texto não quebra a prova. Provas: `avaliacaoOrigemHistorico` (3),
  `origemHistoricoDiagnostico` (2, com um mock que só expõe `assets.toArray` —
  qualquer escrita rebentava o teste) e `avaliarOrigemHistorico` (6, incluindo
  a paridade).

### Adicionado — a «colcha de retalhos» na vista de Endereço

- O nome vivia só num comentário do `AssetMap` («Retalhos de Auditoria»); a
  vista de Endereço volta a mostrar a colcha: **um retalho por localidade**,
  com cor estável própria (`utils/colchaRetalhos.ts`), preenchimento e contorno
  na cor do retalho, e o escolhido em destaque. Os rótulos no mapa (marcadores
  HTML, sem `glyphs` nem rede) e os cartões da barra inferior mostram os três
  números do retalho: **área, contagem e valor**. O cartão «Todos os endereços»
  resume a colcha e o painel de informação passa a chamar-se *Colcha de
  Retalhos*, com a lista dos retalhos visíveis.
- A área é a **pegada desenhada** (nuvem convexa + 10 m, ou círculo de 12 m);
  com menos de 3 leituras o retalho é de contingência e leva `≈` — o ecrã e o
  laudo não apresentam uma estimativa como medição.
- **Laudo PNG**: título *Colcha de Retalhos*, cada retalho na cor do ecrã com
  nome e `área · itens · valor`, cartão «ÁREA DA COLCHA» (com `≈` quando há
  retalhos estimados), calor na mesma rampa azul→vermelho do mapa e uma lista
  dos retalhos ao pé da imagem (até 6, `+N outros`).
- **Correção do calor no zoom**: o layer tinha `maxzoom: 15` e
  `heatmap-opacity` 1→0 entre os zooms 14 e 15 — a mancha desaparecia no zoom
  de rua. Os parâmetros passaram a `utils/calorDoMapa.ts`: o calor desenha-se
  até ao zoom 22, a opacidade nunca chega a zero (0.6 aos 19) e o raio
  fecha-se com o zoom para a densidade continuar legível.
- Provas: `colchaRetalhos` (7), `calorDoMapa` (4), `colchaNoMapa` (3, cartões
  com área/contagem/valor e resumo da colcha) e a suíte do mapa
  (`mapaCalorSomenteLeitura`, `mapaSemPontoFalso`, `mapaFilialGuard`,
  `laudoEndereco`, `perimetroEndereco`) continua verde.

### Corrigido — um backup físico vazio já não esvazia a base local no arranque

- `verifyAndRestorePhysicalBackup()` lia o `local_assets_secure.dat`, fazia
  `clear()` na tabela e só depois `bulkAdd` do conteúdo. Com um `.dat` de zero
  linhas (ou sem uma lista JSON), a base local ficava vazia em silêncio e o
  histórico/ativos «desapareciam» sem erro.
- Passa a haver uma guarda antes de qualquer escrita: um backup vazio ou que não
  seja uma lista é ignorado, a base local mantém-se intacta e o restauro devolve
  `false` (o arranque segue para a importação manual). O restauro de um backup
  com ativos continua a substituir a base, como antes.
- A guarda cobre ainda os outros caminhos de restauro: o **pacote seguro do
  telemóvel** (`restoreSecurityExport`) deixa de limpar tabelas cujo snapshot
  vem com 0 registos (ficam em `preserved`) e recusa um pacote inteiramente
  vazio; a **conciliação por conta contábil** volta a agrupar pelos ativos como
  estão na base (`contacontabil`), em vez de mandar a base local inteira para
  «SEM CONTA» por ler só o alias `conta_contabil`; o ecrã «Restauro do Pacote de Backup» passa a listar as tabelas
  **preservadas** («Preservadas (vinham vazias no pacote): …») para um restauro
  parcial não parecer completo; o **backup físico em lista** do Gestor de Base passou a usar
  `substituirBaseLocalPorArray`, que recusa `[]` antes do `clear()`. A
  **importação de planilha** já recusava o ficheiro vazio (`importExcelBulkData`
  e `extrairDadosDaPlanilha`) e `injetarDadosEmLotes([])` não escreve nada —
  coberto por teste para não regredir.
- Os restantes ecrãs que ainda liam o alias `conta_contabil` diretamente
  foram auditados e os que tinham o mesmo defeito ficaram cobertos pela regra
  única `contaContabilDoAtivo` (`utils/contaContabil.ts`): a **Consulta**, cujo
  fallback lia a tabela `ativos` crua (a lista de contas do filtro ficava
  vazia), e a **impressão de ativos**, cujo laudo final sai do snapshot
  congelado da campanha — um JSON com o canónico e sem o alias, que imprimia
  «SEM CONTA» com a conta preenchida. A conciliação passou a usar a mesma
  função. Consulta (`consultationFilters`), Protheus, relatórios e ficha do
  ativo recebem os ativos já pelo caminho normalizado e não tinham o defeito.
- A conta contábil passou a ser normalizada no **ponto único de leitura das
  linhas da base local** (`toReactAsset`, em `localDbService`): o canónico
  `contacontabil` preenche o alias `conta_contabil`, e o mapeamento manual que
  o `App.tsx` repetia deu lugar a essa função — era ele que entregava a linha
  crua à conciliação. Um teste prova os quatro casos (só canónico, canónico a
  divergir do alias, canónico vazio/espaços/`NULL`, e linha sem conta).
- A **gravação dos snapshots de campanha** deixou de arquivar a linha crua e
  passou a gravar a conta pelos dois nomes: no modo local as linhas saem pelo
  caminho único de leitura (`toReactAsset`) e, nos dois modos, a regra
  `comContaContabilNormalizada` (`utils/contaContabil.ts`) preenche
  `contacontabil` e `conta_contabil` no `assets_data` (JSONB da nuvem e cópia
  local do laudo). Assim os laudos novos levam a conta no próprio documento e
  já não dependem do fallback da impressão para a mostrar. A identidade fiscal
  da linha (tenantid/filial como no Postgres, sem `unitid` legado) não é
  reescrita, e `NULL` literal continua a não ser conta.
- A mesma guarda cobre o restauro manual («Restaurar Backup»):
  `restoreInventory` recusa um pacote com `assets: []` antes de escrever a
  configuração e o blob cifrado, devolvendo `null` (o ecrã mostra «Erro na
  Restauração») e deixando a base local intacta.
- Coberto por testes que provam os dois lados: base preservada com `[]` e com
  JSON inválido, pacote vazio recusado no restauro manual, e restauro normal
  com ativos.

### Alterado — «Voltar» é só a seta, como nos apps de referência

- O botão de voltar repetia a função em texto («VOLTAR», «VOLTAR INVENTÁRIO»,
  «Voltar / Etiquetagem»…) e aparecia ao lado de outra seta igual no topo do
  ecrã. Passa a ser **um ícone só**, uma seta no sentido da navegação: é o
  padrão da Apple (HIG, *Toolbars*: «don't use a text label that says Back») e
  do Material 3 (*Top app bar*: leading back arrow), adotado também pelos
  guias de navegação móvel.
- Aplicado ao componente partilhado `BackButton` (usado em todo o app) e aos
  cabeçalhos que desenhavam o próprio botão (INVENTÁRIO, ETIQUETAGEM, FICHA DO
  ATIVO, CONCILIAÇÃO, CONTA EXPERT, histórico de cargas e gestor de base).
  O nome acessível continua em `aria-label`/`title` = «Voltar».

### Alterado — REGISTRO e SUBREG lado a lado no cartão do ativo

- O cartão mostrava só `REG:`. Passa a mostrar `REG: <registro>` e, quando
  existe, `SUBREG: <subreg>` indentado com uma seta de sub-nível — os dois são
  complementares e o sub-registro lê-se um nível abaixo do registro. O cartão
  de um item com `subreg` fica também recuado na lista, criando a indentação.

### Removido — seleção manual em lote no INVENTÁRIO

- O botão «Seleção manual» (marcar vários ativos à mão) e a barra de seleção
  foram eliminados: a conferência em lote já é automática (grupo por plaqueta
  / resultado da busca).

### Alterado — «PATRIMÔNIO» passa a «ETIQUETA»

- O rótulo do campo que identifica o bem (cartão, duplicado, não localizado,
  formulário de inclusão, etiquetagem, consulta e conciliação) passa a
  **ETIQUETA**, o nome que o auditor usa. «Patrimônio Líquido» (contas
  contábeis) e «Gestor de Patrimônio» (cargo) ficam como estão.

### Alterado — o cartão do ENDEREÇO FÍSICO mostra a descrição inteira, sem cortes

- O cartão desenhava o endereço inteiro numa só linha com `truncate`, por isso o
  corte caía no FIM — exactamente o nível que distingue as localidades. Numa
  filial com `151100 PRODUCAO - PV1 MILHO - ENVASAMENTO`,
  `… - PREPARACAO DE SEMENTES` e `… - ENVASAMENTO DE GRAOS`, o ecrã mostrava
  três cartões a ler «151100 PRODUCAO - PV1 MILHO - ENVAS…» e o auditor tinha de
  abrir às cegas e voltar atrás para descobrir qual era a dele.
- A descrição passa a ser **uma só**, tal como vem da base
  (`PRODUCAO - PV2 BATATA HEAD CONTROL PC21 - ENVASE CDC 70101`), num único
  bloco de texto com quebra automática: sem `truncate`, sem `line-clamp` e sem
  divisão em código, caminho e nível final. O nome acessível do cartão continua a
  ser o endereço completo.
- O botão «Nova Localidade» passa a ser redondo e só com o `+`: a pílula com
  texto tapava a ponta direita do cartão que passava por trás dela durante o
  scroll.
- *Testes:* `addressSelectorLabel` (3) — cada localidade completa no cartão,
  nenhum elemento com `line-clamp`/`truncate`, e um endereço longo que quebra em
  vez de ser cortado.

### Corrigido — o selo ✓ do ativo já processado mantém o tom da tag

- `services/tagService` gravava o fundo do selo ✓ (`softBg`) num tom claro fixo
  (`bg-red-50`, `bg-rose-50`, `bg-amber-50`, `bg-emerald-50`, `bg-violet-50`…)
  e o texto num tom escuro (`text-emerald-600`…): no tema escuro o bloco do
  ativo já processado ficava escuro sobre claro. O fundo passa ao PRÓPRIO tom da
  tag translúcido (`bg-red-500/10`, `bg-rose-500/10`, `bg-amber-400/15`,
  `bg-orange-500/10`, `bg-indigo-500/10`, `bg-fuchsia-500/10`,
  `bg-emerald-500/10`, `bg-slate-500/10`, `bg-violet-500/10`) — o mesmo sobre
  cartão claro ou escuro, sem colapsar as tags em quatro cores.
- O ✓ (`icon`) fica no mesmo matiz com variante escura
  (`text-emerald-700 dark:text-emerald-300`…), e `PENDENTE` usa o token de tinta
  (`text-ink-muted`). O tema escuro do app é a classe `body.theme-dark`, por isso
  `src/index.css` declara a variante: `@custom-variant dark (&:where(.theme-dark,
  .theme-dark *))` — sem ela `dark:` não existe e o ✓ não tinha como acompanhar
  o tema.
- O `temaEscuroPaletaFixa` ganha o teste do selo: um `softBg` que não seja o
  tom da tag translúcido, ou um ✓ sem variante escura (fora dos tokens de
  tinta), falha em qualquer componente.
- O `CHANGELOG.md` deixa de ser fonte do Tailwind (`@source not`): o build
  gerava regras mortas para as classes citadas no registo de alterações.

### Corrigido — selos de sincronização e bloco de adoção voltam aos tokens

- `AssetListItem` troca os fundos claros dos selos pelo token da mesma cor com
  opacidade: «Sincronizado» (`bg-emerald-50/60`→`bg-success/10`), espera de
  sessão (`bg-sky-50/60`→`bg-accent/10`), «Por subir» e «Pendente Nuvem»
  (`bg-amber-50/60`→`bg-warning/10`), «Falha de envio» e «Baixado»
  (`bg-red-50/60`→`bg-danger/10`) e o bloco de adoção
  (`bg-blue-50/70`→`bg-accent/10`). Texto e contornos acompanham os mesmos
  tokens.
- O mesmo fundo claro translúcido sai dos estados de seleção e de tabela em
  `UserManagement`, `NCMClassifierTable`, `ChartOfAccountsTable`,
  `AssetGroupsTable`, `AssetControlModule`, `GPSComplianceGuard`
  (`bg-emerald-50/50`, `bg-indigo-50/30`, `bg-blue-50/50`…).
- O guarda ganha o teste dos fundos claros translúcidos: `bg-<cor>-50/NN`
  passa a falhar em qualquer componente fora do documento impresso.

### Alterado — o guarda da paleta passa a ver os hexes do tema claro

- `temaEscuroPaletaFixa` só proibia classes fixas do Tailwind: os hexes
  (`text-[#1E293B]`, `bg-[#F1F5F9]`…) escapavam e foi por aí que o cartão do
  inventário voltou ao tema claro. Um segundo teste falha agora quando um destes
  hexes aparece dentro de `text-[#…]`/`bg-[#…]`/`border-[#…]`.
- Fora do alcance, por construção: desenho em canvas/SVG do mapa
  (`ctx.fillStyle`, `fill="#…"`), documento impresso, assinatura, papel do QR e
  os painéis de vidro escuros fixos (`bg-[#0F172A]`/`bg-[#1E293B]`), que não
  são a paleta clara.

### Corrigido — a paleta do tema escuro volta a valer no cartão do inventário

- `AssetListItem.tsx` ainda usava hexes fixos do tema claro
  (`text-[#1E293B]`, `text-[#475569]`, `bg-[#F1F5F9]`, `border-[#F1F5F9]`,
  `text-[#94A3B8]`, `border-[#CBD5E1]`): com «modo escuro» ligado o título e a
  descrição do ativo ficavam escuros sobre o cartão escuro (quase ilegíveis) e a
  pill «PATRIMÔNIO» continuava branca. Passam a `text-ink`, `text-ink-muted`,
  `bg-bg-main` e `border-border` — os mesmos tokens do resto dos ecrãs.
- O cabeçalho do `Inventory.tsx` (consulta por etiqueta, contador de conferidos,
  filtros e progresso) e o fundo do `AuditLogs.tsx` tinham a mesma paleta fixa:
  o campo de consulta ficava branco e o contador escuro sobre fundo escuro.
- `Dashboard.tsx` e `App.tsx` alinham os títulos secundários no `text-ink-muted`.

### Adicionado — recuperar o «local encontrado» a partir da trilha do aparelho

- `utils/recuperarLocalEncontrado` lê o registo de auditoria local
  (`db.audit_logs.new_data`/`old_data`/`delta`, escritos por
  `localDb.assets.update`) e devolve o ÚLTIMO local encontrado de cada ativo.
- `services/syncService.recuperarLocaisEncontradosDoHistorico` cruza essa trilha
  com a base do aparelho e grava com o mesmo mapeamento do lote: só quem ficou
  sem local, só o contrato da sessão, sem forçar o selo do envio, sem enviar
  nada, sem apagar nada.
- `components/SyncManager` ganha o botão «Recuperar local do histórico», que
  devolve o campo aos ativos que o perderam e diz quantos já tinham local e
  quantos não têm prova na trilha (só esses se refazem).
- `services/sqliteService.mapAssetToDexie` passa a gravar também os campos do
  aparelho que a carga apagava: a linha 1:1 da planilha (`_sourceRow`),
  `source_primarykey`/`source_row`/`import_batch`, `rad_recno`, `filial_raw`,
  `_unitid`, etiquetagem (`tag_atual`, `_plaquetado`), `status_auditoria`,
  `descricao`, `codigo_barra_coletado`, `LOCALIZACAO`/`CENTRO_CUSTO` e o carimbo
  da última recusa (`_syncFailAt`/`_syncFailReason`). A linha de fora que não
  declara um destes campos já não os apaga no aparelho.
- «Redefinir Acesso Local» já não apaga a trilha de auditoria
  (`localDb.auditLogs`), como o próprio diálogo prometia: era a única cópia do
  local encontrado de cada conferência. Só a configuração de unidades e a
  sessão persistida são limpas.
- Provas: `src/__tests__/recuperarLocalDoHistorico.test.ts` e
  `src/__tests__/trilhaSobreviveAoReset.test.ts`.

### Corrigido — «LOCAL ONDE FOI ENCONTRADO» apagado na carga da base

- `services/sqliteService.mapAssetToDexie` não gravava `_localMaster`: como o
  `bulkPut` do lote substitui o registo inteiro, qualquer carga (`pull`,
  restauro, `saveInventory`, lote) deixava TODOS os ativos conferidos sem o
  local encontrado — com o GPS e a conferência intactos (2.648 conferidos,
  nenhum local).
- A linha que chega SEM local (pull de uma base sem a coluna `local_master`,
  backup antigo) já não apaga o local gravado no aparelho; só um local
  preenchido o substitui (`filterCrossTenantWrites`).
- `utils/assetAddress.localDoLote` passa a ser a única regra do local a gravar
  no lote: local do inventário aberto → local enviado pelo chamador → local já
  gravado → endereço da base. A conciliação de contas reescrevia
  `_localMaster` com o `endereco` do ativo e esvaziava-o em massa
  (`App.bulkUpdateAssets`); a conferência por scanner e por lista passa a usar a
  mesma regra.
- Provas: `src/__tests__/localEncontradoNaCarga.test.ts`.

### Adicionado — diagnóstico do «zero» no Gestor de Sincronização

- `services/syncService.diagnosticarPendentes` lê o `local_assets` só para
  leitura e devolve a filial da sessão, as filiais dos pendentes (com o
  contrato de cada), quantos pendentes casam com a sessão pela regra do envio,
  quantos ficam de fora e quantos já estão `_is_synced != 0`. É assim que se vê
  se o «Ativos Pendentes: 0» vem da grafia da filial ou de os registos já
  estarem sincronizados (nada por enviar).
- `components/SyncManager` ganha o painel «Diagnóstico do contador», com a
  filial da sessão, as filiais por enviar e os selos «Casa»/«Não casa».
- Provas: `src/__tests__/diagnosticoPendentes.test.ts`.

### Corrigido — contador dos «Ativos Pendentes» com a regra do envio

- `services/syncService.getUnsyncedAssetsCount` compara a filial do registo
  com a da sessão por `filialMatchesSession` (`matchUnitKeys`), a mesma regra
  do ciclo de envio. Antes comparava as duas strings cruas: com a sessão em
  `010101 CICOPAL GO` e as linhas em `010101` (ou o inverso) o ecrã dizia
  «Ativos Pendentes: 0» e desactivava «Sincronizar Agora» com a fila cheia —
  o envio aceitava os mesmos registos e o operador concluía que estava tudo
  sincronizado.
- Provas: `src/__tests__/contadorPendentesFilial.test.ts`.

### Adicionado — «Ativos que ficam de fora» no Gestor de Sincronização

- `utils/reenvioLocais` ganha `listarForaDoReenvio` (chave + motivo +
  `_localMaster` de cada linha fora do reenvio), `ORDEM_DOS_MOTIVOS_FORA`,
  `ROTULO_DO_MOTIVO_FORA` e `LIMITE_ATIVOS_FORA`.
- `services/syncService.listarAtivosForaDoReenvio` lê o `local_assets` só para
  leitura (não marca, não apaga, não chama a fila) e classifica cada linha com
  `classificarReenvioLocal`, devolvendo a contagem por motivo e os primeiros
  por corrigir.
- `components/SyncManager` ganha o painel «Ver ativos que ficam de fora», com a
  chave, o motivo em português e o `_localMaster` de cada ativo.
- `App.tsx` deixa de bloquear `SYNC_MANAGER` em Base Local (`INTERNAL`): o
  ecrã abre também no modo offline, onde o painel é o que tem dados para ler.
- `screens/DatabaseManagerScreen` ganha o botão «ABRIR O GESTOR DE
  SINCRONIZAÇÃO» no cartão «Fila de Envio»: é a porta visível em Base Local
  (a topologia do PAINEL DE CONTROLE está congelada e o cartão flutuante só
  aparece com algo por enviar), ligado pelo `App` ao mesmo ecrã do `Detalhes`.
- Provas: `src/__tests__/ativosForaDoReenvio.test.ts`.

### Adicionado — diagnóstico dos locais que não sobem por falta de GPS ou status

- `utils/reenvioLocais` ganha `classificarReenvioLocal` (o motivo de cada
  linha: `semLocal`, `outro`, `semGps`, `semStatus` ou `entra`),
  `contarMotivosDoReenvio` e `ResumoDoReenvio`; `deveReenviarLocal` passa a
  ser essa classificação, com a mesma ordem de recusas.
- `services/syncService.prepararMarcacaoDoReenvio` faz **uma só passagem** de
  leitura: classifica cada linha, conta os motivos e separa as que têm de ser
  marcadas. A escrita é explícita no `reenviarLocaisEncontrados` (`bulkPut` das
  linhas que mudam), em vez de uma contagem escondida dentro de um predicado
  de `filter`.
- O feedback do reenvio diz os números dos bloqueados («3 sem GPS gravado e 1
  sem status inventariado»), para o operador saber o que tem de corrigir no
  campo em vez de só «continuam pendentes».
- A validação do GPS do reenvio passa a ser a do resto do app
  (`gpsCore.isValidCoordinate`): além de numérico, finito e diferente de
  `(0,0)`, rejeita coordenadas fora das faixas (latitude > 90 ou < -90,
  longitude > 180 ou < -180), que antes entravam e só eram recusadas no
  payload. Os extremos (90/180) continuam aceites.
- Provas: `src/__tests__/reenvioLocaisEncontrados.test.ts` (+13).

### Adicionado — reenvio único dos locais encontrados já guardados no aparelho

- `utils/reenvioLocais` passa a ser a regra do reenvio: entra só o ativo do
  contrato/filial da sessão com `_localMaster` preenchido, vivo neste aparelho
  e com chave; sem local não há nada a afirmar e não se inventa um. A filial é
  comparada com a mesma tolerância do envio (`matchUnitKeys`).
- `services/syncService.reenviarLocaisEncontrados` marca como pendente
  (`_is_synced = 0`, sem mexer em `_lastUpdated`) só esses ativos, chama a fila
  normal — que monta o payload com `local_master`, respeita conflito e recuo e
  volta a marcar como sincronizado cada registo aceite — e conta o que sobrou.
  Se a fila não chegar a tentar nada (portão fechado, offline, sem sessão na
  nuvem, importação em curso, tudo em recuo), a marcação é desfeita para não
  deixar o aparelho inteiro pintado de «Pendente Nuvem».
- `components/SyncManager` ganha o botão «Reenviar Locais Encontrados», com o
  resultado em números (subiram, continuam pendentes, voltaram a sincronizado).
- O reenvio passa a exigir, além do local encontrado, a **posição GPS**
  (`latitude`/`longitude` numéricos, finitos, não `(0,0)`) e um **status
  inventariado** reconhecido pelo app (`CONFERIDO`, `ADOTADO`, `RE_ADOTADO`,
  `ADOTADO EXTERNO`, `NOVO ITEM`, `ETIQUETADO`, e o que `statusDeConferencia`
  aceita). Sem GPS ou sem status inventariado o ativo fica no aparelho; um
  ativo de outro contrato/filial, apagado ou sem chave também não entra.
- Provas: `src/__tests__/reenvioLocaisEncontrados.test.ts`.

## [3.1.2] — 2026-12-05

### Corrigido — «LOCAL ONDE FOI ENCONTRADO» viaja com o ativo

- `utils/assetAddress` passa a ser a ponte `_localMaster` ↔ `local_master`:
  `assetLocalColumns` sobe o local encontrado no upsert (§ sem local devolve
  `{}`, e a coluna ausente do payload não apaga a da nuvem) e
  `localMasterDaNuvem` devolve-o à ficha no pull.
- `services/syncService` e `services/supabaseService` chamam a ponte no payload
  e em `mapCloudAssetRow`; sem ela o local do «de → para» ficava só no
  aparelho e reinstalar/sincronizar abria o ativo com o campo vazio — o
  «LOCAL ONDE FOI ENCONTRADO» mostrava «---» em tudo o que já tinha sido
  inventariado noutro endereço.
- `components/AssetDetail` deixa de mostrar «Novo Local (Inventariado)» quando
  o local encontrado é o próprio endereço da base (ou não existe): antes o
  valor caía para `endereco` e a ficha repetia o LOCAL DE ORIGEM como se o
  bem tivesse sido inventariado lá.
- `scripts/assets-local-encontrado.sql` cria a coluna `local_master` na tabela
  `assets` (idempotente, sem backfill — o local não se inventa a partir do
  `endereco`; o valor volta no próximo envio do aparelho que tem a leitura).
  Sem a coluna, o local encontrado continua a viver só no telemóvel e perde-se
  ao reinstalar.
- Provas: `src/__tests__/localEncontradoNaNuvem.test.ts`.

### Corrigido — o scanner não confirma ativo de outra campanha

- `components/Inventory`: antes de confirmar, o scanner compara o
  `currentCampaignId` do registo devolvido pelo Dexie com a campanha ativa.
  Um activo que existe na base mas é de **outra** campanha passa a ser tratado
  como «não encontrado para esta campanha» — a mesma regra da inclusão manual
  (`saveManualEntry`): não se confere, não se atualiza o estado e não se abre a
  ficha de confirmação; a recusa fica na Trilha como `DIVERGENCIA_CAMPANHA`
  (`local_assets`) e o ecrã mostra o aviso «Ativo de Outra Campanha».
- `currentCampaignId` entra nas dependências do `useCallback` do scanner —
  sem isso a leitura continuava a ver a campanha do primeiro render.
- Provas: `src/__tests__/inventoryScanConfirmation.test.tsx` (+2) — com a
  auto-confirmação ligada e desligada, o activo da outra campanha não é
  confirmado; a prova é a leitura de volta no Dexie (`_conferido: 0` e `status`
  inalterado), não o contrato do mock.

### Corrigido — a ficha do ativo abre com o histórico gravado como texto

- `utils/historicoDoAtivo` passa a ser a **única** regra do campo `_history`:
  lê a string JSON da coluna TEXT (SQLite/Postgres) como array de entradas,
  traduz a grafia da conferência de campo (`novo_status`/`obs`/`data`/`auditor`)
  e devolve `[]` para lixo (`[object Object]`, texto livre antigo), de modo
  que a ficha nunca chame `.slice().reverse()` numa string — era isso que
  derrubava a ficha («`ce._history.slice(...).reverse is not a function`») e
  registava `APP_CRASH` na Trilha.
- A gravação deixa de corromper a coluna: `sqliteService` grava o array em
  JSON (antes `String(array)` dava `[object Object]`) e a ficha acrescenta a
  entrada de auditoria ao fim do histórico lido, não aos caracteres da string.
- Provas: `src/__tests__/historicoDoAtivo.test.ts`.

### Corrigido — «Vibrar» vibra pelo Haptics nativo do APK

- `utils/scanFeedback`: no APK o toque passa a ir pelo Haptics **nativo**
  (`Haptics.vibrate` com a duração de cada passo), não pela
  `navigator.vibrate` primeiro. A WebView expõe a API da Web mas descarta a
  chamada sem um toque de confiança do utilizador — o operador aponta a câmara
  e não toca no ecrã —, por isso «Vibrar» ficava mudo com o modo gravado e o
  bip a funcionar. Os tempos são os mesmos dos dois caminhos (`100`, `25`,
  `[40, 70, 40]`), e um APK antigo sem o plugin cai no `impact` do Haptics e,
  por fim, na Vibration API.
- O manifesto do APK (workflow «Build Android APK») passa a declarar
  `android.permission.VIBRATE` — sem ela a WebView ignora a vibração em
  silêncio.
- Provas: `src/__tests__/scanFeedbackNativo.test.ts` (2) — no nativo o toque
  não passa pela API da Web, e um APK sem o plugin não fica mudo.

### Corrigido — a leitura do scanner deixa de varrer a tabela inteira

- `scanAsset` comparava a etiqueta em memória sobre `db.ativos.toArray()` (a
  tabela toda) e o fallback do `handleScan` repetia a varredura 2 a 4 vezes por
  etiqueta. O schema local passa à **v13** com `etiqueta`, `[etiqueta+filial]` e
  `[etiqueta+_unitid]` como índices nas duas tabelas de ativos (nenhuma chave
  primária muda e nenhum dado é reescrito) e a leitura passa a ser uma consulta
  de chave: `[etiqueta+filial]`/`[etiqueta+_unitid]`, `primarykey` e `etiqueta`,
  com **uma** varredura só como último recurso para etiquetas gravadas fora do
  índice (espaços/minúsculas antigas). A filial continua a ser comparada com a
  tolerância de `_`/espaço/caixa, e o padding de 6 zeros é mantido.
- A segunda consulta do `handleScan` (`assetRepository.findByEtiquetaInUnit`)
  saiu do caminho da leitura: procurava as mesmas tabelas e repetia a varredura
  que o `scanAsset` já cobre.

### Adicionado — o tempo entre a descodificação e a confirmação passa a ser medido

- O `Scanner` guarda, por leitura confirmada, o intervalo entre o código lido e
  o «Ativo Conferido com Sucesso» (`recordConfirmationLatency`, ring de 30
  amostras, só em memória). O painel do Gestor de Base e o texto exportado
  mostram a mediana — «Confirmação após descodificar: 42 ms · n=5», ou «sem
  amostra» —, e uma leitura descartada ou recusada não entra. É este número
  que mede o ganho dos índices da v13 em campo (protocolo em
  `docs/TELA_INVENTARIO.md`, captura 2b).
- O total é desdobrado nas quatro fases onde é gasto — leitura (`scanAsset`),
  gravação (`update` dos espelhos), auditoria (`auditLogs.add`) e callback
  (`onUpdateAsset`) —, cada uma com mediana e `n` no painel e no export
  (`recordConfirmationPhase`, captura 2c). É este desdobramento, lido no
  aparelho, que escolhe a próxima optimização em vez de a inferir.
- Total e fases são fechados **juntos**: a medição abre na descodificação e só
  as cinco amostras são gravadas quando o `handleScan` devolve `true`
  (gravação confirmada). Uma leitura descartada, recusada ou resolvida sem
  gravação não deixa nenhuma amostra, e uma repetição de gravação não abre
  medição — o `n` do total e o de cada fase são sempre iguais e as medianas
  comparam a mesma população (antes, uma leitura divergente podia entrar no
  total sem entrar em fase nenhuma).

### Alterado — a confirmação da leitura aparece dentro do leitor

- O `Scanner` recebe `scanConfirmation` e mostra a confirmação da gravação
  (conferido, baixado, divergente) dentro do ecrã cheio, em vez de a faixa ficar
  na página por baixo do portal: o operador não a via enquanto a câmara estava
  aberta. Fechado o leitor, a faixa da página volta a ser a única.

### Alterado — o `thermalStatus` passa a ler-se na faixa de telemetria

- A faixa de telemetria do inventário (a do *bypass* de homologação) passa a
  mostrar o estado térmico a seguir à bateria —
  `[ Telemetria: 35°C (simulada) | Bat: 98% | Térmico: none ]` — em vez de
  obrigar a `chrome://inspect` num portátil com USB. Sem `thermalStatus` na
  leitura da ponte, mostra `—` (dado em falta, nunca inventado), e o § 4 do
  `docs/PROTOCOLO_CAPTURA_7A.md` deixa de dizer que a UI não o mostra.

### Documentado — o protocolo da captura 7a, escrito antes de ir a campo

- `docs/PROTOCOLO_CAPTURA_7A.md` fixa a recolha de campo da 7a: as sessões a
  correr (frio, quente, recuperação, ambiente quente), os campos por amostra
  (temperatura da bateria, `thermalStatus`, bateria %, modelo, momento),
  a cadência mínima (8 amostras por sessão, e sempre nas transições) e os
  doze descartes de plausibilidade (`source` = `unavailable`, `temp` fora de
  0–120 °C, carregamento, lanterna, sensor preso, salto acima de 8 °C, sessão
  com mais de 20 % `unavailable`, …).
- A regra do limiar fica escrita **antes** dos dados, para não ser escolhida à
  medida do que aparecer: `T_onset` = primeira amostra que deixa `none`,
  `T_lento` = primeira amostra marcada «lento», `P` = o menor entre as sessões
  válidas, `BLOCK = floor(P − 4)` (3 °C de folga + 1 °C de ruído) e
  `UNBLOCK = BLOCK − 3`, com teto de 48 °C, piso de 40 °C e uma evidência
  mínima de 3 sessões válidas (`P` em ≥ 2) para mexer nas constantes em
  `src/hooks/useThermalBudget.ts`. Sem esse mínimo, o limiar não muda.
- O documento diz também o que **não** sai desta captura: o degrau de fps
  (7b), que depende da mediana do orçamento térmico, e a validade da bateria
  como proxy da junção do SoC.

### Corrigido — a temperatura dos 48 °C passa a ser medida, e a simulada diz que é simulada

- **A ponte `window.ThermalModule` nunca existiu.** O `telemetryService`
  procurava-a, nada a definia e o repositório não versiona um projecto `android/`
  (o APK nasce com `npx cap add android`, casco vazio). Em todo o aparelho
  `getDeviceMetrics` caía no fallback: 35–42 °C simulados. Consequências reais:
  a regra dos 48 °C nunca disparava, o cartão «Resfriamento Necessário» nunca
  aparecia, a captura 7a nunca recolhia amostra — e o `logTelemetry` gravava
  esse número inventado em `log_inventario_termico` como se fosse medição de
  campo.
- `android-overlay/MainActivity.java`: casco Android com
  `addJavascriptInterface(…, "ThermalModule")` a devolver JSON — `temp` da
  bateria (`BatteryManager.EXTRA_TEMPERATURE`, décimos de °C), `battery` e
  `thermalStatus` (`PowerManager.getCurrentThermalStatus()`, API 29+). Sem
  leitura do sensor devolve `temp: null` e `source: "unavailable"` em vez de
  inventar. O build do APK copia-o por cima do `MainActivity` gerado (com o
  pacote lido do próprio ficheiro) e falha se a ponte não ficar lá.
- `DeviceMetrics` ganha `source: 'device' | 'simulated'` e `thermalStatus`.
  `useThermalBudget` recebe `measured`: temperatura simulada não bloqueia
  leituras nem entra no orçamento térmico, e `logTelemetry` não escreve no log
  da nuvem sem `source === 'device'`. A faixa de homologação mostra «(simulada)»
  quando o número não é medido; o rótulo «CPC 27» que sobrava em
  `useDeviceMetrics` foi corrigido para «regra térmica».
- O que só um aparelho valida (pendente): o APK compilar com a classe (precisa
  de um build `/apk`), o modelo em uso expor `EXTRA_TEMPERATURE`, se a
  temperatura da bateria chega aos 48 °C em armazém quente (o sensor é a
  bateria, não a junção do SoC — o limiar pode precisar de outro número vindo
  dos dados) e se o `thermalStatus` acompanha o throttling observado.
- Provas: `src/__tests__/telemetriaFonte.test.ts` (7) e
  `src/__tests__/moduloTermicoNativo.test.ts` (6), mais o caso «temperatura
  simulada não bloqueia nem grava amostra» em
  `inventarioOrcamentoTermico.test.tsx`.

### Corrigido — o rótulo «CPC 27» saiu da regra térmica

- A regra que bloqueia as leituras acima de 48 °C chamava-se «CPC 27» nos
  comentários e na documentação, o que é falso: **CPC 27 / NBC TG 27 (IAS 16)
  é a norma do ativo imobilizado** — depreciação, reavaliação, divulgação —, e
  o *impairment* é o CPC 01. No repositório o CPC 27 vive onde é contabilidade:
  `depreciationService`, `createCampaignSnapshot` (laudo imutável), `AssetLedger`
  e o laudo impresso. A regra dos 48 °C passa a ser «regra térmica» — é limite
  de hardware, não regra contábil.
- `resetThermalBudget` com o relógio **a andar** (reset da sessão a meio de uma
  medição) recomeça o episódio agora em vez de parar o relógio: parar calava a
  medição até uma mudança de leitor, standby ou bloqueio. Provado em dois testes
  novos.

### Adicionado — orçamento térmico medido antes do degrau (captura 7a)

- `utils/thermalBudget`: `startThermalClock` / `pauseThermalClock` contam só o
  tempo com a câmara a correr — standby, pausa e bloqueio são tempo fora — e
  `recordThermalBlock` dá **uma amostra por episódio** de 48 °C (o poller de 5 s
  volta a ver 49 °C e não conta duas vezes), ignorando episódios abaixo de 1 s
  (leitor aberto já em bloqueio). Anel de 10 amostras em memória; `medianOf`
  (partilhada com a mediana até ler) é a mediana que vai decidir o degrau de fps.
- `hooks/useThermalBudget`: a regra térmica (bloqueia > 48 °C, liberta < 45 °C)
  e o relógio passam a viver juntos, alimentados pelos três sinais que o ecrã já
  tem (`tempC: deviceMetrics.temp`, `scannerOpen: isScannerOpen`,
  `paused: isScannerPaused`) — a regra que pára as leituras e a medição que
  decide o degrau não podem divergir. O relógio anda só com o leitor a correr.
- Painel e export do diagnóstico mostram «Leitor até 48 °C: … (n=…)». `medianOf`
  saiu para `utils/median.ts` para o reset da sessão poder repor o orçamento
  térmico: `resetScanDiagnostics()` limpa o anel e o relógio, e tanto o arranque
  do inventário como o «Limpar» do painel passam por ele (um reset, não dois).
  Nada em storage.
- Provas: `src/__tests__/thermalBudget.test.ts` (11) — escritas antes da
  implementação, falharam por o módulo não existir; `inventarioOrcamentoTermico.test.tsx`
  (3) prova a ligação com um palco mínimo (standby não conta, um episódio = uma
  amostra, abaixo de 45 °C recomeça); `inventarioOrcamentoTermicoFonte.test.ts`
  (3) fecha a costura no `Inventory` e o reset único.

### Adicionado — feedback distinto para «sem recorte»

- `utils/scanFeedback`: `playScanFeedback` recebe o desfecho (`'read'`,
  `'decodeFailed'`, `'noRegion'`). «Lido» mantém o bip de 880 Hz e a vibração de
  100 ms; «não descodificou» dá um toque curto e agudo (25 ms); «sem recorte» dá
  três toques graves (`[40, 70, 40]`) — o gesto é parar de insistir, não
  aproximar. O modo «Silencioso» continua a calar tudo e a economia de bateria
  encurta o padrão para metade.
- `Scanner`: o estímulo segue o motivo e não o quadro — só ao segundo quadro
  **seguido** com o mesmo motivo (o primeiro quadro do arranque ainda não tem
  recorte e não apita) e nunca duas vezes em menos de 2,5 s. Uma série longa
  avisa uma vez; mudar de motivo volta a avisar. `regionTooSmall` fica sem
  estímulo próprio (continua no rodapé).
- Provas: `src/__tests__/scanFeedbackPadroes.test.ts` (5) e
  `src/__tests__/scannerFeedbackFalha.test.tsx` (6) — escritos antes da
  implementação, 7 falhas por a API não existir.

### Adicionado — as recuperações do arranque no painel

- `utils/scanDiagnostics`: `recordCameraRescan()` / `cameraRescanCount()` e
  `recordManualCameraRetry()` / `manualCameraRetryCount()` — contadores **da
  sessão** das duas recuperações do arranque que faltavam (limpos com o ring).
- `Scanner`: a retomada automática do A9 conta quando chega a arrancar — não
  quando é agendada, e não se for cancelada por pausa, segundo plano ou
  inatividade —, e o «Tentar Novamente» conta no contador dos toques manuais,
  separado das retomadas.
- Painel do Gestor de Base: «Arranque da câmara: N retomadas automáticas (A9) ·
  M «Tentar Novamente»», com a mesma linha no texto exportado. Antes o painel
  contava uma de três recuperações — podia dizer «Rearmes: 0» sobre um ecrã onde
  o operador já tinha tocado três vezes no botão.
- Provas: `src/__tests__/scanDiagnosticsArranque.test.ts` (6),
  `src/__tests__/scanDiagnosticsPainelArranque.test.tsx` (6) e
  `src/__tests__/scannerArranqueContado.test.tsx` (3) — escritos antes da
  implementação, 15 falhas por a API não existir.

### Corrigido — «Lido!» só quando a gravação acontece de facto

- `Scanner` + `Inventory`: uma promessa resolvida não é uma gravação. O
  `handleScan` devolve cedo — sem gravar e sem erro — na janela de guarda de 2 s,
  no cooldown, no standby térmico e com um modal aberto; o leitor apitava,
  piscava e mostrava «Lido!» sobre um registo que nunca entrou na base. O
  `onScan` passa a devolver **`false`** quando descarta a leitura, e o leitor só
  confirma quando o valor não é `false` — na leitura directa e em «Repetir
  gravação». Numa repetição descartada o texto fica retido e o aviso diz «não
  chegou a ser tentada».
- A invalidação por contexto do texto retido passou a ter **uma regra só**
  (`retainedForContext`): o efeito, a repetição e o botão deixaram de repetir a
  comparação cada um à sua maneira.
- A mesma regra chegou às restantes saídas do `handleScan`: a **ficha de
  confirmação** (auto-confirmação desligada) e o **ativo divergente** também
  liam o código sem gravar nada e confirmavam na mesma. Passam a devolver
  `false`, como o descarte: sem som, sem flash verde e sem «Lido!». Nessas duas
  o passo que falta é dito pela ficha ou pela resolução, que abrem por cima do
  leitor e o pausam — um aviso do próprio leitor nasceria debaixo do modal.
  Rejeitar continua a ser o cartão de aviso.
- Provas: `src/__tests__/scannerRepetirGravacao.test.tsx` — a repetição
  descartada não mostra «Lido!» nem apita, mantém o texto e só confirma na
  tentativa seguinte; uma leitura descartada também não confirma.

### Adicionado — repetir a gravação sem re-apontar

- `Scanner`: uma leitura descodificada que o banco recusou fica **retida em
  memória** (nunca em storage) e o cartão «Código lido — NÃO gravado» passa a
  oferecer **«Repetir gravação»**. A repetição chama o mesmo `onScan`, sem passar
  pela câmara, e só confirma (som, flash e «Lido!») se o banco aceitar; outra
  recusa mantém o texto retido para uma nova tentativa.
- O texto retido morre com o leitor — é estado do componente, não sobrevive a
  fechar e reabrir — e morre quando o contexto de gravação muda: o `Inventory`
  passa `scanContext` (`unidade|local`), porque repetir noutro contexto gravaria
  o item no inventário errado.
- Provas: `src/__tests__/scannerRepetirGravacao.test.tsx` — repetir grava o mesmo
  texto e mostra «Lido!»; fechar e reabrir não deixa nada pendente; mudar de
  unidade faz a oferta desaparecer; uma repetição falhada mantém o texto.

### Corrigido — o leitor fica aberto quando a câmara é listada

- `Scanner`: a lista de câmaras do `Html5Qrcode.getCameras()` deixou de fazer
  parte da identidade de `startScanner`. Estava em estado e nas dependências do
  arranque, por isso o efeito que abre a câmara desmontava-a assim que a
  enumeração chegava — e o rearranque devolvia cedo, com a instância anterior
  ainda a fechar. O vídeo morria sem erro e o leitor ficava parado em «Scanner
  paused»: o defeito que a captura 6 encontrou e contornou ao usar `facingMode`.
- O arranque espera por uma paragem em curso (`stopPromiseRef`) antes de decidir
  se a câmara já está viva; uma segunda paragem recebe a promessa da primeira.
- A troca de câmara reinicia o leitor de forma explícita (fecha e abre), em vez
  de depender da mudança de estado do índice.
- Provas: `src/__tests__/scannerCamaraListada.test.tsx` — a câmara listada abre
  e fica aberta (um arranque, zero paragens ao longo de 5 s) e trocar de câmara
  faz uma paragem e um arranque com a câmara seguinte.

### Adicionado — a leitura real, provada com câmara sintética

- `tests/e2e/provaLeitura.spec.ts` (novo): o Playwright alimenta o leitor com um
  `MediaStream` que sai de um `<canvas>` com um QR de texto conhecido e exige que
  o caminho real (html5-qrcode + ZXing) devolva esse texto. É a primeira prova de
  que o pipeline **descodifica**: todos os outros testes usam o leitor simulado.
- `prova-leitura.html` + `src/__prova__/provaLeitura.tsx` (novo): harness que
  monta o `Scanner` sem login nem base e troca `getUserMedia`/`enumerateDevices`
  pelo feed sintético. Só entra no build com `VITE_PROVA_LEITURA=1` — o artefacto
  normal não leva página de teste.
- O harness lista **duas câmaras sintéticas** e a spec exige que «Trocar Câmera»
  apareça (só existe com 2+) antes de esperar a leitura: o E2E passa a atravessar
  o arranque por `deviceId` que a captura 6b corrigiu, em vez do `facingMode`
  usado para contornar o defeito.
- CI: o job de E2E constrói com essa flag e corre a spec.
- A página mostra o diagnóstico exportado (captura 4), para a prova atravessar o
  mesmo módulo que o painel lê.
- Limites: só Chromium (`canvas.captureStream()`) e não substitui a prova num
  aparelho — prova que o pipeline descodifica, não que lê numa etiqueta suja.

### Adicionado — o diagnóstico sai do telemóvel como texto

- `utils/scanDiagnosticsExport`: `readScanDiagnosticsSnapshot()`,
  `formatScanDiagnosticsExport()` / `buildScanDiagnosticsExport()` e
  `copyScanDiagnosticsToClipboard()` — o mesmo agregado do painel, o par de
  rearmes com o limiar e a mediana até ler, numa linha por facto.
- Painel do Gestor de Base: botão «COPIAR DIAGNÓSTICO» que lê o ring no momento
  do clique e mostra o texto por baixo; com a cópia recusada diz «NÃO COPIÁVEL»
  e o texto fica seleccionável.
- Sem código lido, sem dados do ativo, sem storage e sem rede: o relatório pode
  ir por mensagem.
- `docs/TELA_INVENTARIO.md` § 3.2 documenta o formato e o caso da cópia recusada.
- Provas: 6 testes no formato (linhas por motivo, rearmes com limiar, mediana com
  `n`, sessão vazia, nenhum dado do ativo, determinismo, reset) e 4 no painel
  (copia o texto completo, sem clipboard mostra-o, escrita recusada não se
  anuncia como copiada, lê o ring no clique e não no arranque).

### Adicionado — o tempo até ler entra no diagnóstico

- `utils/scanDiagnostics`: `recordReadLatency()` / `readLatencySamples()` /
  `readLatencyMedian()` — últimas 30 esperas (ms) por leitura confirmada,
  limpas pelo `resetScanDiagnostics()`. Sem o texto lido, sem storage.
- `Scanner`: o relógio abre no primeiro quadro com recorte válido que o ZXing
  não descodificou e fecha na leitura seguinte. `regionTooSmall`/`noRegion` não
  o abrem, e um rearme reinicia-o (o arranque da câmara não é demora do
  operador).
- Painel do Gestor de Base: «Mediana até ler: N ms · n=M», ou «sem amostra» —
  separa «demorou mas leu» de «não lê».
- `docs/TELA_INVENTARIO.md` § 3.2 documenta a medida e as suas exclusões.
- Provas: 6 testes no módulo (mediana, par/ímpar, teto de amostras, cópia
  defensiva, reset), 5 no Scanner (só `decodeFailed` abre o relógio, mede do
  primeiro, cada leitura fecha a sua, `regionTooSmall` fora, reset limpa) e 2 no
  painel (mediana e «sem amostra»).

### Adicionado — o rearme passa a ter veredicto

- `utils/scanDiagnostics`: `recordNoRegionRearmResolved()` e
  `noRegionRearmResolvedCount()` — dos rearmes da sessão, quantos foram seguidos
  de leitura. Limpo pelo `resetScanDiagnostics()`, como o ring e o total.
- `Scanner`: o rearme deixa um veredicto pendente; a primeira leitura a seguir
  fecha-o. Mais quadros sem recorte **não** fecham — continuar sem ler não é
  resolver.
- Painel do Gestor de Base: «Rearmes por falta de recorte: N (resolveram: M)»,
  o par que decide se o A9b continua a existir ou se o limiar sobe.
- `docs/TELA_INVENTARIO.md` § 3.2 documenta o par e o que cada resultado significa.
- Provas: 6 testes novos — 2 no módulo (total e resolvidos independentes, reset
  zera ambos), 3 no Scanner (rearme seguido de leitura resolve; rearme seguido
  de mais quadros sem recorte não resolve; leitura sem rearme não conta) e 1 no
  painel (mostra o par).

### Alterado — o limiar do A9b num sítio só

- `NO_REGION_REARM_THRESHOLD` deixou de ser uma constante privada do `Scanner` e
  passou para `utils/scanDiagnostics`, onde o painel também a pode ler: afinar o
  limiar passa a mudar o comportamento e o texto do painel ao mesmo tempo.
- Painel do Gestor de Base: «dispara ao N.º quadro seguido sem recorte» interpola
  a constante — o «3.º» escrito à mão podia divergir na primeira afinação.
- `docs/TELA_INVENTARIO.md` § 3.2 diz de onde vem o número.
- Provas: `scanDiagnosticsRearme` (o limiar é exportado do diagnóstico),
  `scanDiagnosticsPainel` (o texto interpola a constante) e
  `gestorPainelDiagnostico` (gate de fonte: o painel não escreve o número à mão
  e o Scanner não redeclara o limiar).

### Adicionado — contador de rearmes por falta de recorte

- `utils/scanDiagnostics`: `recordNoRegionRearm()` e `noRegionRearmCount()` —
  contador **da sessão** dos rearmes do A9b, limpo pelo `resetScanDiagnostics()`
  (o mesmo que limpa o ring, no arranque da sessão de inventário).
- `Scanner`: cada rearme por `noRegion` incrementa o contador antes de rearmar.
- Painel do Gestor de Base (A1b): mostra «Rearmes por falta de recorte: N ·
  dispara ao 3.º quadro seguido sem recorte», para o limiar de 3 deixar de ser
  uma escolha sem dados. O «Limpar» do painel repõe o contador.
- `docs/TELA_INVENTARIO.md` § 3.2 documenta o contador.
- Provas: `scanDiagnosticsRearme` (3: conta cada rearme, reset volta a zero, não
  mexe no ring), mais 2 no painel (mostra o contador, «Limpar» repõe) e 1 no
  Scanner (o rearme do A9b incrementa-o).

### Alterado — o Scanner rearma a câmara quando não há recorte (A9b)

- `Scanner`: três quadros **seguidos** sem recorte (`noRegion`) rearmam a câmara
  uma vez. Recorte ausente não é enquadramento — o ZXing não recebe imagem e
  apontar melhor não resolve —, por isso é o único motivo de diagnóstico que
  desencadeia acção.
- O rearme é   **de série, não de ciclo**: seis quadros seguidos continuam a valer
  um só reinício, e uma leitura confirmada repõe a contagem para que uma série
  nova possa voltar a rearmar. Pausa, segundo plano e inatividade não consomem o
  rearme.
- `decodeFailed` e `regionTooSmall` continuam a **não** reiniciar nada: têm
  recorte, e o problema é do operador. A regra do A9 fica intacta.
- `docs/TELA_INVENTARIO.md` § 3.2 passa a listar **duas** recuperações
  automáticas: a de arranque (A9) e a de `noRegion` (A9b).
- Provas: `scannerRearmeSemRecorte` (5: dois quadros não reiniciam, três
  reiniciam uma vez, série longa sem ciclo, leitura pelo meio repõe a contagem,
  série nova volta a rearmar).

### Adicionado — o diagnóstico de leitura agregado no Gestor de Base

- **Gestor de Base** (`DatabaseManagerScreen`): painel «Diagnóstico de Leitura
  (Scanner)» com as últimas 30 tentativas da sessão agregadas por motivo
  (contagem e fatia), a última tentativa e os botões «Atualizar» e «Limpar».
- `utils/scanDiagnosticsReport`: `summarizeScanAttempts` e
  `formatScanDiagnosticsReport` são a única contagem — ordem fixa dos motivos,
  percentagem inteira — e o painel só mostra. Nada em storage, nada para a rede.
- `components/ScanDiagnosticsPanel`: lê o ring em `recentScanAttempts()`, por isso
  o reset de sessão (A2) também esvazia o painel.
- `docs/TELA_INVENTARIO.md` § 3.2 documenta o painel.
- Provas: `scanDiagnosticsRelatorio` (6), `scanDiagnosticsPainel` (5) e
  `gestorPainelDiagnostico` (2 de fonte: painel montado no Gestor, sem storage
  próprio).

### Adicionado — o diagnóstico de leitura passa a dizer porquê

- `Scanner`: o rodapé do leitor mostra a última tentativa e o perfil
  (`Última tentativa: Região pequena (40×20 px) · saver 8 fps`). O ring do A3
  (`recentScanAttempts`) deixou de existir só para os testes: a linha lê o ring
  ao montar e é atualizada a cada tentativa — sem painel, sem `console` e sem
  storage (o texto lido continua a não entrar).
- `utils/scanDiagnostics`: `describeScanAttempt` é a única tradução dos motivos
  (`decoded` → «Lido, não gravado», `noRegion` → «Sem recorte»,
  `regionTooSmall` → «Região pequena (W×H px)», `decodeFailed` → «Não
  descodificou»), para a linha do leitor e um futuro painel dizerem o mesmo.
- `Inventory`: o ring é **da sessão** — `resetScanDiagnostics()` corre ao montar
  o inventário (A2), para a linha não mostrar um motivo do local anterior.
  Fechar e abrir a câmara dentro da sessão não limpa nada.
- `docs/TELA_INVENTARIO.md` § 3.2 documenta o leitor e o reset de sessão; falha
  de descodificação continua a não reiniciar a câmara.
- Provas: `scannerLeitorDiagnostico` (7), `scanDiagnosticsDescricao` (6) e
  `inventarioSessaoDiagnostico` (3 de fonte: reset no arranque da sessão, sem
  reset no Scanner, Scanner a ler o ring).

### Corrigido — o Scanner retoma a câmara sozinho depois de uma falha

- `Scanner`: uma falha de arranque da câmara (fonte ocupada por outra app, track
  reclamado pelo sistema, WebView a voltar do segundo plano) deixava o ecrã num
  erro que só o botão «Tentar Novamente» resolvia — em campo o operador ficava
  sem leitor até reparar no aviso, e o inventário parava. O arranque passa a ser
  retomado automaticamente, com teto de 3 tentativas e 1,5 s entre elas.
- A instância que falhou é libertada antes da nova tentativa: `scannerRef`
  continuava a apontar para ela, e a guarda de arranque (`scannerRef.current &&
  currentModeRef === mode`) devolvia cedo — a retomada nunca chegava a correr.
- Erros **permanentes** não gastam o orçamento: permissão negada, aparelho sem
  câmara, contexto inseguro (HTTP), API ausente e falha de enumeração ficam com
  o erro real e o botão «Tentar Novamente» — que repõe o orçamento a zero.
- A tentativa só é contada quando a retomada **chega a arrancar**: pausa,
  segundo plano e inatividade cancelam a retomada sem consumir orçamento (antes
  o contador subia ao agendar).
- `docs/TELA_INVENTARIO.md` § 3.2 documenta a regra e fixa que falha de
  descodificação (`noRegion`/`regionTooSmall`/`decodeFailed`, item A3) é **só
  diagnóstico** — não reinicia câmara nem rearma a leitura.
- Provas: `scannerRescanAposFalha` (5: retoma sozinho e limpa o aviso, teto de
  tentativas sem ciclo, erro permanente de ambiente não insiste, botão manual
  repõe o orçamento, permissão negada não insiste).

### Corrigido — a tag das saídas e a unidade da App

- `Signature` (termo de aceite) passa a ler a tag por `tagParaSaida`; era o
  último PDF que lia `TAG_INVENTARIO` cru. O `Dashboard` usa a mesma regra
  também nos contadores por tag.
- `App`: a lista de unidades usa `getAssetUnit` e a pertença da unidade virou o
  predicado testado `pertenceAUnidade` (`utils/schema`), assente em
  filial/`_unitid` — nunca no `tenantid`. `getAssetUnit` passa também a ler
  `_unitid`/`unit_id`.
- Provas: `pertenceAUnidade` (6: filial, `_unitid`, grafias UNIDADE,
  contrato ≠ unidade, outra filial, alvo vazio) e `tagNasSaidas` (3 de fonte:
  termo, BOOK/impressão e exportações).

### Corrigido — o `tenantid` deixa de ser usado como unidade

- `App` — `filteredAssetsByUnit` deixa de casar o `tenantid` do ativo com a
  unidade selecionada (a lista fica só com `filial`/`_unitid`);
  `availableUnits` deixa de propor o `tenantid` quando o ativo não tem
  `_unitid` e usa a filial.
- `Dashboard` — o rótulo da unidade deixa de cair no `tenantid` do perfil.
- `utils/unitScope` — a trava do auditor sem `units` deixa de usar o contrato
  como chave de unidade: o comportamento (preso ao contrato) mantém-se, mas
  uma filial com o nome do contrato já não libera o perfil.
- Provas: `unitScope` (3 casos: sem units, preso ao contrato e filial com o
  nome do contrato) e `unidadeNaoEhTenant` (fontes de App, ficha, Dashboard e
  unitScope).

### Corrigido — foto do ativo na ficha e estado de adoção externa

- `AssetDetail`: o bloco **Evidência Fotográfica** passa a ter um botão
  explícito «Adicionar foto»/«Trocar foto» — visível também na ficha aberta
  em modo consulta, onde só existia o ícone de câmara de 32 px (escondido no
  modo leitura) e a promessa «Capture uma agora»; a foto gravada abre em ecrã
  inteiro ao toque (antes a miniatura não tinha ação).
- `tagService`: `ADOTADO EXTERNO` deixa de ser atribuído e de ser preservado
  quando o ativo foi encontrado no **mesmo endereço da base**
  (`_localMaster` = `endereco`). A adoção externa pressupõe um «de → para»;
  no próprio endereço a regra normal decide (CONFERIDO/PENDENTE).
- `AssetDetail` passa a receber a **unidade em auditoria** (prop `unit`, a
  `selectedUnit` do `App`) em vez de entregar o `tenantid` do contrato ao
  `determineAssetTag` — comparar contrato × filial marcava qualquer ativo
  como `ADOTADO EXTERNO`. Sem a prop, vale a filial do próprio registo.
- Ao «Salvar e Conferir» a ficha **grava** `TAG_INVENTARIO` (antes só mudava o
  ecrã); a exportação (`App`/`Dashboard`), o BOOK PDF (`reportGenerator`) e a
  impressão (`AssetPrintView`) leem a tag por `tagParaSaida`, que corrige o
  legado `ADOTADO EXTERNO` no próprio endereço da base.
- Provas: `tagService` (7: mesma empresa/endereço, outra filial no mesmo
  endereço, outra filial noutro endereço, preservação da tag gravada,
  `tagParaSaida` no endereço da base, noutro endereço e tags gravadas) e
  `assetDetailFoto` (4: foto em ecrã inteiro, «Adicionar foto» em consulta,
  unidade em vez de tenant com tag gravada, mesma filial noutro local).

### Testado — a guarda do selo na confirmação da troca de modo

- `guardaSeloTrocaModo` (2 testes): a confirmação de «Trocar para Base
  Oficial?» reavalia o selo dentro do `onConfirm`, antes de gravar o modo —
  com o aparelho blindado avisa e não troca. Controle negativo feito à mão:
  sem a guarda, os dois testes falham.

### Adicionado — APK por etiqueta nos PRs de navegação

- A etiqueta `apk` num pull request dispara o mesmo build do `/apk` (HEAD
  do PR, permissão validada, resposta no PR, artefato por 7 dias). PR que
  toca menus/mapa: etiquetar e validar no aparelho ANTES do merge.
  Documentado em GOVERNANCA §9.1 (quarto gesto).

### Adicionado — topologia do PAINEL DE CONTROLE congelada na governança

- `topologiaPainelCongelada` (2 testes): o overlay contém **exatamente**
estes botões — 15 na vista completa, 2 na do auditor. A decisão de produto
(o que vive onde) vira portão automático no CI; controle negativo com
botão intruso feito à mão antes do PR.

### Adicionado — guia «onde fica cada coisa» no PAINEL DE CONTROLE

- Mini-mapa de 6 linhas no topo do overlay (Gestor → secção Base;
  Filiais/Cargas/Licenças → Base; Campos/QR → Configuração; Usuários →
  Acessos; Mapa → hub Auditoria Inteligente; Conciliação/Assinatura → hub).
  Só diz o sítio, sem botões nem navegação; só na vista completa (admin).
- Provas: `guiaOndeFica` (2: guia no overlay com os 6 destinos e sem botões;
  auditor não vê o guia).

### Adicionado — guarda de filial no destino do MAPA DE CALOR

- Sem `filial` — ou com filial fora de `filiaisConhecidas`
  (`inventory.companies`) — o mapa mostra o aviso (**Mapa sem filial** ou
  **Filial desconhecida**) com **Voltar ao contrato** em vez de abrir vazio
  em silêncio; o MapLibre nem inicializa. Lista vazia não bloqueia (base
  ainda a carregar). O `App` passa sempre a unidade ativa mais as conhecidas.
- Provas: `mapaFilialGuard` (6: sem filial há aviso e o mapa nem constrói;
  com filial abre normal; desconhecida tem aviso próprio; lista vazia não
  bloqueia; `#/map` move o estado para a tela guardada; App passa unidade
  ativa e conhecidas).

### Adicionado — modo só leitura do MAPA DE CALOR

- O mapa aberto pelo hub entra com `mapReadOnly` (além do
  `mapMode: 'ADDRESS'`): selo **Só leitura** no cabeçalho do mapa e aviso
  no subtítulo do cartão; neste modo o `App` nem passa `onSelectLocation`,
  por isso não há saída para o inventário (edição). Sem escrita na base,
  sem mutação de estado, sem navegação para edição — a exportação do laudo
  PNG é saída, não mutação. Dashboard intacto (sem o selo).
- Provas: `mapaCalorSomenteLeitura` (5: auditor e admin abrem em só leitura;
  nenhum gesto chama escrita ou edição; fonte sem escrita nem navegação).

### Alterado — nome único PAINEL DE CONTROLE no cartão e no overlay

- O cartão do **CONTRATO DE TRABALHO** já se chamava **PAINEL DE CONTROLE**;
  o overlay abria como **Gestão da Base** e o utilizador novo não percebia
  que eram o mesmo sítio. O overlay passa a titular-se **Painel de
  Controle**, com o subtítulo «Gestão da base · sincronização ·
  integridade» a manter a ligação ao conceito; o cartão ganha o mesmo
  subtítulo. GESTÃO DA BASE continua a ser o nome do conceito (matriz de
  guardas, testes, `docs/GESTAO_DA_BASE_GUARDS.md`).
- Limpeza do nome ainda mais antigo **PAINEL COMPLETO**, que sobrevivia em
  comentários e docs desde a fusão no contrato: `code_search` já não o
  encontra em `src/` nem em `docs/` (o histórico do CHANGELOG mantém-se).
- Provas: `painelControleNomeUnico` (2: nomes reais comparados — cartão via
  fonte, overlay via DOM e via fonte, sem literais partilhados — sem o
  título antigo; cartão abre o overlay ADMIN).

### Adicionado — telemetria mínima de uso das portas (`open:{destino}:{perfil}`)

- Novo `src/utils/usoPortas.ts`: `registarAbertura` nos handlers existentes
  do `MainMenu` (16 portas do hub e do overlay), ANTES de navegar e sem
  mudar destinos, guardas ou ordem. Evento anónimo — só a categoria do
  perfil (`admin`/`auditor`/`operador`), nunca email ou id.
- Decisão de onde fica: LOG LOCAL (`localStorage['gbr_uso_portas_v1']`,
  anel dos últimos 1000 + linha `[SRE_USO]` no logger). Sem rede e sem PII:
  funciona em Base Local hermética e não toca na nuvem. Leitura via
  `contarUsoPortas()` — daqui a 2-4 semanas diz "quem abre o quê" por
  perfil; só depois se cortam botões.
- Provas: `usoPortas` (5: formato, perfil, sem PII, teto do anel, escrita
  que nunca rebenta) + `usoPortasPortas` (3: cada porta aberta 1x regista
  1 evento, navegação intacta, log sem identidade).

### Adicionado — teste de contrato da hierarquia da GESTÃO DA BASE

- Novo `src/__tests__/gestaoBaseHierarchy.test.tsx` (7 testes): afirma
  overlay → secção → destino numa só peça — as 5 secções existem e nesta
  ordem, cada porta da Base/Configuração/Acessos navega para o destino
  único, o Gestor continua único mesmo com a Gestão e Manutenção aberta e
  o Mapa vive só no hub. Duplicar um botão de propósito faz o teste falhar
  (verificado à mão: 2 falhas com o Gestor duplicado); no normal passa.
  Nenhum comportamento muda — só o CI passa a travar duplicação sozinho.

### Adicionado — regra única de guardas da GESTÃO DA BASE

- Nova matriz única em `src/utils/gestaoBaseGuards.ts` (documentada em
  `docs/GESTAO_DA_BASE_GUARDS.md` e travada por
  `src/__tests__/gestaoBaseGuards.test.ts`): cada porta do overlay, do hub
  e do contrato tem um guarda nomeado — `MainMenu.tsx` e
  `WorkContextSelector.tsx` passam a usá-los. Nenhum comportamento muda:
  as divergências intencionais (DEMO sem Gestor, super-admin sem Gestão e
  Manutenção) ficam escritas e testadas.

### Corrigido — contrato volta a dizer PAINEL DE CONTROLE e Gestor sem aninhar

- O último cartão do **CONTRATO DE TRABALHO** (Liberações · admin / master)
  volta a chamar-se **PAINEL DE CONTROLE** — o nome GESTÃO DA BASE ali não
  fazia sentido. O destino mantém-se: abre o overlay de administração do hub.
- O **ABRIR O GESTOR DE BASE** deixa de viver aninhado dentro da **Gestão e
  Manutenção** (uma função dentro da outra). Passa a porta direta da
  **GESTÃO DA BASE**, ao lado da Gestão e Manutenção, com o mesmo destino
  (`DATABASE_MANAGER`) e o guarda `canAccessDatabaseManager`. Nenhum handler
  foi alterado — só a porta saiu do nível aninhado.
- O **MAPA DE CALOR** sai da GESTÃO DA BASE e vive só no hub **AUDITORIA
  INTELIGENTE** (detalhe na entrada «cartão Mapa de Calor» abaixo).

### Adicionado — relatório dos pendentes em CSV e «Enviar» a drenar a fila real

- **O cartão «N ativos para a Base Oficial» agora envia a fila de verdade.** O
  `syncFromCloud` só empurrava os ativos editados nesta sessão
  (`dirtyAssetsRef`), por isso os pendentes vindos da carga da planilha, de
  outro arranque ou de uma conferência antiga ficavam de fora do botão
  «Enviar» — o botão recomeçava o pull e o selo nunca descia. Passa a chamar
  `processDataSyncQueue` (com tecto de 120 s), que percorre o Dexie com os
  mesmos portões do ciclo de fundo: Base Oficial, blindagem «Pronto para
  Campo», sessão da nuvem, selo de geração da base e recuo da outbox.
- **Gestor de Base → Fila de Envio → «RELATÓRIO DOS PENDENTES (CSV)».** Lista
  nominal, só leitura, de cada `_is_synced = 0` da sessão: `primarykey`,
  `filial`, `etiqueta`, `descricao`, `motivo` da recusa, `tentativas`,
  `recuo_ate`, `ultima_falha` e `na_nuvem` (`SIM`/`NAO`/`?`, comparado por
  `tenantid + primarykey` em lotes de 150). O CSV (`;`, BOM, CRLF) permite
  separar «falta enviar» de «falta o selo local» antes de destravar ou
  reimportar o que quer que seja.
- A regra de sessão do relatório é a MESMA da fila (`matchUnitKeys`), e não a
  igualdade estrita do contador do cartão: o CSV descreve exatamente o conjunto
  que o envio vai tentar.


### Alterado — cartão Mapa de Calor no hub AUDITORIA INTELIGENTE, com a filial aplicada

- **O cartão mudou de sítio.** O **Mapa de Calor** deixou o overlay PAINEL
  COMPLETO e passou ao hub **AUDITORIA INTELIGENTE – SAAS ENTERPRISE**
  (`MainMenu`), ao lado de INVENTÁRIO, FICHA, ETIQUETAR, CONCILIAÇÃO e
  ASSINATURA, visível para ADMIN e AUDITOR (é só leitura). Assim o mapa abre
  com a **filial já escolhida** — recebe `filteredAssetsByUnit` e mostra o chip
  «Filial X» no cabeçalho — e o calor é o de cada filial, com os ativos
  inventariados e marcados com a posição GPS lida no campo.
- **A população do mapa é a do inventário.** Nova regra única
  `participaDoInventario(asset) = isConferido(asset) || hasMapCoords(asset)`,
  usada por chips, contagens, perímetro, calor, resumo e laudo. Antes só o
  ativo com carimbo de conferência entrava: um inventário com as posições GPS
  gravadas mas sem `AUDITOR_STATUS_CONFERENCIA` abria o mapa vazio. Os textos
  passam de «conferido(s)» para «inventariado(s)».
- **Sem cartão duplicado:** a entrada do PAINEL COMPLETO foi removida, e o
  `handleModuleNavigation` do hub passou a repassar `NavigationParams` para
  pedir `mapMode: 'ADDRESS'`.

### Corrigido — mapa de calor: só inventariados, localidade por filial, origem legível

- **O calor não era só dos inventariados.** `geojsonAssets` enviava ao MapLibre
  todos os ativos com GPS válido, sem passar por `isConferido`: a mancha
  desenhava ativos carregados da planilha e nunca auditados, enquanto os chips,
  o perímetro, o resumo e o laudo contavam apenas conferidos. Passa a cortar
  primeiro por `participaDoInventario` (conferido **ou** com posição lida no
  campo), para a imagem e os números descreverem a mesma população.
- **A localidade não se deixava escolher.** A lista saía de
  `_localMaster || endereco` sem filial; num inventário com o endereço em branco
  ficava vazia e o select só mostrava «TODAS AS LOCALIDADES». Passa a derivar de
  `resumoPorEndereco` (chave `localDoAtivo`), **agrupada por filial**, com
  `com GPS/conferidos` em cada opção e um aviso quando não há endereços.
- **A escolha era desfeita sozinha.** Se a origem activa esvaziasse o endereço
  escolhido, um efeito devolvia a selecção a «TODOS» sem explicação — lia-se como
  o select a recusar a localidade. A selecção passa a manter-se, com aviso de
  «sem leitura GPS com os filtros activos»; o recorte por localidade deixa de
  ser ignorado em `filteredAssets` quando o endereço não tem pontos.
- **Os zeros não diziam nada.** O filtro passou a mostrar `N conferidos de X
  ativos · Y com GPS`, e no modo Endereço um aviso explica quando não há
  nenhuma conferência no inventário — antes um mapa vazio e contagens a zero
  não distinguiam «sem dados carregados» de «sem conferências».
- **«Origem da Transação» lia-se como contagem.** «INVENTÁRIO (200)» era o
  código de movimento do ERP, não 200 ativos. O filtro passa a chamar-se
  «Origem da última transação» e mostra o número real de conferidos por código,
  incluindo o **800** (impairment) e «sem origem» — antes esses ativos só
  apareciam em «Todas as origens» e nenhuma opção os podia isolar.

### Adicionado — mapa de calor por endereço no hub AUDITORIA INTELIGENTE

### Alterado — GESTÃO DA BASE em 5 secções internas (fase 2, sem mexer nas funções)

- O overlay **GESTÃO DA BASE** organiza as portas em 5 secções só visuais —
  **Base** (Gestão e Manutenção, ABRIR O GESTOR DE BASE, Filiais, Histórico
  de Cargas, Licenças),
  **Sincronização e integridade** (Integridade, Diagnóstico de Acesso,
  Evidência Fotográfica, Módulo Protheus), **Auditoria e rastreio** (Auditoria),
  **Configuração** (Campos, QR Code) e **Acessos** (Acessos,
  Novo Usuário). Os cabeçalhos são texto sem handler; cada botão mantém o
  `onClick`, o destino e o guarda de antes — só a ordem mudou. O **ABRIR O
  GESTOR DE BASE** é porta direta da secção Base (não aninhada) e o **Mapa de
  Calor** não está nesta lista — vive só no hub.

### Alterado — card único GESTÃO DA BASE (fusão de navegação, sem mexer nas funções)

- O overlay «Painel Completo» passa a chamar-se **GESTÃO DA BASE** (título e
  subtítulo «Base · Sincronização · Integridade»); a entrada nas Liberações do
  contrato de trabalho chama-se **PAINEL DE CONTROLE** e abre o mesmo overlay.
- Removido o cartão duplicado **«Banco de Dados»** do overlay: a porta única
  para o Gestor de Base é **ABRIR O GESTOR DE BASE**, direta na GESTÃO DA
  BASE (o guarda `canAccessDatabaseManager` + App continua a valer). Nenhum
  handler, modo de base, sincronização, backup, purga ou relatório foi
  alterado — só rótulos e portas.

- **O que era:** o mapa de calor (`AssetMap`) só se abria pelo painel do
  Dashboard (via `window.onOpenMap`) e desenhava a área de cada local como
  nuvem convexa, sem perímetro quando havia menos de três leituras GPS. Não
  havia porta para ele no hub de auditoria.
- **Agora:** o hub **AUDITORIA INTELIGENTE – SAAS ENTERPRISE** tem o cartão
  **Mapa de Calor** («Perímetro do endereço · inventário em andamento»),
  disponível para ADMIN e AUDITOR (é só leitura), que abre o mapa no modo
  **Endereço** com a filial já seleccionada: o perímetro do local é desenhado
  a partir da posição GPS dos ativos **inventariados** e o calor mostra a
  densidade dentro dele. Uma barra de endereços (com a contagem de ativos com
  GPS) permite recortar a vista num local; «Todos os endereços» volta à vista
  completa. As restantes entradas do mapa (Dashboard) mantêm o modo **Área**
  de sempre — o **Endereço** é pedido pelo cartão do hub
  (`NavigationParams.mapMode`).
- **Regra do perímetro:** `utils/perimetroEndereco.ts` — com 3 ou mais pontos,
  nuvem convexa com 10 m de folga; com 1–2 pontos, ou pontos colineares,
  círculo em volta do centro com raio mínimo de 12 m. Sem leitura GPS não há
  perímetro — nada é inventado. A vista é por endereço, não por piso.
- **Laudo em imagem:** no modo **Endereço**, o botão **Laudo PNG** gera
  `laudo-perimetro-<endereço>-<aaaa-mm-dd>.png` com o perímetro desenhado, o
  calor dos ativos e o resumo (ativos no perímetro, inventariados no endereço,
  área, valor), pronto a anexar ao relatório. A imagem sai do GeoJSON do mapa,
  não das tiles do OpenStreetMap — fica igual com o aparelho offline e sem
  canvas contaminado. A projecção, a escala e o nome do ficheiro estão em
  `utils/laudoEndereco.ts`. No **APK** o ficheiro é gravado com o mesmo caminho
  dos backups (`Filesystem` → `Documentos/GBR_KARDEK_DATA`), de onde pode ser
  anexado ao relatório; no browser descarrega normalmente.
- **Endereços sem GPS:** os chips desses endereços ficam desactivados («sem
  GPS») e, quando o inventário inteiro não tem uma única leitura, aparece um
  aviso no lugar dos chips. A contagem do chip é **o que o perímetro vai
  desenhar** porque ambos saem da mesma derivação (`resumoPorEndereco`: uma
  passagem por ativo com `isConferido` + `mapPointOf` + filtro de origem), com a
  chave do endereço numa só grafia (`localDoAtivo`) — por isso um endereço só
  com GPS sintético (ou todo filtrado pela origem) já não abre vazio, e uma
  futura mudança de regra não pode ficar só num dos sítios. Um endereço sem
  pontos nunca recorta a vista — antes o mapa ficava sem perímetro e sem calor,
  como se estivesse avariado. Se o filtro de origem esvaziar o endereço já
  escolhido, a selecção volta automaticamente a «Todos os endereços», e o laudo
  só leva o nome do endereço quando ele está entre os perímetros desenhados
  (`enderecoDoLaudo`).
- **Testes:** `perimetroEndereco` (6) fixa a geometria e a contingência;
  `laudoEndereco` (9) fixa o enquadramento/escala do PNG, a formatação, o nome
  do ficheiro e a assinatura do endereço no laudo; `laudoEnderecoExport` (4)
  fixa a gravação nativa em `Documentos/GBR_KARDEK_DATA` e a descarga no
  browser; `mapaSemPontoFalso` continua a passar (o perímetro lê os pontos só
  por `mapPointOf`).

### Removido — exceção fiscal da conta 131105001

- **O que era:** um ativo com `contacontabil = '131105001'` nunca subia à
  nuvem: a fila marcava-o `_is_synced = 1` e seguia, e o ecrã de conferência
  travava-o localmente e mostrava um aviso de «sincronização em nuvem
  bloqueada». O registo ficava inventariado aqui e ausente na nuvem, sem erro
  nenhum a explicar porquê.
- **Agora:** a exceção não existe em lado nenhum. A conta 131105001 sobe pela
  mesma fila, com o mesmo payload, as mesmas regras de conflito e o mesmo selo
  de sincronização de qualquer outro ativo; o filtro/aviso dedicado do cartão
  de conferência e a classificação «regra fiscal» do diagnóstico saíram. Uma
  nova carga da base já grava estes ativos como pendentes, como todos os
  outros.
- **Registos já carimbados:** a migração local `version(12)` (uma vez por
  aparelho, `migrationFilaContaFiscal`) repõe na fila os ativos vivos da conta
  que estavam `_is_synced = 1` sem ter subido, preservando a data da última
  alteração, nos dois espelhos (`local_assets` e `ativos`). Limpa também o
  carimbo de recusa (`_syncFailAt`/`_syncFailReason`) e remove o envelope de
  recuo da outbox desses ativos, para subirem já e o diagnóstico não os
  mostrar como recusados. Outra conta, pendentes, apagados e recuos alheios
  ficam intactos; a primeira tentativa recria o envelope se voltar a falhar.
- **Testes:** `baseLocalSobeParaNuvem` passa a fixar o envio da conta
  131105001; `filaEnvioDiagnostico` deixa de ter o grupo fiscal;
  `migracaoFilaContaFiscal` (5) fixa a reparação única e a contagem exata.

### Adicionado — diagnóstico da fila de envio («N por enviar»)

- **O que era:** o selo e o Gestor de Sincronização mostravam quantos ativos
  estavam `_is_synced = 0`, mas não o que prendia cada um. Um registo de outro
  contrato/filial, um em recuo na outbox, um recusado pela nuvem e um nunca
  tentado contavam todos para o mesmo número — e o operador não sabia se devia
  esperar, entrar de novo ou corrigir a nuvem.
- **Agora:** o Gestor de Base tem **DIAGNOSTICAR FILA** (só leitura), que separa
  os pendentes em outro contrato/filial, em recuo (com a hora da próxima
  tentativa), recusa carimbada (agrupada por motivo), sem chave e prontos para
  o ciclo seguinte. Compara ainda as chaves da sessão
  com a nuvem: quando todas já lá estão, diz que não há dados em falta — falta o
  selo local, e reenviar só reescreve o mesmo.
- **Testes:** `filaEnvioDiagnostico` (11) fixa a classificação, a ordem dos
  motivos e as linhas `[SRE_FILA]`.

### Corrigido — sessão da nuvem ficava sem token depois de instalar ou atualizar

- **O que era:** as flags do cliente Supabase (`persistSession`,
  `autoRefreshToken`, `detectSessionInUrl`) eram calculadas com
  `getDatabaseMode()` no momento em que o módulo era avaliado. Quem arrancava a
  app em **Base Local** criava o cliente com as três desligadas: a entrada com a
  senha da nuvem (ao mudar para **Base Oficial**) ficava só em memória, o token
  expirava ao fim de ~1 h sem renovação e o arranque seguinte — fechar a app,
  instalar ou atualizar o APK — já não tinha sessão. O pedido chegava como
  `anon` e `assets` respondia `42501`.
- **Agora:** as flags passam por `flagsDeAuthDoCliente` e dependem apenas de o
  build ter credenciais; o modo de base continua a decidir só para onde vão os
  dados (`canPushToCloud`). As purgas automáticas de cache (failsafe de arranque
  e decifra) deixaram de apagar o `sb-<ref>-auth-token`: limpam o estado local e
  preservam a sessão, que só `signOut()` remove.
- **Testes:** `sessaoNuvemSobreviveAoModo` (5) fixa a independência do modo e a
  preservação do token na purga.

### Corrigido — 42501 do Gestor mandava abrir `assets` a `anon`

- **O que era:** o log do telemóvel mostrava `permission denied for table assets`
  com a dica do PostgREST `GRANT SELECT ON public.assets TO anon`. Essa dica é
  exatamente o que o endurecimento de RLS proíbe (ver
  `docs/SESSAO-ANON-42501.md`): sem token, o pedido chega como `anon` e a falta é
  da sessão da nuvem, não de um privilégio da tabela.
- **Agora:** a contagem da base e da trilha, ao receber `42501`, pergunta o papel
  do pedido. Sem sessão dizem «sem sessão da nuvem neste aparelho — entre com
  e-mail e senha» e o placar do SRE mostra `SEM SESSÃO` em vez de `ERRO`; com
  sessão a mensagem continua a ser a recusa de privilégio. `descreverErroNuvem`
  descarta qualquer dica que conceda privilégios a `anon` (as restantes passam).
- **Testes:** `erroNuvemDizACausa` (5) fixa os dois casos e garante que a dica
  para `anon` nunca chega ao operador.

### Corrigido — «Sincronizar Agora» deixou de fingir sucesso

- **O que era:** o botão chamava a fila e recarregava os contadores sem ler o
  resultado. Com o portão fechado, a fila em recuo ou os pendentes de outra
  filial, a fila devolvia `processedCount: 0` e a tela voltava igual: o operador
  lia «feito» e nada subia.
- **Agora:** a fila devolve o motivo nos casos silenciosos (Base Local ativa,
  sistema blindado, pendentes de outro contrato/filial, registos em recuo) e o
  botão abre um aviso com o resultado real — quantos ativos subiram e, quando
  nenhum sobe, por quê e quantos continuam guardados no aparelho.
- **Testes:** `resultadoEnvioManual` (5) fixa os casos: enviado, parcial,
  portão fechado, recuo e fila vazia.

### Corrigido — Gestor de Base dizia «Erro de esquema.» sem dizer o erro

- **O que era:** a contagem da nuvem usa `HEAD`, e uma recusa sem corpo (projeto
  pausado, gateway, tabela ausente, chave/RLS) chegava ao ecrã como «Falha ao
  contar a base da Nuvem: Erro de esquema.». O mesmo em «trilha na nuvem não
  contada».
- **Agora:** a mensagem leva o código do PostgREST (ex.: `42P01`, `PGRST301`) e o
  detalhe; quando o `HEAD` vem sem mensagem, uma leitura `GET` de uma linha
  devolve o texto do erro. `contarAuditoriaNuvem` também mostra o código.
- **Testes:** `erroNuvemDizACausa` (3) prova a sonda `GET`, o código na
  mensagem e a contagem normal.

### Adicionado — cartão de pendentes da Base Oficial em todas as telas

- **O que era:** o operador não tinha como saber, no ecrã onde estava, quantos
  ativos feitos no aparelho ainda não tinham chegado ao Supabase, nem um botão
  direto para os enviar. A única pista era o selo do cabeçalho (só no hub) e a
  rota do Gestor de Sincronização, e a dúvida «onde e como atualizo a Base
  Oficial?» ficava sem resposta no meio do inventário.
- **Agora:** um cartão global, montado no `App` e por isso presente em todas as
  telas depois do login, mostra a quantidade de ativos pendentes (e as fotos na
  fila) e envia tudo num toque com o mesmo fluxo de sincronização do resto do
  app — envia as alterações locais e traz o que mudou na nuvem.
- **Os dois modos ficam explícitos:** em **Base Oficial** o cartão diz que os
  ativos estão «feito neste aparelho e ainda fora do Supabase» e o botão
  «Enviar» grava-os na base oficial; em **Base Local** explica que nada sai do
  aparelho e oferece «Ativar Base Oficial» (a troca de modo já existente), em
  vez de um botão que não faria nada.
- **Todos os níveis de acesso:** o cartão não consulta perfil nem permissões. A
  autorização de escrita continua a ser a da nuvem (RLS), não uma barreira nova
  do app.
- Sem sessão da nuvem o botão passa a «Entrar» (reentrada já existente), e o
  cartão minimiza-se para uma pastilha para não tapar o trabalho de campo.
- **Testes:** `nuvemPendentesCard` (6) fixa a contagem, o envio num toque, as
  fotos na fila (inclusive quando só restam fotos), o modo Base Local e a
  reentrada por falta de sessão.

### Corrigido — o pedido `/apk` falhava antes de começar a construir

- **O que era:** comentar `/apk` num pull request abria o run e este morria no
  primeiro passo com «An error occurred trying to start process
  '/usr/bin/bash' with working directory
  '/home/runner/work/Inventariador/Inventariador/Inventariador-main'». Sem APK,
  a conferência do GPS no telemóvel ficava sem como ser validada.
- **Causa:** o job declara `defaults.run.working-directory: Inventariador-main`,
  mas os dois passos do pedido por comentário (validar quem pediu, resolver o
  commit do PR) correm **antes** do checkout — a pasta do app ainda não existe
  no runner e o bash não chega a arrancar. O `working-directory` do job vale
  para todos os `run:`; os `workflow_dispatch` e os pushes de tag passavam
  porque o primeiro passo deles já vem depois do checkout.
- **Agora:** esses dois passos declaram `working-directory: ${{ github.workspace }}`
  (a raiz do workspace existe sempre), e a partir do checkout tudo continua a
  correr dentro de `Inventariador-main/`.

### Corrigido — a coordenada lida era apagada do registo depois de gravada

- **O que era:** mesmo com o sensor a entregar leituras, a conferência
  continuava a abrir a ficha com `LATITUDE`/`LONGITUDE` a `---`.
- **Causa:** o GPS é o único campo gravado **depois** do commit. A conferência
  entra por um buffer (`localDb.assets.put`, que só escreve quando junta 10
  registos; `sqliteService.bufferFieldChange`, com 600 ms) e a posição entra
  por um patch directo (`sqliteService.patchAsset`) quando o sensor responde.
  O flush desses buffers escrevia o snapshot tirado **antes** da leitura e o
  `put`/`bulkPut` substitui a linha inteira: `latitude`, `longitude`,
  `gps_lat`/`gps_lng` e a proveniência desapareciam do aparelho segundos depois
  de terem sido gravados. O ecrã mostrava o ponto (o estado do React foi
  actualizado) e só ao reabrir o ativo é que ele vinha vazio.
- **Agora:** os dois escritores de buffer consultam a linha actual antes de
  gravar e o ponto mais recente fica (`reporPontoMaisRecente`, a mesma regra de
  tempo do pull em `utils/assetGps`): snapshot sem leitura nunca apaga um ponto
  existente, e com ponto dos dois lados vence o mais recente. A proveniência
  (`_gps_accuracy`, `_gps_source`, `_gps_at`, altitude, andar) viaja junto com
  o par.
- **Testes:** `gpsSobreviveAoBuffer` (3) fixa o flush do buffer de ativos, o do
  buffer de campos e o snapshot sem leitura.

### Corrigido — conferência gravava o item sem GPS e sem o local onde foi encontrado

- **O que era:** no campo, todo o inventariado saía com `LATITUDE`/`LONGITUDE`
  a `---` e alguns registos conferidos ficavam também sem «LOCAL ONDE FOI
  ENCONTRADO».
- **Sem GPS — o rastreio contínuo morria no Modo de Campo:** o efeito do
  `startAutonomousTracking` estava invertido (`if (!isFieldMode) start()`), por
  isso o `watchPosition` parava exactamente quando o auditor entra em Modo de
  Campo para inventariar. Sem posição em cache, cada conferência dependia de
  uma leitura fria do sensor — que em recinto fechado não fecha dentro dos 10 s
  nativo / 5 s web — e o registo seguia para a nuvem sem coordenada. O rastreio
  passa a estar ligado **só enquanto o ecrã aberto é de conferência**
  (`INVENTORY`, `ASSET_DETAIL`, `LABELING`, `ACCOUNT_RECONCILIATION`), decidido
  por `deveRastrearGpsContinuo`; fora desses ecrãs o watch pára, para não ficar
  a consumir bateria o dia inteiro sem nada a carimbar.
- **Sem GPS — o filtro recusava as leituras do próprio watch:** o filtro
  anti-jitter usava o limite de COLETA (50 m), mas o watch é registado em
  precisão de rede e num armazém as leituras ficam entre 60 e 150 m — todas
  descartadas, e a última posição nunca chegava a ser guardada. Passa a usar o
  limite de DESCARTE (150 m), o mesmo do resto do contrato de GPS; acima disso
  continua a ser ruído.
- **Sem local registado:** o `commitAssetUpdate` calculava o local da auditoria
  (`targetLoc`) e usava-o só na linha de histórico; a conferência feita pela
  ficha do ativo gravava data, auditor e TAG, mas deixava `_localMaster` vazio
  (o inventário e o lote escrevem-no no próprio patch). A regra passa a estar
  em `localDaConferencia` (`utils/assetAddress`): local já registado não se
  reescreve, senão vale o endereço do inventário aberto, senão o do próprio
  ativo — e sem nada a afirmar não se inventa local.
- **Testes:** `gpsRastreioContinuo` (3) fixa a leitura de rede de 120 m a
  entrar como última posição e os ecrãs em que o rastreio pode correr;
  `localDaConferencia` (4) fixa a precedência do local.

### Corrigido — envio em massa da base local pede a credencial da nuvem sem trocar de modo
- **O que era:** ao premir «ENVIAR BASE PARA A NUVEM» no Gestor de Base de
  Dados em BASE LOCAL, o envio falhava com `SessaoNuvemAusenteError` e a
  instrução «saia e entre com e-mail e senha» era impossível de cumprir sem
  trocar de modo — beco sem saída.
- **Agora:** o botão pede o e-mail e a senha do Supabase num modal do próprio
  Gestor só quando é premido (acção explícita do operador), abre a sessão com
  `estabelecerSessaoNuvem` e só então envia. A BASE LOCAL permanece hermética:
  a nuvem só é contactada nesse instante, o modo não muda e nada é lido em
  segundo plano. Um portão puro (`motivoDoBloqueioDoEnvioEmMassa`) decide
  sem-credenciais / offline / sem-sessão, com precedência nessa ordem.
- **Sem efeitos colaterais no App:** a sessão aberta pelo Gestor é marcada
  (`marcarSessaoDeEnvioEmMassa`) e o `onAuthStateChange` do App ignora os
  eventos enquanto a marca estiver ativa; no fim do envio a sessão é encerrada
  (`supabase.auth.signOut`), para a BASE LOCAL voltar a ficar hermética.
- **Testes:** `entradaNuvemEnvio` (6) fixa a decisão do portão.

### Corrigido — em BASE LOCAL o Gestor não consulta a nuvem e o cartão não acusa falha

- **Placar do SRE:** `DatabaseManagerScreen` pedia `countCloudAssets` sempre que
  o build tinha credenciais, mesmo com o aparelho em BASE LOCAL. O painel
  mostrava «SUPABASE — · ERRO NA LEITURA» com o corpo vazio do servidor
  (`{"message":""}`) enquanto o contador da trilha, ao lado, dizia «nuvem não
  consultada (BASE LOCAL)». O placar passa a decidir pelo modo
  (`isOnlineDatabaseMode(getDatabaseMode())`) e mostra «BASE LOCAL»: a base
  local é hermética, nada é lido nem alterado.
- **Cartão do ativo:** o carimbo de uma recusa da nuvem (`_syncFailAt`) continua
  guardado, mas em BASE LOCAL deixa de aparecer como «Falha de envio» activa
  (ficava vermelho para sempre, com a idade a crescer, sem nada a ser enviado).
  Mostra «Por subir · BASE LOCAL — a nuvem não é consultada» até o modo voltar à
  Base Oficial, quando o motivo real reaparece.
- **Testes:** `basesBaseLocal` fixa as duas leituras do placar e a ordem do
  portão; o selo do cartão ganha o caso de BASE LOCAL.

### Corrigido — o pull e a sincronização mostram o código e o motivo reais

- **Pull deixa de culpar a rede:** a paginação do pull lançava o erro do
  PostgREST cru (que não é um `Error`), e o `App` caía sempre em «Erro de
  tráfego em rede WebView» — mesmo quando a nuvem recusava a descarga com
  `42501`, tabela ausente ou política de RLS. O erro sobe agora como
  `SupabaseNetworkException` com `[código] mensagem · detalhe · dica` e o aviso
  de sincronização mostra «Falha ao baixar a base da nuvem: …», com o motivo no
  ecrã.
- **Autosave, envio e arranque:** «Erro na sincronização»,
  «Erro ao enviar alterações locais» e «Data load failed» passam a incluir o
  erro real (`utils/erroNuvem`), sem substituir a causa por um texto genérico.
  O aviso do arranque diz «Falha ao carregar a base» — o mesmo `try` cobre as
  gravações locais, que não são falha da nuvem.
- **42501 não é falha de rede:** a classificação do `App` testava
  `message.includes('io')`, que casa com «perm**iss io**n denied»: uma recusa do
  pull mudava a app para offline e escondia o motivo. `pareceFalhaDeCanal`
  (`utils/erroNuvem`) só reconhece sinais do canal (suspensão, `failed to
  fetch`, `network`, `timeout`, abort, `status 0`).
- **Download manual e painel de bases:** o modal «Erro no Download» e o placar
  do Gestor mostram o motivo devolvido pela nuvem em vez de pedir para
  «verificar a conexão».
- **Testes:** `erroNuvemPull` cobre o 42501 na paginação, a resposta sem campos
  e a falha de rede, e fixa os avisos de pull, autosave, envio e download.

### Corrigido — os erros da nuvem mostram o código e o motivo reais

- **Fim do «Erro de esquema.»:** `countCloudAssets`, o download da base
  (`downloadBaseToLocal`) e o contador da trilha (`contarAuditoriaNuvem`)
  deixam de substituir um motivo ausente por esse texto. O novo
  `utils/erroNuvem` formata o erro com `code`, `message`, `details`, `hint` e
  `status`/`statusCode` quando existem; uma resposta sem campos passa a dizer
  «resposta sem código nem mensagem do servidor» — o app não inventa a causa.
- **Tempo esgotado diz o que é:** o tecto de 8 s da contagem da trilha devolve
  «tempo esgotado ao contar a trilha (8 s)» em vez do código interno
  `AUDIT_COUNT_TIMEOUT`.
- **Envio da trilha diz o código:** `enviarFilaAuditoria` carimba a fila e o
  log com `descreverErroNuvem`; um `[42501] permission denied` deixa de chegar
  como texto genérico («Falha ao enviar a trilha.»).
- **Diagnóstico do `dics`:** `scripts/diagnostico-dics-somente-leitura.sql`
  reúne as consultas (só leitura) que dizem que tabela é, que privilégios tem e
  que trigger, função, view ou política a referencia — o 42501 cita uma tabela
  que o app não escreve. O bloco dos privilégios mostra o ACL cru
  (`pg_class.relacl`) e o expande com `aclexplode`, porque
  `information_schema.role_table_grants` esconde os GRANTs cujo grantor não é
  um papel activo da sessão (o SQL Editor corre como `postgres`). Mostra ainda
  os privilégios **efectivos** de `anon` e `authenticated`
  (`has_table_privilege`, com a herança de papéis resolvida) e o papel de login
  com que o pedido do app chega (`authenticator` → `anon`/`authenticated`): se o
  INSERT/UPDATE vier `false`, o 42501 é o GRANT em falta, não um trigger.
- **Testes:** `erroNuvem` (9) fixa o formato de cada classe de erro;
  `erroNuvemVisivel` (4) cobre a contagem e o download contra um 42501, uma
  resposta vazia e uma falha de rede; `auditoriaNuvemContador` ganha o caso de
  erro sem campos.


### Corrigido — pendentes «à espera de sessão» e reentrada a partir da barra

- **Falta de sessão não é recusa:** o ciclo da fila deixa de gravar
  `_syncFailAt`/`_syncFailReason` quando o 42501 vem de um pedido `anon` (sem
  token) ou quando o portão `SessaoNuvemAusenteError` dispara a meio do envio. O
  registo fica pendente e o ciclo para, em vez de gastar uma tentativa e uma
  linha de auditoria por ativo.
- **Cartão:** `pareceFaltaDeSessao` (`utils/sessaoNuvem`) reconhece o motivo e o
  `AssetListItem` mostra «À espera de sessão · entre com e-mail e senha» em vez
  de «Falha de envio» — inclusive nos carimbos de ciclos anteriores. Sem sessão
  no aparelho (`syncStore.sessaoNuvemAusente`, alimentado pelo aviso da barra),
  todos os pendentes aparecem assim; uma recusa de dados com sessão continua
  vermelha.
- **Reentrada na barra:** o aviso de sessão da barra de sincronização passa a
  ser um botão («Sem sessão · Entrar») que fecha a sessão local e abre o
  formulário de entrada; os outros bloqueios (cópias, selo de geração) mantêm o
  selo «Erro» e a sua própria instrução.
- **Testes:** `esperaDeSessao` (3) fixa que sem sessão nada é carimbado e que o
  mesmo 42501 com sessão continua a ser recusa; `syncSessionNotice` (4) cobre o
  botão; o selo do cartão ganha 3 casos; `pareceFaltaDeSessao` tem casos puros.

### Corrigido — em Base Oficial o login local abre a sessão da nuvem

- **O que era:** o login por credencial local (Dexie, «Barreira Local») entrava
  sem token do Supabase. O pull e o envio chegavam ao PostgREST como `anon` e,
  com `assets` fechada a `anon` desde o #204, respondiam
  `42501 permission denied for table assets` — o sintoma que o #236 tentou
  «resolver» abrindo a tabela.
- **Agora:** `estabelecerSessaoNuvem(email, senha)` (em
  `src/services/supabaseService.ts`) reaproveita a sessão já aberta do mesmo
  utilizador ou autentica no GoTrue com a credencial que o login local acabou de
  validar. O `Login` chama-o nos dois caminhos locais, mas só em Base Oficial
  com rede (`deveAbrirSessaoNuvemNoLogin`). Em Base Local, sem rede ou com a
  credencial recusada na nuvem, o login local continua a entrar e a sessão fica
  marcada como gerida pelo app, como antes.
- **O envio deixou de tentar como `anon`:** `garantirSessaoNuvemParaEnvio()`
  recusa o ciclo (`SessaoNuvemAusenteError`) quando não há token e pede nova
  entrada na barra de sincronização — em vez de um 42501 por ativo. Vale para o
  envio em massa (`syncAssetsToCloud`) e para a fila (`processDataSyncQueue`).
- **Testes:** `sessaoNuvemEnvio` (8) fixa o reaproveitamento da sessão, a
  entrada com a credencial local, a recusa de credencial errada, o portão e o
  envio em massa que não toca em `assets` sem sessão; `sessaoNuvem` ganha a
  regra de quando abrir a sessão no login.

### Corrigido — o 42501 do envio era o pedido a chegar como `anon`, não falta de GRANT

- **Revertido o #236:** o script de privilégios que esse PR acrescentou (removido
  neste revert) devolvia `SELECT/INSERT/UPDATE/DELETE` sobre `assets` a `anon`
  (e repunha a política `p_all`),
  anulando o endurecimento do #204 — a tabela voltava a ser legível e
  escrevível sem sessão. Saem o script, o bloco de GRANTs do
  `docs/supabase_bootstrap.sql` e o teste `permissoesAssets`.
- **A causa real:** o app aceita sessões sem token do Supabase (login pelo
  Dexie, «Barreira Local» e biometria regressam ANTES do `signInWithPassword` e
  marcam a sessão como `APP`) e o portão do envio (`canPushToCloud`) só olha
  para o aparelho, o modo de base e a blindagem — nunca para a sessão. Nesse
  estado o supabase-js envia apenas a `apikey` e o PostgREST resolve cada
  pedido com o papel `anon`; com `assets` fechada a `anon`, o pull e o upsert
  recebem `42501 permission denied for table assets`. O mesmo código serve a
  política de RLS a recusar a linha, por isso a mensagem escondia a diferença.
  Ver `docs/SESSAO-ANON-42501.md`.
- **Agora:** `src/utils/sessaoNuvem.ts` separa as duas leituras e
  `services/supabaseService` expõe `estadoDaSessaoNuvem()` (leitura local, com
  tecto de 2 s). A fila pergunta o papel uma vez por ciclo, no primeiro `42501`,
  e o carimbo passa a dizer «pedido chegou como anon (sem sessão) — entre de
  novo», «sessão válida — falta o GRANT em assets» ou «política de RLS recusou a
  linha», em vez de «permission denied» para as três situações.
- **Testes:** `sessaoNuvem` (7) fixa a classificação da sessão pelo access
  token, as três leituras do 42501 e o limite de 90 caracteres do motivo do
  cartão.

### Corrigido — a descrição e a série digitadas na inclusão manual ficam no registo

- **Etiqueta já registada:** o item incluído à mão porque não existe no
  cadastro caía num registo da mesma etiqueta que já estava na base sem
  descrição nem série. O envio recusava-o como «etiqueta duplicada», o
  formulário fechava e o texto do auditor desaparecia — o cartão continuava
  «SEM DESCRIÇÃO · S/N». A inclusão passa a **completar** esse registo em
  branco (`utils/rascunhoInclusaoManual`): só na mesma unidade e no mesmo
  endereço, e só quando a descrição **e** a série estão vazias. Um registo já
  descrito nunca é tocado, para as plaquetas repetidas com itens distintos
  continuarem a criar registos separados.
- **Gravação sem resposta:** `saveManualEntry` chamava a gravação sem a
  esperar, fechava o formulário e abria a ficha do item mesmo quando nada tinha
  sido gravado (tenant/filial inválidos, falha da gravação local). Passa a
  esperar, a manter os dados no formulário e a dizer o motivo da recusa; só
  depois do sucesso é que fecha e limpa o formulário.
- **Testes:** `rascunhoInclusaoManual` fixa o registo em branco completado, a
  não-interferência com registos descritos e a barreira de unidade/endereço.


### Adicionado — anexar o APK de um run à release (fim da dependência dos 7 dias)

- Removidos os workflows de CI automático e de anexo de artefacto (agora
  workflow-automático-ci e workflow-anexo-artefacto): o gate de qualidade agora é
  local (`npm run portoes`) e o APK continua sob demanda em
  `.github/workflows/android-build.yml`. O workflow de CI automático (lint · tipos
  · testes · build em cada commit) e o de anexo de artefacto (baixar o artefacto
  automaticamente) saíram porque ninguém usava o build automático e ninguém
  baixava o artefacto fora de `/apk` / tag / `workflow_dispatch` — deixaram de
  existir em vez de se manterem como fluxo muéto.
  `gbr-kardek-apk` de um run indicado e anexa o `.apk` e o `.sha256` à release
  do tag, com `--clobber`. Não reconstrói nada — o ficheiro é o mesmo do run
  (mesmo SHA-256 e mesmo certificado).
- Era a peça que faltava: o `GUIA_APK` §6 prometia que a release guardava o APK,
  mas o build sob demanda só publicava um artefacto de 7 dias.

### Adicionado — runbook da matriz S1–S9 (H1 · Fase 5)

- `docs/RUNBOOK-FASE5-S1-S9.md`: procedimento para fechar o H1.5 com dois
  aparelhos reais — estado de partida, instrumentos, os nove cenários com
  preparação, passos, o que registar e o critério que os reprova, folha de
  recolha e critérios de saída.
- O documento diz também o que **não** está coberto: o harness de dois
  dispositivos previsto no diagnóstico não existe em `main`, por isso a matriz é
  manual até ele existir — e não se apresenta como provada por teste.

### Alterado — a troca de modo e o fim do onboarding gravam só configuração (H1 · Fase 4)

- **O que era:** dois caminhos chamavam `saveInventory(state)` sem lista sem que
  nenhum ativo tivesse mudado — a troca de modo de base (o que muda é
  `databaseMode`) e o fim do onboarding (`hasCompletedOnboarding`). Cada um
  regravava a base inteira nos dois espelhos.
- **Agora:** ambos passam `skipSqlAssetsInsert` e gravam só a configuração. As
  tabelas do Dexie não dependem do modo, por isso a troca de modo continua a
  persistir o que precisa antes de mudar de chave de cache. Com isto, os únicos
  saves sem `skipSqlAssetsInsert` que não passam lista são o do JSON legado
  (gravação em massa justificada) e o do autosave (que passa os sujos).

### Corrigido — a normalização de `_dataLeitura` do arranque é uma vez e grava só o delta (H1 · Fase 4)

- **O que era:** o arranque media a data de leitura de cada ativo conferido e,
  se fosse anterior a «hoje» (15/03/2026), reescrevia-a para
  `2026-03-15T12:00:00Z` — e depois gravava **a base inteira** (`saveInventory`
  sem lista) para corrigir um punhado de linhas. Pior: a data escrita voltava a
  ser «anterior a 2026-03-16» no arranque seguinte, por isso a base era
  reescrita em **todos** os arranques enquanto existisse uma linha assim.
- **Agora:** a regra vive em `utils/normalizacaoLeitura`
  (`normalizarLeiturasDeConferencia`) e é idempotente — só normaliza o que
  ainda está antes do alvo; uma leitura já no alvo (ou depois) não se toca. O
  arranque grava só as linhas devolvidas em `alteradas`
  (`saveInventory(saved, undefined, false, true)` + `persistAssetsBatch`), e a
  segunda passagem já não tem nada a fazer. A recuperação do JSON legado usa a
  mesma regra.

### Corrigido — o pull do arranque deixa de rebaixar o selo de sincronização (H1 · Fase 4)

- **O que era:** `fetchFullInventory` grava a base com `markSynced: true`
  (`_is_synced = 1`) e o arranque montava o estado com essas mesmas linhas —
  que vêm de `mapCloudAssetRow` e **não** trazem `_is_synced` — e chamava
  `saveInventory(newState)` sem lista. O `mapAssetToDexie` só mantém o selo
  quando a linha o traz, por isso essa segunda escrita devolvia a base inteira
  a `_is_synced = 0` logo depois do download — escrita duplicada e selo
  rebaixado (a base recém-descarregada ficava "pendente de nuvem").
- **Agora:** os dois caminhos do arranque (pull do boot loader e a verificação
  secundária) gravam só configuração (`skipSqlAssetsInsert`); quem grava as
  linhas é o download, com o selo intacto. O contrato fica fixado em teste
  (`bootPullSeloSynced`): a reprodução mostra o rebaixamento a 0 e a correção
  mantém o 1.

### Alterado — a foto sincronizada grava só a linha do ativo (H1 · Fase 4)

- **O que era:** ao receber `gbr_photo_synced` (a foto subiu e passou a ter URL da
  nuvem), o app substituía o blob URL pela URL real no estado e chamava
  `saveInventory(newState)` sem lista de ativos — **a base inteira** nos dois
  espelhos por cada foto sincronizada. Uma ronda de 300 fotos pagava 300
  escritas da base completa.
- **Agora:** só o ativo cuja `_photoUrl` mudou volta ao disco
  (`linhasQueMudaram` com o id do evento): `saveInventory` com
  `skipSqlAssetsInsert` e um `persistAssetsBatch` dessa linha, sem reenvio à
  nuvem. Foto repetida ou ativo que já não está no estado não gravam nada.

### Alterado — o evento singular do tempo real grava só a linha que mudou (H1 · Fase 4)

- **O que era:** cada evento do canal (`INSERT`/`UPDATE`/`DELETE` de um ativo)
  montava o estado novo e chamava `saveInventory(newState)` sem lista de ativos.
  Esse caminho grava a **base inteira** (`bulkInsertAssets` de todos os ativos,
  nos dois espelhos) para aplicar uma linha — e o canal emite um evento por
  linha alterada, pelo que uma carga externa de 500 ativos pagava 500 escritas
  da base completa.
- **Agora:** o evento grava só a linha que ele tocou e cujo registo final ficou
  diferente do que já estava no estado (`linhasQueMudaram` com o id do evento):
  `saveInventory` com `skipSqlAssetsInsert` e um `persistAssetsBatch` dessa
  linha, sem reenvio à nuvem. Um `INSERT`/`UPDATE` grava uma linha; um `DELETE`
  não grava nenhuma (`persistAssetsBatch` é upsert — o registo sai do estado,
  como antes).

### Alterado — a reconciliação do tempo real grava só o delta (H1 · Fase 4)

- **O que era:** cada reconexão do canal remontava o estado e chamava
  `saveInventory(newState)` sem lista de ativos. Esse caminho grava a **base
  inteira** (`bulkInsertAssets` de todos os ativos, nos dois espelhos) para
  corrigir as poucas linhas que a nuvem trouxe — o mesmo custo que o pull já
  tinha deixado de pagar.
- **Agora:** a reconciliação calcula as linhas que ficaram diferentes do que
  já estava no estado (`linhasQueMudaram`, comparação de conteúdo sem depender
  da ordem das chaves) e grava só essas: `saveInventory` com
  `skipSqlAssetsInsert` e um `persistAssetsBatch` do subconjunto. Se nada mudou,
  não há escrita nenhuma.

### Corrigido — o tempo real reconcilia o que perdeu (H1 · Fase 4)

- **O que era:** o canal era o caminho com janela de perda. Um evento de ativo
  que este aparelho tinha pendente era **descartado por inteiro** («o pull
  seguinte resolve»), por isso a conferência que outro auditor acabara de gravar
  não aparecia aqui; e os eventos emitidos enquanto o WebSocket esteve em baixo
  não voltam a ser entregues — ficavam perdidos até ao pull seguinte, que podia
  ser horas depois. A linha crua do canal também entrava no estado sem
  mapeamento (`gps_lat`/`data_leitura` em vez de `latitude`/`_dataLeitura`).
- **Agora:** o evento passa pelo `mapCloudAssetRow` e, com pendência local, pelo
  merge por campo do pull (`utils/realtimeAtivos`): a conferência e o ponto de
  GPS ficam com a leitura mais recente e o resto do registo continua a ser deste
  aparelho. Ao reconectar (segundo `SUBSCRIBED`), o app relê
  `assets` com `updated_at > checkpoint` (`fetchAssetsChangedSince`) e aplica o
  mesmo merge do delta (`mergeDeltaPull`). O checkpoint começa no último pull e
  só avança com o carimbo da nuvem; se a leitura falhar, não avança e a próxima
  reconexão repete a janela. A blindagem trava também a reconciliação.

### Corrigido — conflito por campo na subida (H1 · Fase 2)

- **O que era:** a descida já decidia a conferência e o ponto de GPS por tempo
  (`utils/mergePorCampo`), mas o envio não: o ciclo de fundo montava o payload
  inteiro e o `ON CONFLICT DO UPDATE` gravava todas as colunas. Um aparelho com
  a fila parada (recuo, app fechado, offline) apagava na nuvem a conferência —
  autor e data — ou o ponto que outro auditor gravou depois: a leitura mais
  **antiga** é que ficava.
- **Agora:** antes do envio, o ciclo lê numa única consulta o estado remoto das
  chaves que vão subir (`fetchCloudConflictRows`) e decide grupo a grupo
  (`utils/conflitoSubida`): a conferência (`conferido`, `auditor`,
  `data_leitura`, `status`) e o ponto (`gps_lat`/`gps_lng`) só sobem quando a
  leitura deste aparelho não é mais antiga do que a da nuvem. Quando a nuvem
  vence, os campos saem do payload (a coluna remota fica intacta) e o registo
  local adota os valores da nuvem na mesma escrita de `_is_synced = 1`.
  O conflito fica na trilha (`SYNC_CONFLICT`), com a mesma janela das outras
  recusas. Falha da leitura remota = envio como antes.

### Corrigido — a blindagem física trava os dois sentidos (H1 · Fase 3)

- **O que era:** `is_system_locked` (o «Pronto para Campo» do Gestor de Base)
  só fechava a subida — e por via do modo forçado a INTERNAL no arranque. Com o
  app já aberto, o ciclo de 60 s continuava a enviar, e o realtime aplicava a
  linha da nuvem ao estado e ao disco a cada evento. A base de campo mexia-se
  por baixo de quem estava a contar.
- **Agora:** a chave tem uma regra só (`utils/systemLock`) e é consultada onde a
  rede toca nos dados: `pushGate` (fila de ativos, fotos, campanhas, trilha e
  `syncAssetsToCloud`), `syncFromCloud` (descida) e os dois canais de realtime
  (evento a evento, porque a blindagem pode ser ligada com a subscription já
  aberta). A grafia da chave não muda: só `'true'` fecha.

### Documentado — escritas por save e recuo no aparelho (A.5)

- **Contagem fixada em teste:** o critério «escritas por save: de 5 para 3» da
  Etapa A passa a ter prova executável. `dexieCacheUnico` conta por passo as
  escritas de um save completo — config no Dexie, ativos no Dexie, config
  cifrada — e exige **3**; com o espelho legado ligado exige **4**; com 2.500
  ativos exige as mesmas 3 (o espelho em lotes, que escrevia de 1000 em 1000,
  já não corre).
- **Runbook do operador:** `docs/RUNBOOK-RECUO-PERSISTENCIA.md` documenta
  `gbr_read_from_dexie_first` e `gbr_legacy_assets_mirror` — o que cada uma
  devolve, as quatro combinações, como as escrever e confirmar no aparelho, e a
  armadilha de ler pelo blob com o espelho desligado.

### Alterado — fim da escrita dupla do inventário (Dexie como cache, blob como recuo)

- **O que era:** cada `saveInventory` cifrava o inventário inteiro e gravava-o
  no localforage **e** nas tabelas do Dexie — e, no modo interno, as mesmas
  linhas ainda voltavam a `local_assets` pelo espelho em lotes. Três escritas
  do mesmo conjunto, com o custo do `encrypt` da base toda em cada autosave.
- **Agora:** o Dexie é o cache e a fonte de leitura. O blob cifrado dos ativos
  só é escrito quando é a única cópia: falha da escrita no Dexie, chave
  `gbr_legacy_assets_mirror=1`, ou um save que não escreve ativos no cache e o
  cache ainda vazio (nos pulls o download grava-os antes). A config (pequena)
  continua no cache cifrado. O espelho em lotes que regravava `local_assets`
  saiu.
- **Leitura invertida:** o arranque lê o cache primeiro — no modo oficial
  escopado ao contrato da sessão, para não mostrar linhas de outro contrato — e
  o blob cifrado passa a ser o recuo das instalações antigas.
- **Recuo sem nova release:** `gbr_read_from_dexie_first=0` devolve a leitura
  antiga pelo blob e `gbr_legacy_assets_mirror=1` volta a gravar o espelho
  cifrado a cada save (é a «release de fallback» da agenda).
- **Restauro:** `restoreInventory` passa a gravar também no cache Dexie; sem
  isso o arranque seguinte (que lê o cache) voltava à base antiga.
- **Backup e limpeza:** `backupInventory`, `clearInventory` e
  `clearMultipleInventories` usam o cache quando o blob já não existe (antes,
  sem blob, o backup falhava e a limpeza parcial não fazia nada).
- **Testes:** `dexieCacheUnico` (11).

### Alterado — checksum de integridade fora do caminho crítico

- **O que era:** `saveInventory` calculava o SHA-256 da base inteira antes de
  gravar, e `loadInventory` voltava a calculá-lo em cada arranque só para um
  `logger.warn` quando divergia. Em 12k ativos, o mesmo hash era pago duas vezes
  no caminho mais quente da app — e o segundo não decidia nada.
- **Agora:** o hash é calculado **depois** de o save estar gravado, em ocioso
  (`scheduleIdle`), e guardado em `…_integrity` ao lado do cache, fora da config
  cifrada (que já não leva `_integrity_hash`). Um save posterior invalida o hash
  atrasado. A carga deixou de re-hashear a base.
- **Diagnóstico:** `checkInventoryIntegrity` compara sob pedido o hash do último
  save com o conjunto atual e devolve `confere` / `divergente` / `sem-registo` /
  `erro`; o botão «Integridade» passa a mostrar esse veredicto — com a nota de
  que conferências incrementais posteriores tornam a divergência esperada — em
  vez de confirmar sempre. Os checksums por tabela do pacote de segurança (F7)
  não mudam.
- **Testes:** `integrityOffCriticalPath` (8).

### Corrigido — «Nova Localidade» grava no índice e aparece na lista

- **O local criado no ENDEREÇO FÍSICO passa a existir para escolha:**
  `localDb.assets.ensureLocalAddress` grava a localidade no índice `addresses`
  (contrato + filial + `codigo_endereco`) em vez de ficar só em
  `app_manual_locations`/localStorage. O `AddressSelector` recarrega a lista
  depois de gravar, e uma falha de escrita fica visível no modal (que não fecha
  como se tivesse criado).
- **Registo aditivo, sem esconder localidades:** como `getLocationsWithStats`
  só deriva localidades dos ativos quando `addresses` está vazia, gravar uma
  linha isolada trocava a lista inteira por ela. As localidades já visíveis são
  fixadas no índice antes de a nova entrar.
- **Mesma filial em duas grafias:** a leitura do índice passa a unir o caminho
  exato com a varredura tolerante (`010101 CICOPAL GO` ×
  `010101_CICOPAL_GO`), em vez de parar no primeiro grupo; antes a localidade
  criada numa grafia podia não aparecer na consulta feita pela outra.
- Provas: `src/__tests__/localAddressCreate.test.ts` e
  `src/__tests__/addressSelectorCreateLocation.test.tsx`.

### Corrigido — uma única seleção de endereço na esteira do inventário

- **Fim da duplicação ENDEREÇO FÍSICO → MAPEAMENTO:** o `AddressSelector` passa a
  ser o seletor único. Ao escolher o local, o `App.tsx` entra em `INVENTORY` já
  com o endereço, e o `Inventory` deixou de renderizar a fase de seleção interna
  (lista, busca de local e `getLocationsWithStats` repetidos).
- O botão **«Nova Localidade»**, o aviso **«GPS Âncora Pendente»** (com
  «Reconfigurar Âncora (MAPA)») e o banner de modo offline passam para o
  `AddressSelector`, sem perda de funcionalidade. O modo imersivo continua a ser
  ativado na escolha do local.
- O estado `isInventorying` (`app_is_inventorying`) desaparece: já não existia
  segunda fase para o distinguir.
- `docs/TELA_INVENTARIO.md` e `docs/COMPONENTS_MAP.md` deixam de descrever duas
  fases de seleção na mesma esteira.

### Adicionado — guarda contra o regresso do espelho local `assets`

- `npm run verify:assets-removida` (passo próprio no CI) falha se o código
  voltar a usar `db.assets`, `.table('assets')` ou `mirrors.assets`, se o
  schema declarar a tabela, se `MirrorCounts` voltar a contar três espelhos ou
  se os docs voltarem a apresentar `assets` como tabela local («três
  espelhos», linha de tabela, `db.assets`).
- Isenções explícitas: `CHANGELOG.md`, os docs de decisão/análise anteriores à
  A.3a.4, linhas de remoção («saiu na v11»), `public.assets`/`table_name` da
  auditoria, a tabela de versões do `docs/SCHEMA_BASELINE.md` e o upgrade v5.
  `localDb.assets` continua válido: é fachada de escrita para `ativos` +
  `local_assets`, não a store removida.
- Prova da própria guarda: `src/__tests__/verificaAssetsRemovida.test.ts`
  (detecta as regressões e aceita os históricos).

### Alinhado — A.6: contagens, limpeza de cópias e reset no contrato de duas tabelas

- Provas fixam o contrato de `local_assets` + `ativos` nas três rotinas do A.6:
  `countAssetMirrors` não devolve campo `assets`, o relatório de
  `assetMirrorCleanupService` percorre só essas duas tabelas e o
  `localBaseReset` confirma que a store removida na v11 não está no schema.
- Comentários e mensagens do Gestor de Base deixam de falar em «três espelhos».

### Documentado — fim do terceiro espelho local e filtro de auditoria da nuvem

- `docs/SPEC.md`, `docs/ARCHITECTURE.md`, `docs/MIGRACAO_HIBRIDA.md`,
  `docs/LIMPEZA_COPIAS_EXATAS.md`, `docs/VISAO_MALHA_AUDITORIA_CAMPO.md` e
  `docs/PERFORMANCE_SINCRONIZACAO.md` deixam de tratar `assets` como tabela
  local: a store saiu na `version(11)` e as contagens/transações usam
  `local_assets` + `ativos`. A tabela `assets` que resta é a da nuvem
  (`public.assets`).
- `fetchAssetAuditLogs` (`services/supabaseService.ts`): documentado o filtro
  `table_name in ('assets','ativos','local_assets')` — os três nomes são o
  histórico real do campo (carga/eventos na nuvem, tabela local atual e espelho
  legado), não um resto da store removida.

### Corrigido — carga da planilha: tenantid por linha, filial única e órfãs

- **`tenantid` em cada linha:** a carga passa a bloquear quando qualquer linha
  preenchida vem sem `tenantid` e a mensagem nomeia as linhas do arquivo
  (1 = cabeçalho). Antes só bloqueava com a coluna vazia em todas as linhas, e
  uma linha isolada entrava com a chave composta `['', primarykey]`.
- **Filial única:** `injetarDadosEmLotes` passa a resolver a filial pela mesma
  cadeia das outras vias (`filial` → `unidade` → `unit` → `unitid` → `unit_id` →
  unidade do operador). A identidade derivada usa a filial, por isso a mesma
  planilha importada por vias diferentes criava registos novos.
- **Órfãs da reimportação:** a reconciliação deteta os registos que ficaram na
  base com a identidade antiga da mesma `source_primarykey` (mesmo contrato e
  filial), regista-os em `audit_logs` (`orphans`/`orphanKeys`) e no terminal do
  Gestor de Base. Nenhum registo é apagado automaticamente.

### Adicionado — runbook de medição do A.3a.0

- `docs/RUNBOOK-A3a0.md`: procedimento para o operador medir a base real no
  aparelho (linha de base F0, pacote F7 com checksum por tabela,
  `navigator.storage.estimate()`, arranque Android × PWA, `save` com 1 e 300
  ativos) e preencher a coluna «Base» de §8. Sem alterações de código.

### Adicionado — trilha de diretório no telemóvel

- **O que era:** a pasta que o operador percorria para escolher a planilha da
  base era descartada. Cada rotina gravava numa pasta fixa
  (`GBR_KARDEK_DATA`), o vínculo antigo vivia em `sessionStorage` (morria ao
  fechar a app) e o cartão «Vincular Pasta e Ver Planilhas» pedia uma segunda
  navegação que nada acrescentava.
- **Agora:** a pasta da planilha passa a ser a **Trilha de Diretório** — o
  endereço físico do app no aparelho, gravado de forma persistente e mostrado
  no Gestor de Base (com a origem e a data da captura). É por ela que o app
  grava e procura: pacote de backup verificado, espelhos do inventário e
  snapshot da carga.
  Sem permissão na pasta escolhida, a gravação cai para Documentos e para o
  armazenamento do app, sempre a devolver o caminho real usado.
- **Cartão removido:** «PLANILHA DA PASTA — VINCULAR PASTA E VER PLANILHAS» saiu;
  no telemóvel a barreira de pasta antes de abrir o Gestor também saiu (o
  WebView não tem `showDirectoryPicker` e a trilha nasce dentro do Gestor).
- **Testes:** `directoryTrailService` (9) cobre a conversão dos caminhos SAF
  (`tree`/`document`), a persistência da trilha e a ordem de gravação
  trilha → Documentos → app, incluindo leitura e o caso Web.

### Corrigido — export do pacote de backup no telemóvel

- **O que era:** no APK o «EXPORTAR PACOTE VERIFICADO» só disparava um
  `<a download>` do WebView. O Android ignora esse download e o operador ficava
  sem ficheiro nenhum — e sem saber onde procurá-lo.
- **Agora:** no nativo o pacote é escrito pelo Filesystem em
  `GBR_KARDEK_DATA/GBR_SECURITY_EXPORT_v<schema>_<data>.dat`, primeiro nos
  Documentos e, sem permissão, no armazenamento do app. O nome é datado (um
  export novo não apaga o pacote antigo que o restauro precisa) e o caminho
  aparece no toast, no terminal e por baixo do botão. A Web continua a
  descarregar `.json`/`.dat`.

### Segurança — tabelas legadas e de controlo patrimonial

- **O que era:** nenhum script cobria `tenants`, `filial`, `camposAlterados`,
  `unit_gps_data` nem o módulo patrimonial (`chart_of_accounts`,
  `asset_groups`, `ncm_classifiers`, `asset_movements`,
  `asset_depreciation_history`, `log_inventario_termico`). Se essas tabelas
  existirem na base, mantinham o `p_all` original — legíveis e escrevíveis com
  a anon key.
- **Agora:** `docs/supabase_rls_tabelas_legadas.sql` executa em três passos:
  (1) dois `REVOKE` que fecham o `anon` em **todas** as tabelas/views e
  sequências de `public`, sempre válidos; (2) uma consulta **geradora** (só
  leitura) que devolve o DDL exacto para as tabelas que a base tem, condicionado
  à existência da tabela e da coluna `tenantid`; (3) o DDL gerado, para revisão
  antes de executar. `tenants`/`filial`/`camposAlterados` ficam com RLS e sem
  política (nega tudo — o app só as menciona na validação do interceptor);
  `unit_gps_data` e as cinco do módulo patrimonial ficam com `p_tenant_all` por
  `tenant_visible`; a telemetria `log_inventario_termico` (sem contrato) só
  aceita INSERT autenticado, sem SELECT. Sem blocos `DO`, para que um fragmento
  enviado pelo editor não apanhe um `IF` solto (42601 já observado).
- **Rede de segurança:** `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon` e
  `... ALL SEQUENCES ...` — mesmo uma tabela que nenhum script conheça deixa de
  ser alcançável pelo anon (views incluídas, que são "tables" para GRANT).
- **Views:** o script não altera views às cegas; o bloco AUDITORIA lista-as com
  `security_invoker` e gera o `ALTER VIEW ... SET (security_invoker = true);`
  de cada uma, mais matviews, grants e funções executáveis por `anon`.
- **Testes:** `rlsTabelasLegadas` fixa o fecho condicional, a ausência de
  `p_all`, as políticas por contrato, o INSERT-only da telemetria e a auditoria.

### Segurança — RLS das tabelas de operação

- **O que era:** `inventory_config`, `unit_configs`, `audit_logs`, `locations`,
  `campaigns`, `campaign_snapshots`, `asset_logs` e `base_generation` ainda
  tinham `p_all` para `anon`: a anon key lia (e apagava) a âncora GPS de todas
  as filiais, a config/âncora de cada unidade, a trilha de auditoria completa,
  as campanhas e os laudos fechados, o histórico por ativo e as localidades de
  qualquer contrato.
- **Agora:** `docs/supabase_rls_tabelas_restantes.sql` (e a secção 7-C do
  bootstrap) troca o `p_all` por políticas só para `authenticated`, limitadas
  ao contrato do perfil por `tenant_visible()` — `role = 'MASTER'` continua a
  atravessar contratos e um perfil ainda sem contrato só alcança linhas sem
  contrato. `anon` perde o privilégio de tabela nas sete.
- **Append-only:** `audit_logs`, `asset_logs` e `campaign_snapshots` só têm
  SELECT e INSERT — sem política de UPDATE/DELETE, o PostgREST não reescreve
  nem apaga a trilha nem o laudo. A grafia legada `tenant_id` (triggers criados
  fora do repositório) é copiada para `tenantid` por um trigger `BEFORE INSERT`
  que a lê via `to_jsonb(NEW)`: as políticas não a referenciam, porque numa base
  sem essa coluna o script rebentava com 42703. A fila de auditoria passa a
  `ignoreDuplicates` (`ON CONFLICT DO NOTHING`), para o reenvio idempotente não
  exigir UPDATE. `base_generation` fica só de leitura; a escrita continua no
  SQL de reset.
- **Aplicação:** o ficheiro é autónomo (recria as funções de que precisa) e cada
  instrução está completa numa só linha, para o SQL Editor do Supabase e para
  editores que executam por linhas/trechos. As políticas não referenciam
  `tenant_id`; a grafia legada é copiada para `tenantid` por um trigger
  `BEFORE INSERT` que a lê via `to_jsonb(NEW)` (sem 42703 onde a coluna não
  existe).
- **Cobertura:** com `unit_configs` incluído, não fica nenhuma tabela do app
  com `p_all` para `anon`. `tenants`/`filial`, se existirem na base, são fora do
  app e devem ser revistas à parte.
- **Testes:** `rlsTabelasRestantes` fixa a ausência de políticas para `anon`, a
  regra de contrato, a trilha append-only, o `ignoreDuplicates` da fila e a
  paridade com o bootstrap.

### Segurança — RLS de assets e user_permissions

- **O que era:** `public.assets` e `public.user_permissions` continuavam com
  `p_all` para `anon`: a base de qualquer contrato era legível e apagável sem
  sessão, e ainda se liam os e-mails, papéis, contratos e filiais de todos os
  utilizadores.
- **Agora:** `docs/supabase_rls_assets_permissoes.sql` (e a secção 7/7-A do
  bootstrap) troca o `p_all` de `assets` por `p_tenant_all`, só para
  `authenticated` e limitada ao contrato do perfil; `role = 'MASTER'` (dono
  global) mantém a visão entre contratos. Em `user_permissions`, `anon` perde o
  privilégio de tabela e o login por username passa pela RPC
  `email_by_username(text)` — devolve só o e-mail, por igualdade exata. Cada
  utilizador lê e corrige a própria linha (o app sincroniza o `id` com o Auth);
  uma guarda `BEFORE INSERT OR UPDATE` impede que se torne ADMIN, mude de
  contrato ou entre noutro tenant, e um ADMIN só gere os utilizadores do seu
  contrato.
- **Auto-registo:** o trigger `handle_new_user()` deixou de ler `role`,
  `is_admin`, `tenantid`, `filial` e `units` do `raw_user_meta_data` (escrito
  pelo cliente do signUp, portanto forjável com a anon key) — era assim que o
  ecrã de registo entrava como ADMIN no contrato de outra pessoa. O perfil nasce
  sempre AUDITOR, sem contrato e sem `is_admin`; só username e nome vêm do
  metadata. O vínculo ao contrato passa a ser dado por um administrador, já com
  a conta criada. O ecrã de registo diz isso mesmo.
- **Testes:** `rlsAssetsPermissoes` fixa a ausência de políticas para `anon`, a
  RPC, a guarda de colunas, o trigger de auto-registo e a paridade com o
  bootstrap.

### Segurança — bucket de fotos privado e Kardex fechado

- **O que era:** o bucket `asset-photos` era público e o app gravava em
  `_photoUrl` o URL `/object/public/...`: quem tivesse o link lia a evidência
  fotográfica de qualquer contrato. A tabela `asset-photos` tinha `p_all` para
  `anon` e o Kardex aceitava `?d=` — o ativo inteiro (descrição, série, valores,
  endereço) em base64 no URL — e consultava a nuvem por etiqueta **sem**
  tenantid quando não havia sessão.
- **Agora:** `docs/supabase_privacidade_storage.sql` (e a secção 7-B do
  bootstrap) fecha o bucket, cria quatro políticas em `storage.objects` que só
  dão acesso à pasta do tenant do utilizador autenticado
  (`photos/{tenantid}/...`), troca o `p_all` de `asset-photos` por
  `p_tenant_all` e move os backups automáticos legados para dentro dessa pasta.
  O app guarda o **caminho** no bucket e assina a URL (`createSignedUrl`, 1 h)
  na altura de mostrar (ficha e impressão); o upload devolve caminho, o delete
  aceita caminho ou URL antigo e o backup passa a gravar em
  `photos/{tenantid}/backups/...`. O `?d=` foi removido (o URL é limpo) e o
  `?etq=` só consulta a nuvem com o tenant do utilizador.
- **Testes:** `photoStoragePrivado` fixa a extração do caminho nos três
  formatos de URL, o TTL, o SQL e a ausência de `getPublicUrl`/`?d=`.
- **Revisão pós-commit:** o backup automático normaliza o tenant (o perfil pode
  trazer uma lista — `photos/A,B/...` violava a política) e a fila de fotos
  passou a gravar em `photos/{tenantid}/...`; o SQL move também as fotos antigas
  guardadas fora dessa pasta.

### Adicionado — selo global de base e sincronização

- **O que era:** o modo ativo só era legível em duas telas (cartão «Modo de
  Base» e barra amarela do Gestor). Fora delas, nada dizia se o aparelho
  operava em Base Local ou na Base Oficial, nem se havia fila por subir.
- **Agora:** um selo fixo e discreto no canto inferior esquerdo acompanha todas
  as telas do shell: a primeira luz diz **Base Local** (vermelha, nada sai do
  aparelho) ou **Supabase** (verde). A segunda é a da sincronização — verde
  quando está tudo enviado, âmbar a piscar enquanto sincroniza ou com fila
  pendente, vermelha sem rede ou com o envio parado, e cinza em Base Local (a
  nuvem está desligada por desenho, não é falha). Não intercepta toques.
- **Testes:** `baseModeBeacon` (10) fixa a regra da luz e o selo nos cinco
  estados.

### Alterado — «Modo de Base» guiado, offline-first e cartões passivos

- **O que era:** com a blindagem física («Pronto para Campo», `PROTEGIDO`), o
  botão «VALIDAR SOBERANIA» gravava `is_system_locked` e o arranque forçava
  BASE LOCAL. Ao escolher Base Oficial, o diálogo anunciava «MODO NUVEM»; no
  reload, todas as telas voltavam a dizer BASE LOCAL — a troca nunca valia.
- **Base Oficial, sem adivinhação:** build sem chaves do Supabase recusa a
  troca; **sem internet a troca é recusada de imediato** («Você está sem
  internet. Conecte-se a uma rede de dados ou Wi-Fi para acessar a Base
  Oficial») sem alterar a blindagem nem o modo atual. Online e blindado, **um
  único modal** explica que a blindagem local será pausada; ao confirmar, o app
  remove `is_system_locked` e a chave de integridade, registra «Blindagem física
  removida automaticamente na troca para Base Oficial», avisa as telas abertas e
  ativa a Base Oficial na sequência — sem segundo modal.
- **Base Local, resiliente:** a troca funciona online e offline, encerra o modo
  oficial e **sela o aparelho nos bastidores** (`is_system_locked` + chave de
  integridade, auditoria «Blindagem física aplicada automaticamente na troca
  para Base Local»), sem cliques extra. Na reconexão, o pendente é tratado em
  segundo plano (fila da nuvem quando aplicável; gravação física em Base Local),
  com log e sem interromper o operador.
- **Fecho determinístico:** o fim do fluxo guiado já não depende de um
  `setTimeout(350)`. A auditoria do desbloqueio e a da troca são aguardadas
  (com teto de 2 s para o utilizador nunca ficar preso se o IndexedDB bloquear),
  o diálogo fecha com commit síncrono no DOM e só então a app reinicia — o
  evento de auditoria deixa de se perder no reload.
- **Cartões 100% passivos:** saíram «VALIDAR SOBERANIA» e «Desbloquear
  blindagem». Os cartões «Status de Blindagem» e «Vínculo de Diretório» só
  refletem o estado real (PROTEGIDO/MONITORANDO, ONLINE/OFFLINE/SINCRONIZANDO);
  o selo global continua a mostrar base e sincronização em todas as telas.
- **Invariantes:** nunca se sela com a Base Oficial ativa e nunca se inicia a
  troca para a nuvem sem rede ou sem chaves do Supabase.
- **Placar do Gestor:** em BASE LOCAL ou com blindagem ativa o cartão do
  protocolo SRE já não dispara uma leitura à nuvem que ficava eternamente em
  «CONSULTANDO»; mostra `SUPABASE n/d · não consultada (base local)` e regista
  no terminal que nenhuma chamada foi feita.
- **Testes:** `sreProtocol` (5) cobre o estado de Base Local no placar;
  `baseModeTransition` (6) fixa a decisão do seletor, `sovereignty` (4) o
  selo/remoção e o evento, `baseModeRestart` (4) a ordem auditoria → fecho →
  reinício, `cartoesStatusPassivos` (2) a ausência de botões, e o E2E `modoBase`
  cobre offline, o modal único, o selo automático e os cartões passivos.


### Adicionado — selo de geração da base

- **O que era:** o reset da nuvem só limpava o aparelho onde «Preparar Nova Carga»
  era corrido. Um segundo aparelho com a base antiga reenviava as chaves velhas no
  primeiro sync e repovoava a tabela `assets` — em silêncio, porque a nuvem não
  tinha como saber que aquela geração já não valia.
- **Agora:** `public.base_generation` (uma linha, `generation` uuid + `seq`) dá
  identidade à geração corrente; o aparelho espelha-a em `localStorage` e
  `exigirGeracaoBaseCorrente` compara antes de qualquer upsert nos dois caminhos
  que escrevem em `assets` (`syncAssetsToCloud` e a fila
  `processDataSyncQueue`). Geração igual segue;
  base local vazia ou primeira geração (rollout) adota; qualquer outra diferença
  bloqueia o envio com aviso na barra de sincronização e pede «Preparar Nova
  Carga». Falha aberta: sem tabela, sem rede ou resposta inválida o envio segue
  sem portão (projetos que ainda não correram o bootstrap novo), com tecto de
  4 s na leitura para um pedido pendurado não travar a fila.
- **Restauro depois de um reset:** o pacote não leva selo e ficava bloqueado para
  sempre. O Gestor de Base ganhou «Adotar geração atual» — confirmação explícita,
  não apaga nem envia nada, grava o selo da nuvem e limpa o aviso; a mensagem de
  bloqueio passou a apontar esse caminho quando houve restauro.
- **Ecrã em branco no arranque/login:** o ramo do boot que decide a sessão
  repetia a lógica à mão em vez de usar `resolveSessionAfterCloudCheck`, por isso
  um `getSession()` lento apagava o login local recém-concluído. Passou a usar o
  helper (que relê o cache depois do await) e os três caminhos de LOGIN forçado
  escrevem `#/login` — sem rota para o ecrã conduzido pelo estado, a página ficava
  vazia.
- **Operação:** o § 2-B de `scripts/reset-test-database.sql` gira o selo depois
  do bootstrap; ver `docs/GERACAO_BASE.md`.
- **Testes:** `baseGeneration` (16), 8 em `syncAssetsToCloudGuard` (guarda +
  adoção explícita) e o encaixe na fila em `syncPushQueue`.

### Adicionado — reset da base de teste e preparação para nova carga

- **O que era:** reiniciar a base de teste no Supabase exigia cirurgia manual
  de tabelas e índices, e o aparelho continuava com as linhas da carga anterior.
  O primeiro sync reenviava tudo e anulava o reset da nuvem; a fila durável da
  âncora podia ainda empurrar uma âncora de um contrato já reiniciado.
- **Agora:** `scripts/reset-test-database.sql` dropa as tabelas de
  inventário/auditoria que o bootstrap recria (com autorização explícita,
  `auth.users` e `user_permissions` intactos por omissão) e deixa a recriação
  para `docs/supabase_bootstrap.sql`; as tabelas sem DDL no repositório ficam
  mantidas salvo autorização própria. No Gestor de Base, «Preparar Nova Carga»
  limpa o inventário local, os três espelhos, os endereços, a trilha e o espelho
  virtual, e remove a fila `gbr_unit_config_pending`.
- **Testes:** `freshLoadReset` (4).

### Adicionado — recuperação de senha e diagnóstico de erros de login

- **O que era:** quem esquecia a senha não tinha saída própria — só o «Redefinir
  Acesso», que limpa o estado local e não envia e-mail. O link de recuperação do
  Supabase abria uma sessão e a app entrava como login normal, sem ecrã para
  definir a senha nova. E a resposta real do GoTrue (`Invalid login
  credentials`) não casava o teste `invalid credentials`, por isso o formulário
  mostrava o texto cru em inglês.
- **Agora:** «Esqueci a senha» no login pede o e-mail pelo `resetPassword`
  existente e confirma o que é verificável (o pedido foi aceite; se a conta
  existir, o link chega). O link de recuperação passa a ser reconhecido antes de
  o supabase-js consumir o hash, abre o ecrã «Definir Nova Senha», grava com
  `auth.updateUser` e encerra a sessão temporária; no APK o e-mail aponta para o
  deep link `com.gbr.kardek://recovery` (guia em
  `docs/RECUPERACAO_SENHA_MOBILE.md`). Os erros de login passam a distinguir
  credencial inválida de e-mail por confirmar, mostram o código do Auth, o ref do
  projeto Supabase em uso e a última recusa no próprio formulário, e registam
  uma linha `[Login]` no log do SRE com os mesmos campos (a senha nunca entra).
- **Testes:** `loginErrors` (11), `supabaseProjectRef` (3), `passwordRecovery`
  (4), `recoveryLink` (8) e `recoveryPasswordScreen` (5), mais 3 casos de
  «Esqueci a senha» em `loginFluxoUnico`.

### Adicionado — pacote de backup exportável com hash verificado (F7)

- **O que era:** o export de segurança já levava contagem e checksum SHA-256 por
  tabela, mas nada selava o pacote inteiro e o restauro escrevia sem verificar
  nada — um ficheiro corrompido ou editado à mão substituía o trabalho de campo
  em silêncio. E não havia botão para o exportar: o serviço só era exercido nos
  testes.
- **Agora:** o formato v1.1 sela o pacote com `packageChecksum` (SHA-256 do corpo
  canónico, com as tabelas ordenadas por nome). `verifySecurityExport` confere a
  contagem de cada tabela e o hash do pacote — o hash já cobre os registos, por
  isso não recalcula o SHA-256 tabela a tabela; `restoreSecurityExport` corre
  essa verificação **antes da primeira escrita** e recusa o pacote inteiro
  quando algo não bate. «EXPORTAR PACOTE VERIFICADO» está no Gestor de Base e na
  **Gestão e Manutenção** (junto ao backup), com um ponto único de montagem e
  verificação: só descarrega o `.json`/`.dat` depois de a verificação passar, e
  o resultado mostra o total de registos, a versão do schema e o início do hash.
- **Restauro (2/2):** «RESTAURO DO PACOTE DE BACKUP» no Gestor de Base — seleciona
  o `.json`/`.dat`, apresenta o relatório de `verifySecurityExport` (schema, data
  do snapshot, total de registos, SHA-256 do pacote e contagem por tabela) e só
  habilita o restauro quando o pacote confere. A base só é substituída depois da
  confirmação explícita; o resultado lista as tabelas restauradas e as puladas
  (ausentes na base-alvo). Um ficheiro que não é JSON válido é recusado na
  leitura, sem tocar na base.
- Testes: `securityPackageRestore.test.tsx` cobre os três caminhos do ecrã —
  pacote íntegro restaurado só depois da confirmação, pacote adulterado recusado
  no relatório (base-alvo intacta) e ficheiro que não é JSON.
- Testes: `securityExport.test.ts` cresce de 6 para 12 casos — pacote selado e
  verificado, export verificado com o total de registos, registo adulterado
  (recusa sem tocar no destino), contagem que não bate com os registos, hash do
  pacote substituído e hash de forma inválida (`checksum_error`), que antes
  compararia igual a si próprio e passaria sem selo.

### Corrigido — a âncora GPS volta noutro aparelho (F5)

- **O que era:** a âncora marcada no `UnitConfigurator` só chegava à nuvem se a
  gravação coubesse naquele instante. Sem rede, em BASE LOCAL ou com o servidor
  a recusar, a âncora ficava no aparelho e nunca era reenviada: reconectar não
  bastava e a filial continuava em «FALTA ÂNCORA GPS» nos outros aparelhos.
- **Agora:** quando a nuvem não confirma, a âncora entra numa fila durável
  (`gbr_unit_config_pending`, uma entrada por filial com a posição mais
  recente) e sobe no arranque seguinte (`fetchUnitConfigs`) e quando a rede
  volta (`online` no `App`). Em BASE LOCAL a fila espera sem uma única chamada
  de rede — a base local continua hermética (F1). Uma âncora revogada na nuvem
  sai da fila em vez de ser reposta. O envio só é dado por confirmado quando
  `inventory_config` **e** `unit_configs` (âncora + regras da unidade) aceitam
  a gravação.
- Testes: `ancoraPendente` cobre a fila (unidade única, coordenada inválida,
  lixo no storage) e `ancoraEntreDispositivos` prova o percurso sem rede →
  reconexão → outro aparelho com storage vazio, incluindo o reenvio no arranque
  e a recusa em modo BASE LOCAL.

### Corrigido — a confirmação ao sair só aparece com escritas por enviar

- **O que era:** o `beforeunload` pedia confirmação sempre que houvesse ativos
  carregados (`inventory.assets.length > 0`). Com a base toda sincronizada o F5
  abria o diálogo nativo na mesma e, sem resposta, a recarga nunca commitava —
  num build de produção isso parece um separador «preso».
- **Agora:** a guarda conta o que as filas ainda não subiram — ativos não
  sincronizados, fotos na fila de envio e eventos da trilha por enviar (estes
  só quando `canPushToCloud`, para a contagem não ficar presa em BASE LOCAL ou
  no browser). Sem pendências, fechar e recarregar seguem sem diálogo; a chave
  `__gbr_allow_reload` continua a deixar o próprio app recarregar-se.
- Teste: `guardaSaida` cobre a regra (base sincronizada, cada fila isolada,
  soma robusta a lixo), a mensagem no singular/plural e o contrato com o
  `App.tsx` (a guarda deixa de decidir por `inventory.assets.length`).

### Corrigido — a URL passa a mandar na navegação (F5 cai no ecrã certo e o «voltar» funciona)

- **O que era:** o hash da URL era só de escrita. Com sessão válida, um F5 em
  `#/audit-logs` ancorava sempre no contrato de trabalho (`#/contexto`), porque
  o arranque decidia a tela pela sessão sem olhar à URL; e o «voltar/avançar» do
  browser mudava o hash sem mudar o ecrã (só um separador novo recuperava a
  navegação à mão).
- **Agora:** `telaDoHash` lê a rota (`#/audit-logs`, `#/contexto/`,
  `#/audit-logs?aba=x`, `#/asset/<etiqueta>`) como inverso de `screenToPath`; o
  arranque ancora a pilha nessa tela (`historicoDeAncoragem`), com o contrato
  por baixo para o «voltar» ter destino, e sem sessão uma rota profunda
  continua a pedir login; um `hashchange` corta ou empurra a pilha
  (`proximaPilha`) e o ecrã acompanha. As telas com `<Route>` própria no
  `App.tsx` (`/login`, `/menu`, `/db-manager`, `/dashboard`) ficam de fora: a
  URL já as desenha e pôr o estado a segui-las acionava os guards de unidade
  (o dashboard era rebatido para o contrato). A escrita estado → URL ficou em
  `escreverHash`, que não duplica a entrada atual.
- Testes: `navegacaoHash` cobre o inverso de `screenToPath`, as rotas com
  prefixo/barra/query, a âncora e o «voltar/avançar»; `sessionPersistence` ganha
  o F5 numa tela profunda e o controlo sem sessão.

### Corrigido — arranque à prova de um módulo que não chega (F5)

- **O que era:** com o servidor a devolver `503` na rajada de pedidos de um F5,
  o `import()` de `App.tsx` rejeitava com «Failed to fetch dynamically imported
  module» e o `ErrorBoundary` mostrava «Ops! Algo deu errado» — mas o loader do
  `index.html` (`position: fixed; z-index: 9999`) ficava por cima até aos 95 s,
  com o botão «Recarregar» inalcançável. Além disso o `React.lazy` era criado
  dentro do render (novo tipo a cada render → remontagem do `App` inteiro) e um
  único `503` matava o arranque sem segunda tentativa. O vigia de 6 s limpava
  `isInitializing` e `sqliteStatus`, mas não `authLoading` — um init travado
  deixava o splash para sempre. E o Dexie (8 versões) não tratava
  `blocked`/`versionchange`: uma aba antiga segurava a base e o F5 ficava à
  espera indefinidamente.
- **Agora:** o `React.lazy` vive no escopo do módulo e repete a falha de rede
  três vezes com espera crescente; `vite:preloadError` e o `ErrorBoundary`
  recarregam uma única vez (janela de 20 s em `sessionStorage`, sem ciclos), o
  loader sai do caminho no erro e o fallback estático cai para 20 s; o vigia do
  arranque limpa os três sinais do splash, `authLoading` incluído; e o Dexie
  fecha a ligação em `blocked`/`versionchange`, registando o motivo em
  `estadoBloqueioDexie`.
- Testes: `bootArranque` (16) cobre o retry, a guarda de recarga, a remoção do
  loader, o vigia do arranque e as guardas do Dexie.

### Corrigido — login na nuvem: perfil com contrato e sem filial deixa de ser expulso

- **O que era:** ao entrar no browser com um perfil que tem `tenantid` em
  `user_permissions` e nenhuma `filial`/`units`, o `processSession` tratava a
  falta de contrato e a falta de filial como o mesmo erro: limpava a sessão,
  fazia `signOut` e mostrava «SESSÃO EXPIRADA · Identificador de Contrato ou
  Filial ausente para isolamento do banco RLS. Por favor, reautentique.».
  Reautenticar nunca preenche a filial do perfil — era um beco sem saída, e a
  sessão do Supabase era destruída sem necessidade.
- **Agora:** sem contrato a sessão continua a ser encerrada (não há banco a
  isolar), com a mensagem certa — «Acesso sem contrato», a pedir o vínculo em
  `user_permissions`. Com contrato e sem filial a sessão é mantida e a entrada
  segue para o CONTRATO DE TRABALHO (`/contexto`), que lista as filiais da
  nuvem desse contrato; o sync espera a escolha da filial, para nunca descer o
  contrato inteiro (mesma regra do arranque).
- Teste: `authSemFilial` — login de nuvem com perfil sem filial não chama
  `signOut`, não mostra «Sessão Expirada» e chega a `/contexto`.

### Adicionado — reconciliação da trilha de ativos entre aparelho, arquivo e `asset_logs` (F2, 3.º passo)

- **O que era:** a aba «Ativos» da Trilha lia `asset_logs` da nuvem e o Dexie,
  mas ignorava os eventos que a fila da F2 já tinha arquivado em `audit_logs`.
  Num aparelho reinstalado esses eventos desapareciam do ecrã (o aparelho já
  não os tinha), e o mesmo evento podia aparecer duas vezes quando as fontes
  tinham detalhes diferentes.
- **Agora:** `reconciliarTrilha` junta as três fontes — arquivo da nuvem
  (`audit_logs`, ligado ao evento local por `client_event_id`), histórico de
  triggers (`asset_logs`) e trilha do aparelho — com prioridade à identidade e
  recurso ao conteúdo só quando não há id. Cada linha ganha a marca «app · na
  nuvem», «app · só aparelho» ou «nuvem · asset_logs», para o operador saber se
  o evento sobrevive a uma desinstalação.
- `fetchAssetAuditLogs` faz a leitura paginada (500) dos eventos de ativo do
  arquivo; os testes `auditReconciliacao` cobrem fusão por `client_event_id`,
  evento só na nuvem, só no aparelho, duplicado com trigger e ordenação.

### Documentado — esquema real da `audit_logs` no bootstrap e no baseline

- **O que era:** `docs/supabase_bootstrap.sql` declarava `audit_logs` com `id
  bigint identity`, `user_email` nulável e `details text`; a produção tem `id
  uuid` com default, `user_email NOT NULL` e `details` em JSON. O `CREATE TABLE
  IF NOT EXISTS` nunca corrigiu a tabela existente, e o teste manual da migração
  bateu nos três sintomas (23502 e 22P02).
- **Agora:** o `CREATE TABLE` descreve o esquema real (`uuid` + default,
  `user_email NOT NULL`, `details jsonb`, `client_event_id text` com índice
  único) e o `SCHEMA_BASELINE` ganha §3.2.1 com a tabela de equivalência, as
  divergências observadas e a consulta de `information_schema` para confirmar
  `json` vs `jsonb`. Um teste do bootstrap falha se a declaração voltar ao
  esquema antigo.

### Adicionado — contador remoto da trilha por contrato (F2, 2.º passo)

- **O que era:** o Gestor mostrava quantos eventos estavam no aparelho e quantos
  faltavam subir, mas não dizia quantos já tinham chegado à nuvem — para
  confirmar que a fila começou a subir era preciso abrir o Supabase.
- **Agora:** o cartão «Registros de Auditoria» mostra também o total da trilha
  **do contrato** na nuvem, lido com `count: 'exact'` e `head: true` (só
  leitura: nenhuma linha é transferida, enviada ou alterada).
  `contarAuditoriaNuvem` devolve `off` em BASE LOCAL ou offline (a nuvem nem é
  chamada), `erro` sem contrato resolvido (não faz contagem global, por
  isolamento multi-tenant) e `erro` carimbado quando a nuvem recusa ou o pedido
  passa dos 8 s — por exemplo, com a migração `client_event_id` por aplicar.
- Teste: `auditoriaNuvemContador`.

### Corrigido — a trilha lida da nuvem aceita `details` como objeto

- **O que era:** em produção a coluna `audit_logs.details` é `json` (o
  bootstrap declara `text`), por isso o PostgREST devolve objeto/array. O ecrã da
  Trilha rebentava em `details.toLowerCase()`, o Histórico de Cargas em
  `details.match(...)` e a narrativa do evento tentava renderizar o objeto.
- **Agora:** `textoDoDetails` normaliza no bordo — `fetchAuditLogs`,
  `fetchAssetLogs` e `fetchLoadHistory` devolvem sempre `details` em texto
  (objetos serializados em JSON legível) e `parseAssetCountFromDetails` /
  `isDeltaSyncEntry` aceitam `unknown`, por isso a contagem de ativos continua a
  ser encontrada dentro do JSON.
- Testes: `auditDetails` (6) e 3 casos novos em `loadHistoryUtils`.

### Documentado — guia da migração `audit_logs.client_event_id`

- **`docs/MIGRACAO_AUDITORIA_CLIENT_EVENT_ID.md`**: passo-a-passo com
  diagnóstico que não toca em colunas inexistentes (duplicados condicional em
  `DO $$`), descoberta das colunas `NOT NULL`, migração idempotente, teste de
  `upsert` com `to_jsonb` para `details` e `rollback`, validação do esquema,
  confirmação da fila no Gestor e tabela de sintomas/causas.
- A variante concorrente documenta que `CREATE INDEX CONCURRENTLY IF NOT EXISTS`
  é aceite desde o PostgreSQL 9.5 mas **não** repara um índice `INVALID` deixado
  por um build falhado: verifica-se `pg_index.indisvalid` antes e só se cria sem
  `IF NOT EXISTS`.
- Regista a divergência real da tabela de produção (`id uuid`, `user_email
  NOT NULL`, `details json`) face ao bootstrap, que fica pendente de alinhamento
  num PR próprio.

### Adicionado — limpeza de cópias exatas, com backup e desfazer

- **O que era:** a base local podia guardar a MESMA linha duas vezes (a chave
  local é composta `[tenantid+primarykey]`, e a carga antiga gravava também sem
  contrato) — 25.272 linhas para 12.636 ativos. O ecrã já mostrava o ativo uma
  vez, mas as linhas continuavam no aparelho.
- **Agora:** o Gestor de Base tem «LIMPAR CÓPIAS EXATAS», que remove só linhas
  com a **mesma `primarykey` normalizada e conteúdo idêntico** — compara todos
  os campos do bem e ignora apenas escopo (`tenantid`/chave), proveniência da
  carga e carimbos de envio. `primarykey`s diferentes nunca são fundidas (os
  bens distintos que partilham etiqueta ficam intactos) e o mesmo `primarykey`
  noutro contrato é preservado, porque é multi-tenant por desenho. Fica sempre a
  linha do contrato ativo e a grafia canónica da chave; a conferência
  (`_conferido`, `_auditor`, `_data_leitura`) faz parte do conteúdo, por isso
  nenhuma auditoria se perde — um grupo que divirja em conteúdo não é tocado.
- **Contagens:** a confirmação e o log mostram ANTES → DEPOIS por espelho
  (`local_assets` · `ativos` · `assets`), cópias removidas, grupos e chaves
  distintas antes/depois (têm de ser iguais; caso contrário a transação aborta
  sem apagar nada).
- **Reverter:** o backup é gravado na **mesma transação** das remoções, na
  tabela `asset_cleanup_backups` (schema v8). «DESFAZER LIMPEZA» devolve as
  linhas com as chaves exatas, inclusive `tenantid` vazio. O JSON de backup do
  Gestor («RECONECTAR BACKUP FÍSICO») restaura a base inteira como segunda via.
  Procedimento em `docs/LIMPEZA_COPIAS_EXATAS.md`. Testes:
  `assetMirrorCleanupService`.

### Corrigido — BASE LOCAL hermética, não envia nada para a nuvem

- **O que era:** o ciclo de fundo (`runSyncLoopCycle`) chamava
  `processDataSyncQueue`, `photoSyncManager` e `processCampaignSyncQueue`, e
  `createCampaign` subia a campanha, sem consultar o modo de base. Com sessão e
  filial activas, ativos conferidos em BASE LOCAL podiam chegar ao Supabase — e a
  campanha subia sempre. O modo dizia «local» e a rede era usada à mesma.
- **Agora:** o portão `syncService.canPushToCloud` exige
  `Capacitor.isNativePlatform()` **e** `isOnlineDatabaseMode(getDatabaseMode())`;
  em `INTERNAL`/`INTERNAL_PLUS` os três ciclos devolvem 0 registos sem tocar na
  nuvem, e `createCampaign` grava só no aparelho. Um aviso permanente no topo do
  app (fora do login) diz que nada sai do aparelho e que desinstalar ou limpar os
  dados apaga a base, a trilha de auditoria e as fotos pendentes. Teste:
  `baseLocalPushGate`.

### Adicionado — a trilha de auditoria sobe em lotes idempotentes (F2, 1.º passo)

- **O que era:** em Base Oficial, `logAuditEvent` fazia um `insert` direto no
  Supabase com timeout de 2 s. Se a rede falhasse, o evento só ficava no log
  técnico: não havia fila, retry nem forma de saber o que faltava. O expurgo aos
  7 dias apagava também o que nunca tinha subido.
- **Agora:** todo o evento é gravado em `audit_logs` do Dexie (`_synced: 0`) e
  sobe pela fila `services/auditoriaNuvem.ts`, em lotes de 200, por `upsert` com
  `client_event_id` (= `id` local) — reenviar não duplica. A recusa da nuvem fica
  carimbada na linha (`_syncError`, `_syncAttempts`), o Gestor mostra «N por
  subir» ao lado da contagem local, e o expurgo só apaga o confirmado aos 7 dias
  (o não confirmado espera a janela de segurança de 30). A fila usa o mesmo
  portão da BASE LOCAL de F1, agora em `services/pushGate.ts`.
- **O contrato viaja com o evento:** `tenantid` é carimbado no nascimento
  (`localDb.auditLogs.add` e `sqliteService.logAuditEvent`), não no envio — um
  evento do contrato A que subisse com o contrato B activo ficava arquivado em B.
- **Os dois estados ficam:** `new_data` e `old_data` passam a ser guardados e
  enviados em colunas próprias; o `delta` antigo escolhia um dos dois e perdia o
  estado anterior (continua como espelho legado, porque a deduplicação de falhas
  lê `delta.signature`).
- **Um só ponto de escrita:** `sqliteService.gravarAuditoria` (e o construtor
  `construirAuditoria`, para os lotes) é o único sítio que escreve em
  `db.audit_logs`. Os escritores directos — `localDb.auditLogs.add` e o flush do
  buffer, `recnoGuardService`, `DatabaseLoaderService` (reconciliação e
  correcções) e `InventoryCard` — passam todos por ele, por isso o contrato, o
  `new_data` e o `_synced` deixam de depender de cada chamada se lembrar.
- **Migração necessária:** `audit_logs.client_event_id` e o índice único, em
  `docs/supabase_bootstrap.sql`. Sem ela, o envio falha com o erro carimbado na
  fila — nada é apagado nem marcado como enviado.
- Testes: `auditoriaNuvem` (portão, idempotência, recusa, contrato do
  nascimento, `old_data`/`new_data`, mapeamento), `auditLogNascimento` (carimbo,
  ponto único e os dois estados), `auditLogPontoUnico` (varredura do código:
  nenhum `db.audit_logs.put` fora do `sqliteService`) e `auditoriaRetencao`
  (janela de segurança).

### Alterado — um só caminho para o Gestor de Base

- **O que era:** o Painel Completo tinha **duas portas** para a mesma base — o
  cartão «Banco de Dados» abria o Gestor de Base e a «Gestão e Manutenção»
  anunciava «Base, sincronização, carga e limpeza» para depois exigir um segundo
  toque num botão «GESTOR DE BASE». A copy prometia contagens que só o Gestor
  mostra, e a caixa «Modalidade de Acesso» dizia «offline-first restrito (sem
  conexão com a nuvem)» logo abaixo do alternador que oferece a Base Oficial —
  dois estados contraditórios no mesmo painel.
- **Agora:** o cartão «Banco de Dados» fica como caminho do menu para o Gestor
  de Base, e na Gestão e Manutenção o botão passa a «ABRIR O GESTOR DE BASE»,
  com a nota de que é o mesmo ecrã (contadores, carga, purga e logs SRE). O
  Painel anuncia-se como «Configuração e Ações do Utilizador»; a caixa
  «Modalidade de Acesso» sai, porque o modo de base vive no alternador Local ↔
  Oficial; o nome do ficheiro vem do caminho real do banco, em vez do
  `GBR_INVENTARIO_EXPERT.DB` fixo. No Gestor, «Registros de Auditoria» passa a
  «(local)», com a nota de que é a contagem do `audit_logs` no Dexie do aparelho.
  Teste: `painelControleHub` (o atalho pede o mesmo `AppScreen.DATABASE_MANAGER`).

### Alterado

- **Unidade Operacional fundida no contrato de trabalho.** A rota `/unit` foi
  retirada e a tela `WorkContextSelector` (`/contexto`) passou a concentrar a
  contagem de ativos e conferidos por filial, a geocerca (âncora × posição real),
  a carga de base e a sincronização. As sete entradas que empurravam para
  `/unit` e o recuo do guarda de filial passam a apontar para o contrato; o
  auditor deixa de ter uma tela administrativa fora da trilha.
- **e2e:** `cargaMistaUnidades` confere a contagem por filial no contrato e
  `contextoUnidade` fixa a retirada de `/unit` e a escolha da unidade em
  `/contexto`.

### Corrigido — contagem e consulta mostram o ativo uma vez

- **O que era:** a mesma linha podia viver em `local_assets` com o contrato do
  perfil e com `tenantid` vazio (resíduo de carga antiga) — a chave local é
  composta `[tenantid+primarykey]`, por isso as duas cópias convivem. A consulta
  mostrava o ativo duas vezes e a soma por filial dava 25.272 onde o contrato tem
  12.636 (o SRE, escopado ao contrato, já dizia 12.636).
- **Agora:** `uniqueAssetsForDisplay` (`utils/dedupAssets.ts`) deixa uma linha
  por ativo para ecrã — colapsa a mesma `primarykey` (o mesmo registo gravado
  noutro contrato). `primarykey`s diferentes nunca são fundidas: no aparelho a
  etiqueta `008488 CCPL` tem 18 linhas e 9 chaves (`…CX01` a `…CX09`) e
  `010691` tem 9 itens de uma nota — bens distintos que partilham a etiqueta, e
  a fusão por descrição escondia-os do auditor. Prefere a cópia do contrato
  ativo e a conferida. É usada na lista da unidade (`App`), na contagem por
  filial (`getOperationalUnitsWithStats`) e em «Ativos no aparelho»; linhas de
  outro contrato não entram — nada é apagado da base. O Diagnóstico de Acesso
  passa a mostrar «Linhas lidas» (linhas a mais), «Ativos repetidos» com a
  divisão **mesma primarykey × primarykeys diferentes** e «Chaves distintas»
  com a origem de cada uma (`no contrato` · `só sem contrato` · `noutro
  contrato` · `sem chave`) — a resposta a «de onde vem o excedente acima da
  nuvem?». Os exemplos (filial · etiqueta · chaves, até 3) confirmam o caso no
  aparelho. Testes: `dedupAssets` · `countAtivosByTenant` ·
  `accessDiagnostics` · e2e do contrato fecha o aviso «Sincronização
  Concluída» quando ele aparece por cima do ecrã.
- **Contrato na linha:** `normalizeAssetContract` (`utils/schema.ts`) não lia
  a coluna canónica `tenantid` e gravava `''` por cima dela. Um ativo que só
  trazia a coluna canónica ficava sem contrato em memória — e era re-gravado
  assim. Era isso que fazia o Diagnóstico dizer «no contrato: 0 · só sem
  contrato: 12636» com a base do contrato carregada, e é o mesmo mecanismo que
  esvaziava o contrato na ficha e nos filtros por contrato. O canónico passa a
  ser o primeiro da cadeia e vence as grafias legadas (`tenantId`,
  `_tenantid`, `tenant_id`, `group_id`, `GRUPO_EMPRESARIAL`). Testes:
  `schemaTenantid`.
- **Cartão da filial:** a contagem por filial do CONTRATO DE TRABALHO somava
  linhas — 14.122 em `010101 CICOPAL GO` e 25.272 no cabeçalho, onde o contrato
  tem 12.636 ativos. `countUnitAssets` (`utils/unitAssetStats.ts`) aplica a
  mesma regra do resto do ecrã (uma linha por `primarykey`, preferindo a cópia
  do contrato ativo) antes de alimentar o contador. Testes:
  `unitAssetStats`.
- **Arranque:** a verificação da sessão na nuvem corre em paralelo com o login
  local e podia terminar depois dele. Como o utilizador em cache era lido antes
  do `getSession` (e do arranque do SQLite), a purga apagava o login
  recém-concluído e o contrato ficava sem `user` — ecrã vazio em `/contexto`.
  A purga volta a ler `app_current_user` no momento em que decide e usa
  `isLocalSessionProfile`, pelo que um login local nunca é confundido com uma
  sessão fantasma. A decisão vive em `resolveSessionAfterCloudCheck`, com teste
  de regressão (nuvem a responder sem sessão depois do login local) em
  `bootCloudCheck`.

### Adicionado — cronómetro do `saveInventory` (`perfMetrics`)

- **O que era:** o retrato da linha de base gravava `boot`, `pull.full`,
  `pull.delta` e `push`. As duas linhas de §8 do plano de sincronização —
  «`saveInventory` com 1 ativo (ms)» e «com 300 ativos (ms)» — não tinham
  instrumento, por isso não eram medíveis.
- **Agora:** cada `saveInventory` grava uma amostra `save` com o tamanho do
  inventário no `count`, inclusive quando o save falha (o registo é no
  `finally`). A mesma métrica serve os dois tamanhos: lê-se a amostra com
  `count = 1` e a com `count = 300`, sem uma métrica por tamanho de base. O
  cartão do Gestor de Base mostra o rótulo «Save».
- **Caminho quente:** o save é autosave, por isso a amostra fica em memória e
  só desce ao `localStorage` numa escrita única — no ocioso ou quando alguém lê
  o retrato. Serializar o anel de 200 amostras a cada save custava mais do que
  o próprio save.
- **Testes:** `saveInventoryPerf` (3) fixa a amostra com 300, a separação 1/300
  pelo `count` e a gravação em caso de falha; `perfMetrics` passa a exigir
  `save` no contrato das métricas.

### Alterado — A.3a.4: o terceiro espelho sai do schema (v10 → v11)

- **v10 — resgate.** O Dexie não deixa ler uma store na mesma versão que a
  apaga (dexie#275/#276), por isso a remoção ficou numa versão própria. A v10
  compara `assets` com as duas tabelas vivas por `[tenantid+primarykey]` e
  **acerta os dois espelhos**: se a chave já existe numa delas, é a linha viva
  que se copia para a que falta — a versão atrasada de `assets` não ganha, para
  os espelhos não ficarem divergentes; a linha de `assets` só entra quando a
  chave não existe em nenhuma das duas.
- **v11 — remoção.** `version(11).stores({ assets: null })` apaga a store.
- `countAssetMirrors` devolve só `local_assets`, `ativos` e o total (maior
  espelho); o painel e a linha de base do `perfMetrics` deixaram de mostrar a
  terceira coluna. `migrateLegacyTenantids`, as marcações de sincronização, a
  migração de `_conferido` e todas as transações passaram a duas tabelas.
- O resgate e a declaração das v10/v11 vivem em
  `services/migrationEspelhoAssets` e o construtor da base chama-os; o teste
  **chama a mesma função** em vez de reimplementar a migração.
- Testes: `migracaoV10` (3) prova que a linha que só existia em `assets` é
  resgatada para as duas tabelas, que a chave já viva propaga a linha viva (nos
  dois sentidos: `ativos`→`local_assets` e `local_assets`→`ativos`) e que a
  comparação é pela chave composta (mesmo `primarykey` noutro contrato não
  colide); e que a store desaparece na v11;
  `schemaBaseline` fixa a v10 com 10 tabelas; `countAssetMirrors`,
  `countAtivosByTenant`, `conferidoTipos`, `carimboNoReset`, `migracaoConferido`,
  `addressSearch`, `assetDedupService`, `assetMirrorCleanupService`,
  `freshLoadReset` e `importReconciliation` ajustados ao schema sem `assets`.

### Alterado — A.3a.3: o terceiro espelho deixa de receber escrita

- Criar, editar, carregar planilha, corrigir campo em lote, marcar campanha,
  restaurar backup e sincronizar gravam só em `ativos` + `local_assets`.
  `db.assets` saiu de 14 pontos de escrita e das transações que os envolviam
  (`localDbService`, `DatabaseLoaderService`, `sqliteService`,
  `DatabaseManagerScreen`).
- `assets` continua no schema e continua a ser **limpo** nos resets/expurgo — o
  que evita lixo do antigo espelho — mas já ninguém lhe escreve dados. A
  remoção da tabela é a A.3a.4.
- Testes: `escritasSemTerceiroEspelho` (3) prova a invariante em criar,
  `patchAsset` e retirar campanha; `carimboLimpoNoSucesso`, `pullEmLotes` e
  `importReconciliation` passaram a contar duas tabelas (e `assets` a zero).

### Corrigido — leituras por campanha rebentavam por chave sem índice

- **O que era:** `getMapData` e `removeCampaignFromAssets` filtravam com
  `db.<tabela>.where('currentCampaignId')`. Essa chave **nunca** teve índice —
  nem em `assets` (onde a query nasceu) nem em `ativos`. O Dexie responde com
  `SchemaError: KeyPath currentCampaignId ... is not indexed`, por isso o mapa
  vinha vazio e a limpeza de campanha não fazia nada.
- **Agora:** as duas leituras usam `.filter()` sobre a tabela viva. Sem
  migração de schema; o custo é uma passagem pela tabela que já era carregada.
- **Testes:** `campaignReads` (3) — um caso prova a causa (`.where()` rejeita
  com SchemaError, para travar o regresso), os outros fixam o resultado de
  `getMapData` (campanha certa, exclusão e contrato da sessão).

### Alterado — A.3a.2: listas por nome passam a duas tabelas

- `ASSET_MIRROR_TABLES` (`assetDedupService`) e `ASSET_TABLES` (`migrationV5`)
  ficaram com `local_assets` + `ativos`. `assets` só recebe escrita até à
  A.3a.3/A.3a.4: medi-lo como espelho de negócio inflacionava o relatório de
  cópias e a normalização reescrevia o terceiro espelho sem leitor.
- Consequência assumida: a limpeza de cópias exactas deixa de tocar em `assets`
  (a tabela sai inteira na A.3a.4) e as localidades derivadas passam a sair das
  duas tabelas vivas. As provas foram ajustadas para este contrato.

### Alterado — A.3a.1: leituras deixam de passar pelo terceiro espelho

- **O que era:** quatro leitores ainda iam a `assets`, o espelho canónico do
  último carregamento, que só recebe escrita nos caminhos antigos. Além de ler
  dados velhos, `assets` alimentava as contagens de unidade e as estatísticas de
  localidade.
- **Agora:** o catálogo de contratos lê `local_assets` (o contrato/filial que
  `assets` trazia é o mesmo e a varredura do catálogo já passava por lá);
  `localDb.getMapData` e `localDb.count` leem `ativos` (a tabela viva); a união
  de trabalho das estatísticas de endereço passou de três para **duas** tabelas
  (`ativos` + `local_assets`, com `assets` fora); a conferência do cartão deixa
  de replicar em `assets` — a verificação em `ativos` já cobria o caso.
- **Testes:** as provas que fixavam a união de três tabelas foram actualizadas
  para o contrato de duas (incluindo o fallback de `_is_deleted`, que agora desce
  para o baseline) — nenhuma foi removida nem enfraquecida.
- **Observação:** `getMapData` filtra por `currentCampaignId`, que não é índice
  em `ativos` nem era em `assets`; o comportamento é o mesmo de antes (corrigir a
  query não é desta etapa).

### Corrigido — recuo para o registo que falha sem envelope

- **O que era:** o recuo (`next_attempt_at`) só existia para quem já tinha
  entrada na outbox. Um registo que nunca passou por ela — importação de
  planilha, exclusão, escrita de outro caminho — falhava e voltava a ser tentado
  a cada ciclo de 60 s, sem recuo nenhum.
- **Agora:** a falha é o que cria o envelope. `marcarFalhasOutbox` recebe os
  registos (não só as chaves), cria a entrada em falta com `op` e contrato
  tirados do próprio ativo, `attempts = 1` e a primeira espera de 60 s; entradas
  existentes continuam a subir o recuo exponencial até 30 min. Sem chave ou sem
  contrato não há envelope possível e a fila legada trata o registo como antes.
- **Testes:** `syncOutbox` passa a exigir a criação da entrada; `syncPushQueue`
  fixa o caminho completo — falha sem envelope cria a entrada e o ciclo seguinte
  não volta a tentar.

## [3.1.1] — 2026-12-05

### Alterado — a versão sobe para o APK substituir o que está instalado

- A versão do `package.json` passa de `3.1.0` para `3.1.1` e o `versionCode`
  derivado no build passa de `30100` para `30101`: o Android trata o APK novo
  como uma actualização e deixa de confundir «instalou o mesmo ficheiro» com
  «não há nada de novo». Nenhum comportamento da app muda — a versão só
  identifica o artefacto.
- O APK continua a sair **só** do workflow oficial `android-build.yml` (em
  `main`), que é o único que recebe `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY`
  e `VITE_ADMIN_EMAIL` e o único que regista o módulo térmico nativo.
- O certificado de assinatura mantém-se (`keystore/debug.keystore` do
  repositório, SHA-256 `62:57:77:94:34:90:68:75:25:78:33:2F:ED:E8:F4:D2:70:
  63:80:68:DB:85:8F:B2:BC:CF:64:25:98:1D:75:16`), por isso a instalação é
  por cima da versão anterior — sem desinstalar e sem perder a base local.

## [3.1.0] — 2026-11-25

### Adicionado — fila de subida durável (`sync_outbox`, schema v9)

- **O que era:** a fila de envio era o próprio ativo com `_is_synced = 0`.
  Durável, mas sem tentativas, sem recuo e sem ordem: dois ciclos a falhar o
  mesmo registo ficavam indistinguíveis e cada volta tinha de redescobrir o
  estado na nuvem.
- **Agora:** a tabela `sync_outbox` guarda uma linha por ativo pendente, com
  `op` (UPSERT/DELETE), `attempts`, `next_attempt_at` e `last_error`. A chave
  primária é `key` (`tenantid|primarykey`), por isso reenfileirar é idempotente.
  A entrada é escrita na **mesma transacção** da gravação do ativo
  (`saveCollectedAssetAtomic`) e é removida quando a nuvem aceita o envio
  (`markRecordSynced`); as recusas incrementam tentativas com recuo de 30 s a
  30 min.
- **Compatibilidade:** a drenagem continua a ler `_is_synced = 0` — a outbox é
  o envelope, não (ainda) a fonte única; isso chega na Fase 2. Na primeira
  sincronização da sessão, a outbox é semeada com o que a fila legada já tinha,
  sem reiniciar o recuo de quem já falhou. Nenhuma tabela existente muda de
  chave ou de índices (v9 é aditiva, como a v8).
- **Recuo com efeito:** a drenagem passou a saltar os registos cujo
  `next_attempt_at` ainda não chegou (`chavesEmRecuo`). Antes o campo era escrito
  e ninguém o lia: a recusa voltava a ser tentada a cada ciclo de 60 s. Um ciclo
  em que todos os pendentes estão em recuo devolve 0 envios sem os descartar nem
  os auditar como perdidos; um registo sem entrada na outbox segue sem bloqueio
  (a fonte continua a ser `_is_synced` até à Fase 2).
- **Servidor (Fase 0):** o trigger `assets_touch_updated_at` passa a carimbar
  com `clock_timestamp()` em vez de `now()`. `now()` é o instante do BEGIN da
  transacção: duas actualizações do mesmo ativo no mesmo lote ficavam com o
  mesmo `updated_at` e a segunda era invisível ao pull delta
  (`updated_at > checkpoint`); uma transacção longa ainda podia carimbar uma
  linha "no passado" em relação a um checkpoint já distribuído. O `DEFAULT` da
  coluna segue a mesma regra.
- **Testes:** `syncOutbox` (8) fixa a normalização da chave, a idempotência, a
  semeadura a partir da fila legada, a remoção no sucesso e o recuo na falha;
  `syncPushQueue` prova que um registo em recuo **não** é tentado e que volta a
  sê-lo quando o prazo passa; `schemaBaseline` passa a travar `verno === 9` e as
  11 tabelas.

## [3.0.0] — 2026-11-21

### Notas da versão

Marco 3.0.0: o arranque deixou de ser «às vezes» e passou a ser determinístico e
coberto, e a carga de planilhas no Gestor de Base tem prova e2e ponta a ponta —
incluindo a reimportação idempotente.

- **Arranque:** sessão persistida (7 dias, sem senha nem token), Boot Loader
  ancorado no CONTRATO e `bootMount`/`bootLogin` a espiar sinais de comportamento
  em vez de texto de log.
- **Teardown:** o `EnvironmentTeardownError` do Vitest desapareceu com o
  utilitário partilhado `src/__tests__/helpers/teardownBlindado.ts`.
- **e2e:** `login`, `loginContrato`, `navigation`, `dashboard` e
  `cargaMistaUnidades` no job `E2E — Login no contrato` (33 testes); a carga
  mista prova um cartão por filial, total do cabeçalho igual às linhas e
  reimportação sem cópias.
- **Versão:** `package.json` 2.9.0 → 3.0.0; o `versionCode` do APK passa a
  30000, derivado da versão pelo workflow `Build Android APK`.

### Adicionado — carga mista no Gestor de Base confirmada no e2e

- **O que era:** nenhum teste e2e cobria a importação real de uma planilha e o
  efeito dela na Unidade Operacional.
- **Agora:** `tests/e2e/cargaMistaUnidades.spec.ts` carrega pelo
  `#file-loader` uma planilha de 6 linhas (2 filiais, com e sem `tenantid`) e
  confirma na Unidade Operacional um único cartão por filial e o total do
  cabeçalho igual ao número de linhas. Um segundo caso reimporta o mesmo
  ficheiro e prova que continuam 2 cartões e 6 ativos — sem cópias. Corre no
  job `E2E — Login no contrato`.

### Adicionado — a sessão sobrevive a fechar o separador

- **O que era:** o login vivia só em `sessionStorage`, que morre com o separador;
  fechar e reabrir a app voltava sempre ao ecrã de entrada.
- **Agora:** o perfil (email, papel, contrato, filial — **sem senha nem token**)
  fica também em `localStorage` (`gbr_persisted_session`) com prazo de **7 dias**;
  `restorePersistedSession()` repõe-no no cache do separador antes de qualquer
  decisão de arranque, com a marca `APP` para não ser tratado como fantasma da
  nuvem. Qualquer logout explícito apaga a cópia (`clearPersistedSession`), tal
  como a expiração de sessão.
- **Arranque sem login intermitente:** `verificarEstadoEBoot`, o fim do
  `initApp` na web e a purga anti-fantasma deixam de ancorar em `LOGIN`/limpar
  a sessão quando há uma sessão local reposta — era isso que fazia o ecrã de
  entrada aparecer por um instante num separador novo. `bootMount.test.tsx`
  monta o `App` com só a cópia em `localStorage` e prova que a primeira rota é
  `#/contexto`, que a sessão reposta é a mesma e que o login nunca é escrito
  nem desenhado.
- **Arranque determinístico:** o Boot Loader, quando o perfil não fixa filial e
  não há última escolha guardada, empurrava a UNIDADE OPERACIONAL sobre o
  CONTRATO — o mesmo arranque acabava em `/contexto` ou `/unit` conforme
  existisse `app_last_work_context` e filiais na base. Passa a manter/levar ao
  CONTRATO, onde a filial é escolhida. A «blindagem de base vazia» virou regra
  explícita (`shouldForceUnitOnEmptyBase`) e deixa de apanhar o passo
  biométrico do pós-login. Testes: `bootRedirects.test.ts` (regra) e
  `bootMount.test.tsx` (dono e não-dono: rota final CONTRATO, sem `/unit` nem
  login no histórico). **Login novo:** `bootLogin.test.tsx` autentica pela
  credencial local no formulário real, passa pelo passo biométrico (casco nativo
  sem autenticador → dispensa explícita) e confirma que o perfil sem filial e
  sem `app_last_work_context` aterra no CONTRATO: o histórico escrito só tem
  `BIOMETRIC_REGISTRATION` e `WORK_CONTEXT_SELECTION`, nunca `UNIT_SELECTION`.
  O teste força o modo nuvem (sem ele o boot rebaixa para INTERNAL e o Boot
  Loader não corre) e falha se **qualquer** escrita do arranque contiver
  `UNIT_SELECTION` — é a rede contra o regresso do `/unit`. A espera é a chamada
  a `resolveBootPullPlan` (a decisão da filial, espiada no teste), não o texto do
  log: reformular a mensagem do Boot Loader não quebra o teste. Como no
  `bootMount`, o `bootLogin` deixa os logs do arranque assentarem antes do
  teardown, e o job e2e guarda o Chromium do Playwright em cache por lockfile.
  A blindagem vive num só sítio — `src/__tests__/helpers/teardownBlindado.ts`
  (`silenciarConsoleDoArranque` + `assentarEAntesDoTeardown`) — para os dois
  testes não voltarem a divergir. O fixture e2e
  (`tests/e2e/fixtures.ts`) e o smoke de login exigem, depois de autenticar, a
  saída para o CONTRATO (`#/contexto`, base carregada) ou para o Gestor de Base
  (`#/db-manager`, aparelho novo com base vazia) — antes aceitavam `/menu`,
  `/dashboard` ou `/unit` como sucesso.
  `@playwright/test` entra nas devDependencies e o CI ganha o job `e2e-login`
  (Chromium + build servido por `vite preview`) que corre
  `tests/e2e/loginContrato.spec.ts`: entrada com o formulário e `admin`/`admin`
  sem aterrar na unidade (num aparelho novo a base vazia abre o Gestor de Base;
  com base carregada, o login fica no CONTRATO), com guarda explícita contra
  `/unit`. Os specs legados `login.spec.ts`, `navigation.spec.ts` e
  `dashboard.spec.ts` acompanham o estado real (selo de ambiente, versão vinda
  do `package.json`, abas do dashboard, entrada sem sessão) e correm no mesmo
  job.
- **Saídas do Login:** «Redefinir Acesso Local» e o bloqueio de perfil sem
  contrato passam pelo mesmo `resetLocalAccessStorage()`, que apaga a cópia
  persistida — antes quem saía por ali voltava a entrar sozinho. Só perfis de
  credencial local são guardados: a sessão DEMO não reabre sozinha e a da nuvem
  continua a ser mantida pelo token do Supabase (não escapa à revalidação).
- **Teste:** `src/__tests__/sessionPersistence.test.ts` cobre gravação, prazo,
  lixo, carimbo no futuro, exclusão do DEMO, reposição no `sessionStorage` e
  purga no logout; `src/__tests__/localAccessReset.test.ts` fixa a limpeza
  (preserva base/ativos, apaga sessão); `loginFluxoUnico.test.tsx` prova que o
  perfil sem contrato não deixa sessão guardada. A regra de arranque vive em
  `resolveInitialScreenHistory()` e está fixada nos mesmos testes: separador
  novo com cópia local válida → `#/contexto`, sem sessão → `#/login`.
  `src/__tests__/bootPipeline.test.ts` fixa o `InitializeBootPipeline`: sessão
  local mantida, fantasma da nuvem purgado e cópia persistida reposta antes da
  decisão de arranque. `loginFluxoUnico.test.tsx` exercita o botão «Redefinir
  Acesso» de ponta a ponta: `signOut`, cópia apagada, separador limpo e
  base/ativos preservados.

### Corrigido — recarregar já não devolve ao login

- **O que era:** `InitializeBootPipeline()` removia `app_current_user` e
  `tenantid` do `sessionStorage` em todos os arranques; a validação anti-fantasma
  seguinte aceitava só `MASTER`/`ADMIN_EMAIL`, pelo que um perfil `ADMIN` num
  aparelho sem base local via a sessão apagada e o F5 caía em `#/login`. O efeito
  de persistência ainda gravava `null` por cima da chave, impedindo qualquer
  recuperação.
- **Agora:** a sessão local válida sobrevive ao arranque (a purga só acontece
  quando o perfil guardado não é local), a lista de perfis é a mesma de todos os
  outros pontos do boot (DEMO/ADMIN/MASTER/MOBILE_SINGLE ou `ADMIN_EMAIL`) e a
  gravação em `sessionStorage` só ocorre com utilizador. O DIAGNÓSTICO DE ACESSO
  passa a dizer «sessão persistida» quando o login veio de credencial local.
- **Prova:** no preview, login → CONTRATO (`#/contexto`) → recarregar → continua
  em `#/contexto` com o mesmo utilizador (`gbr_session_origin = APP`).

### Corrigido — os scripts de campanhas e de políticas deixam de abortar a migração

- **O que era:** `docs/supabase_campanhas_fase1.sql` abortava ao criar o índice
  único `campaigns_uma_aberta_por_filial` (23505) quando já havia duas campanhas
  abertas na mesma filial — era o caso de `010101 CICOPAL GO`. E o PASSO 5-B de
  `docs/supabase_tenantid_migration.sql` abortava a migração inteira (42703) se
  `public._gbr_policies_backup` já existisse noutro formato, sem a coluna `ddl`:
  `CREATE TABLE IF NOT EXISTS` não altera tabelas existentes e o `INSERT` do
  backup falhava **dentro** do `EXCEPTION` que devia tolerar o erro.
- **Agora:** antes do índice, as campanhas abertas duplicadas são **arquivadas**
  (`status = 'ARCHIVED'`), nunca apagadas — a linha inteira fica em
  `public._gbr_campaigns_arquivadas_fase1` e sobrevive a campanha ATIVA mais
  recente (empate resolvido por `start_date`, `created_at` e `id`). No PASSO 5-B
  as colunas do backup são garantidas com `ADD COLUMN IF NOT EXISTS` e a gravação
  do backup passou a ter tratamento de erro próprio: uma política que não possa
  ser recriada (ou cujo backup não possa ser gravado) fica registada, sem
  derrubar a migração.

### Adicionado — diagnóstico de acesso no PAINEL COMPLETO

- **O ecrã que responde ao telefone:** «DIAGNÓSTICO DE ACESSO» no PAINEL
  COMPLETO (ADMIN/MASTER) mostra contrato, modo, contextos, **origem das
  filiais** (base local → lista da nuvem → cache → nenhuma), âncoras GPS,
  campanhas ativas, ativos no aparelho, hora da última consulta de nomes, último
  erro de rede e **se a sessão está persistida** — o achado da prova de arranque
  a frio (sem chave `sb-*`, recarregar cai no login). Um botão copia o bloco
  inteiro para pedir suporte.
- **Teste:** `src/__tests__/accessDiagnostics.test.ts` fixa as regras de origem
  e a leitura da chave de sessão; `src/__tests__/accessDiagnosticPanel.test.tsx`
  cobre o ecrã nos dois modos (SUPABASE com lista da nuvem, INTERNAL com base
  local) e a cópia do texto.

### Alterado — a lista de filiais vem numa consulta e fica em cache por escopo

- **13 pedidos de 1000 linhas para 5 nomes:** a tela de seleção só precisa dos
  nomes das filiais, mas `fetchUnitNamesFromCloud` paginava
  `assets?select=filial` até 13 vezes num contrato de 12.636 ativos. Em campo é
  espera e dados móveis por 5 linhas.
- **Agora é UM pedido:** a função `public.unit_names(p_tenantid)` (em
  `docs/supabase_bootstrap.sql`) faz o `DISTINCT` no servidor e devolve só os
  nomes do contrato; sem contrato devolve vazio, portanto o muro SRE passa a
  estar também do lado do servidor. A paginação antiga fica como reserva para as
  bases onde a função ainda não foi criada (`PGRST202`) — nenhuma instalação
  fica sem filiais por a migração não estar aplicada.
- **Cache por escopo:** a lista passou a ser guardada em `localStorage` com a
  chave de `unitListScope(email, tenantid)` e prazo de **1 dia**. Serve quando a
  rede falha (ou o pedido volta sem nomes), é descartada quando o escopo é outro
  (outra conta/contrato no mesmo aparelho) e é apagada no logout.
- **Prova:** `src/__tests__/fetchUnitNamesFromCloud.test.ts` cobre o caminho de
  uma consulta (sem paginar), a reserva com `PGRST202` e a função que responde
  vazio (não volta a paginar); `src/__tests__/unitNamesCache.test.ts` cobre
  escopo, prazo de 1 dia, lixo e carimbo no futuro.

### Corrigido — o arranque não desce o contrato inteiro sem filial

- **O que era:** o pull automático da nuvem (login, sessão restaurada,
  actualização pendente, troca de modo) corria com a filial indefinida quando o
  perfil não fixa filial e não há última escolha válida — o `fetchFullInventory`
  sem filtro baixava o **contrato inteiro** (12.636 ativos do CICOPAL, medido no
  preview em 5,3 s) e gravava-o na base local. Além do tráfego, isso deixava a
  base local a «ter» o contrato — o estado que fechava o CONTRATO DE TRABALHO —
  e congelava o ecrã enquanto aplicava as linhas.
- **Agora:** `resolveSyncPullScope` decide o pull automático. Sem filial pedida,
  sem filial no perfil e sem última escolha do **mesmo** contrato, o plano é
  `blocked`: nenhum pedido é feito e a filial é escolhida no CONTRATO DE
  TRABALHO antes de qualquer download. `full` fica reservado à acção explícita
  do dono («Sincronizar tudo») e a pulls sem contrato resolvido (dono global),
  onde não há filial a exigir.
- **Teste:** `src/__tests__/unitContextUtils.test.ts` cobre as seis decisões
  (blocked sem filial, filial pedida, filial do perfil, última escolha do mesmo
  contrato, última escolha de outro contrato, «Sincronizar tudo» e sem
  contrato/vários contratos).

### Corrigido — o contrato volta a ver as filiais que estão na nuvem

- **O que era:** a lista de filiais do contrato só era pedida à nuvem quando o
  aparelho não tinha base local **nenhuma**. Uma base de outro contrato (ex.:
  demonstração) ou ativos do próprio contrato sem `filial` contavam como «já
  tenho as filiais» — a nuvem nunca era consultada e o **CONTRATO DE TRABALHO**
  abria com «Nenhuma filial na base deste contrato», deixando o INVENTARIADOR
  inacessível (o «Acessar o Módulo» exige filial).
- **Agora:** a consulta só é dispensada quando a base local responde de facto
  pelas filiais **deste** contrato — `hasFiliaisLocaisDoContrato` (filiais em
  memória do contrato ou unidades lidas do SQL, ambas com filial preenchida).
  Caso contrário a lista vem da nuvem, só nomes (sem baixar ativos).
- **O que era (2):** quando a lista ficava vazia, o aviso dizia «a unidade
  será escolhida na próxima tela» mas o **Acessar o Módulo** ficava desativado
  (o INVENTARIADOR exige filial): sem saída para o INVENTARIADOR, nem para
  cadastrar a filial.
- **Agora (2):** com a lista vazia, quem administra a base segue para a
  **Unidade Operacional** (é lá que a filial é escolhida/cadastrada) e o aviso
  diz isso. O auditor continua bloqueado, com a instrução de pedir ao
  administrador (evita o vaivém `/unit` ↔ `/contexto`).
- **Teste:** `src/__tests__/unitContextUtils.test.ts` cobre base de outro
  contrato, ativos sem filial, SQL por contrato e contrato não resolvido;
  `src/__tests__/accessFlowStandardization.test.ts` cobre a exceção do
  administrador e a manutenção do bloqueio do auditor.

### Corrigido — o «Voltar» do Gestor de Base devolve ao PAINEL COMPLETO

- **O que era:** a rota `/db-manager` tinha o regresso fixo em
  `pushScreen(AppScreen.MODULE_SELECTION)`. Sair do Gestor de Base caía sempre
  na tela legada `/modules` («Selecione o módulo de trabalho»), fora da trilha
  única (contrato → hub → PAINEL COMPLETO) e em círculo para o auditor, cuja
  `UNIT_SELECTION` é rebatida para o contrato pelo RouteGuard.
- **Agora:** `onBack={popScreen}` recua um passo no histórico e devolve o hub
  (`MAIN_MENU`), que reabre o PAINEL COMPLETO de onde se veio; sem histórico,
  ancora no CONTRATO DE TRABALHO.
- **Uma regra só:** `historicoAposVoltar` e `VOLTAR_SEM_HISTORICO`
  (`src/utils/routingUtils.ts`) são a única fonte do regresso — o `popScreen`,
  o `DatabaseManagerScreen` e o `LoadHistoryScreen` deixam de apontar para
  `MODULE_SELECTION`. `/modules` deixa de ser destino de «Voltar».
- **Contrato fixado** em `src/__tests__/voltarGestorBase.test.ts`.

### Adicionado — a recusa da nuvem aparece na ficha do ativo

- **Selo de falha e reenvio no detalhe:** `AssetListItem` e o botão global já
  mostravam a recusa, mas na ficha o operador via só «PENDENTE NUVEM» — sem
  motivo, sem idade e sem forma de tentar outra vez. `AssetDetail` passa a
  mostrar um aviso vermelho com o motivo e a idade (`syncFailureInfo`) e um
  botão **Tentar agora** que chama `processDataSyncQueue` (o mesmo caminho do
  botão global e do ciclo de fundo) e relê a tabela viva `ativos` para o selo
  desaparecer quando o ativo sobe. `_is_synced = 1` cala o aviso mesmo com
  carimbo antigo, como no cartão.

### Corrigido — a guarda de perímetro usa o núcleo único e não tranca por uma leitura má

- **Distância própria fora do núcleo:** o `GPSComplianceGuard` calculava a
  distância com `@turf/turf`, fora do núcleo de GPS que o resto do app já usa —
  outra regra de validação, outro cálculo, outro comportamento. Passa a decidir
  por `DecisorDePerimetro` (`utils/gpsPerimeter`), que assenta no núcleo único e
  leva a precisão da leitura para a decisão.
- **Histerese contra o jitter:** uma leitura isolada fora do raio já não tranca o
  auditor (o sensor de celular oscila dezenas de metros parado). A primeira
  leitura fora mantém o acesso e só a confirmação bloqueia; leitura repetida ou
  salto fisicamente impossível são descartados, e o monitor contínuo passa a
  aceitar posição em cache até 60 s (antes 30 s).
- **Custo:** o auditor que está mesmo fora do perímetro mantém o acesso durante
  a confirmação — uma folga deliberada, não um bypass: o admin continua a ser o
  único perfil que entra sem perímetro.

### Alterado — dois auditores no mesmo ativo deixam de se atropelar

- **O que era:** o merge do pull era last-write-wins por APARELHO. Com a cópia
  local pendente (`_is_synced = 0`), o `{ ...nuvem, ...local }` entrava inteiro —
  a conferência feita por outro auditor, já na nuvem, desaparecia por causa de
  uma edição noutro campo (endereço, descrição, foto). O conflito era detectado
  e registado na trilha, mas a decisão do outro lado perdia-se.
- **O que passa a ser:** o merge decide por grupos, com os carimbos que já
  existem (`_dataLeitura`, `_gps_at`, `_lastUpdated`, `updated_at`). A
  **conferência** e o **ponto de GPS** ficam com a leitura mais recente — venha
  ela da nuvem ou deste aparelho; o **resto dos campos** continua a ser deste
  aparelho, porque é trabalho de campo por subir. Resultado: um auditor fica com
  a conferência e o outro mantém o endereço que editou.
- **Regra única:** `src/utils/mergePorCampo.ts`, usada pelo pull completo
  (`App`) e pelo delta (`mergeDeltaPull`). A exclusão da nuvem continua a vencer
  o registo inteiro.
- **O `status` só volta quando é prova de conferência:** a conferência da nuvem
  a vencer repunha o `status` inteiro, e um estado pendente deste aparelho
  («EM MANUTENÇÃO», «BAIXADO»…) era apagado sem nunca ter subido. O campo
  continua no grupo da conferência **apenas** quando o valor da nuvem é o
  marcador (`statusDeConferencia`, o mesmo predicado do desmarcar); um estado
  de outro teor fica com quem o alterou. Se o aparelho não tiver o campo, o da
  nuvem mantém-se.
- **Limite (declarado):** fora da conferência e do GPS o modelo não tem carimbo
  por campo, por isso continua a vencer este aparelho — mas o conflito deixa de
  ser silencioso: a trilha grava `SYNC_CONFLICT` com os grupos em disputa.
- **Sem schema novo:** nenhuma coluna, nenhuma migração, nenhum SQL para correr.

## [2.9.0] — 2026-11-20

### Alterado — o pull grava a base uma vez, não três

- **Três passagens para o mesmo pull:** o download gravava as 12.636 linhas nos
  três espelhos, e o `saveInventory` que vinha a seguir reescrevia a base inteira
  (`bulkInsertAssets`) e ainda o espelho do `localDb` — três passagens completas
  para corrigir as poucas linhas em que a decisão local vence a da nuvem. O
  delta, que é o pull do dia a dia, tinha o mesmo custo: algumas dezenas de
  linhas novas reescreviam a base inteira.
- **Ganho ESTRUTURAL (a única alegação deste item):** por pull completo, as
  linhas escritas nos espelhos passam de **37.908** (3 × 12.636) para **12.656**
  (uma passagem do download + o subconjunto com decisão local). O delta passa de
  37.908 para o número de linhas com decisão local — no teste, **2 de 200**.
- **Sem alegação de tempo:** não há medição de tempo no aparelho. O harness de
  testes usa `fake-indexeddb`, que mede a semântica do código e não o custo do
  IndexedDB real (lá, actualizar uma linha existente é muito mais caro do que
  inserir uma nova), pelo que nenhum número de milissegundos deste trabalho
  sustenta ganho de tempo. Só medições no APK, comparando o mesmo pull antes e
  depois, poderiam sustentá-lo.
- **O quê:** o pull passa `skipSqlAssetsInsert` ao `saveInventory` (grava
  configuração e cache, não os ativos) e persiste à parte, numa única transação
  (`sqliteService.persistAssetsBatch`), só as linhas cuja decisão local foi
  reposta — GPS mais recente (`preservarGpsMaisRecente`), pendência preservada e
  edição por enviar. O merge do delta passou a ser uma regra própria
  (`utils/mergeDeltaPull`), que devolve o estado e a lista `decisaoLocal`. O
  mapeamento nuvem→espelhos vive num método só (`mapAssetToDexie`), usado pelo
  lote e pelo subconjunto, para os dois não divergirem; o subconjunto respeita o
  `_is_synced` de cada linha.
- **Prova:** `src/__tests__/pullEmLotes.test.ts` (7 casos) fixa o subconjunto
  (GPS nas duas grafias e proveniência nos três espelhos, `_is_synced` das
  pendentes preservado, linhas fora do subconjunto intactas, guarda entre
  contratos, um único mapeamento) e `src/__tests__/deltaPullDecisaoLocal.test.ts`
  (7 casos) fixa o caminho do delta: 200 linhas na base, delta de 2 linhas com
  decisão local (GPS do aparelho e edição por enviar) → exactamente 2 voltam ao
  disco, as outras 198 ficam como o download as gravou, a base continua com 200
  e a pendência continua pendente.


### Alterado — as falhas de envio têm teto: uma linha por dia

- **A trilha preservada crescia sem limite:** as recusas de envio
  (`SYNC_RECORD_FAIL`/`SYNC_RECORD_EXCEPTION`) ficaram fora do expurgo de 7 dias
  — são a prova de por que um ativo não subiu —, mas a janela de deduplicação era
  de 10 min: um ativo preso com o mesmo erro escrevia 144 linhas por dia, para
  sempre, na trilha que existe para diagnosticar exactamente isso.
- **A janela passa a ser o DIA (UTC):** `inicioDoDiaDaFalha` define o corte e a
  mesma assinatura (`primarykey|erro estável`) escreve no máximo uma linha por
  dia. O dia seguinte ganha a sua — a falha continua visível enquanto durar.
- **O histórico já gravado é colapsado:** `idsDeFalhasRepetidas` deixa a linha
  mais recente de cada (ação + registo + dia + assinatura) e o expurgo apaga as
  restantes; o resultado do expurgo passa a reportar `consolidadas`. Linhas de
  falha sem assinatura legível não são tocadas (não há como provar que são a
  mesma). O resto da trilha continua a expirar aos 7 dias.
- **Assinatura mais estável:** ids de pedido («req 42», «pedido #7») passam a
  marcador `<pedido>` — a regra dos números de 6+ dígitos não os apanhava e cada
  ciclo reabria a janela.
- **Prova:** `src/__tests__/tetoLinhasFalha.test.ts` (9 casos) — 100 ciclos
  espalhados pelas 24 h do mesmo dia → 1 linha (com a janela de 10 min: 100),
  dia seguinte → 2, erros diferentes no mesmo dia → linhas diferentes, expurgo a
  colapsar 30 linhas do mesmo dia em 1 e a preservar dias distintos, e a regra
  pura (`inicioDoDiaDaFalha`, `chaveDeFalhaNoDia`, `idsDeFalhasRepetidas`). Os
  testes de `syncRecordFailAudit` passam a fixar o contrato do dia (11 min
  depois ainda é a mesma linha; ontem permite a de hoje).

### Corrigido — os últimos ecrãs que decidiam a conferência sozinhos

- **A ficha PDF não mostrava a conferência:** imprimia `_conferidoEm`/
  `_conferidoPor`, campos que não existem no registo — TODOS os cartões saíam
  «DATA AUDITORIA: PENDENTE» e «AUDITOR: NÃO IDENTIFICADO», mesmo os conferidos
  no campo. Passa a usar `auditoriaDoAtivo` (`isConferido` + `_dataLeitura` +
  `_auditor`), com a data legível no formato que o documento já usava.
- **A ficha de impressão dava conformidade por omissão:** sem a coluna de
  auditoria dizia «Conferência física realizada sem ressalvas» também para itens
  por conferir; agora só o diz quando `isConferido` confirma, e os restantes
  ficam «Aguardando conferência física».
- **A coluna de auditoria deixou de ser sobrescrita pela etiqueta:** o fluxo de
  aplicar localização gravava `AUDITOR_STATUS_CONFERENCIA = TAG_INVENTARIO`
  («ETIQUETAR», «ADOTADO»…), apagando a prova `'SIM'` de quem já tinha
  conferido o ativo; agora grava `'SIM'`/`'NAO'` pela regra única.
- **Prova:** `src/__tests__/touchpointsConferido.test.ts` (8 casos) cobre a
  leitura única (`auditoriaDoAtivo`) e o contrato dos ficheiros — nenhum volta a
  ler `_conferidoEm`/`_conferidoPor`, a dar conformidade por omissão, a
  sobrescrever a coluna com a etiqueta ou a decidir pela marca crua
  (`!x._conferido`, `_conferido === 1`, `Number(_conferido)`,
  `AUDITOR_STATUS_CONFERENCIA === 'SIM'`) fora de `utils/conferencia.ts`.
  Com as duas regressões repostas, 2 casos falham.
- **Justificados (escritas, não decisões):** `_conferido: false` ao desmembrar
  (`App.tsx`, filho nasce por conferir), `assetRepository.updateStatus` e os
  seeds de `sqliteService`/`stressTestService` (recebem o booleano já decidido),
  `dedupAssets`/`UnitSelector` (gravam `isConferido`), `syncService` e
  `supabaseService` (leem pela regra), `localDbService.mergeCopiasDeAtivo`
  (merge monotónico por `isConferido`) e os filtros de chaves de `AuditLogs` e
  `constants/schema`.

### Alterado — as grafias antigas de «conferido» ficam numa só

- **A marca continuava gravada como veio:** `isConferido` já aceitava tudo —
  `true`/`false` (Dexie e app), `1`/`0` (carga e espelho SQLite), `'true'`/`'1'`
  (JSON importado) e a coluna de auditoria `AUDITOR_STATUS_CONFERENCIA = 'SIM'`
  —, mas cada gravado guardava a sua grafia. Como a decisão por tempo do pull só
  compara datas quando elas existem, a conferência antiga sem data nunca podia
  valer contra a nuvem.
- **Migração única e idempotente:** `utils/conferencia.normalizarMarcaConferencia`
  decide o patch (é regra, não varredura) e
  `sqliteService.migrateLegacyConferencia()` aplica-o aos três espelhos numa só
  transação, uma vez por base (marcador `f0_conferido_canonical_v1` em
  `SYSTEM_CONTEXT`), no arranque logo a seguir à migração de casing. A marca
  passa a `1` (número) e a data da leitura é preenchida a partir de
  `_dataLeitura` ou, na falta dela, de `_lastUpdated`.
- **Não inventa datas nem desmarca ninguém:** a conferência sem data fica só com
  a flag normalizada — uma data fabricada («agora») faria a decisão local ganhar
  o merge por fabrico. Registos sem prova de conferência ficam como estão.
- **Relatório:** o arranque registra quantos registos (por `primarykey`) e
  quantas linhas dos espelhos foram convertidos.
- **Prova:** `src/__tests__/migracaoConferido.test.ts` (9 casos) — as quatro
  grafias e a coluna de auditoria na mesma base, data preservada/derivada/sem
  invenção, desmarcado intacto nos três espelhos, segunda passagem com
  `jaCorrida: true` e o mesmo estado, e o contrato de que o boot chama a
  passagem. Com a regra a deixar passar todos os registos, 5 casos falham.

### Corrigido — nenhum ponto falso no mapa de calor

- **O mapa aceitava mais do que leitura de campo:** o filtro era só
  `isValidCoordinate` (que já barra `(0,0)` e coordenadas fora de faixa), mas
  deixava entrar coordenadas de contingência (`_gps_source = 'synthetic'`:
  âncora/admin/sandbox) e ruído de rede com precisão acima de 150 m
  (`GPS_ACCURACY.DISCARD`). E lia apenas `latitude`/`longitude`: um ativo com o
  ponto só na grafia da nuvem (`gps_lat`/`gps_lng`) desaparecia do mapa.
- **Uma regra para todo o ecrã:** `utils/assetGps.mapPointOf`/`hasMapCoords`
  (coordenada válida + proveniência ≠ `synthetic` + precisão ≤ 150 m) passam a
  servir os pontos, o grid, a área/perímetro, o centro inicial e o contador —
  sempre pela ponte das duas grafias.
- **A proveniência passou a ser gravada:** a conferência escrevia a coordenada
  sem `_gps_accuracy`/`_gps_source`/`_gps_at` e o mapeamento do lote deixava
  cair esses campos. O sensor declara agora `_gps_source = 'sensor'` com a
  precisão e o instante da leitura, e o lote preserva os três — sem isso a regra
  do mapa não tinha o que consultar (e o item 9 fica com a data do GPS exata).
- **Prova:** `src/__tests__/mapaSemPontoFalso.test.ts` (10 casos): sem GPS,
  `(0,0)`, fora de faixa, sintético (e `' Synthetic '`), precisão 151/200/150,
  legado sem proveniência, `gps_lat`/`gps_lng`, prioridade de `latitude`, a
  proveniência a sobreviver ao lote e o contrato de que o ecrã não tem segunda
  regra.
- **Limite:** registo legado sem `_gps_source` continua a entrar no mapa se o
  par for válido (não há como provar a origem retroativamente).

### Corrigido — o pull não regride a coordenada lida no aparelho

- **O ponto voltava atrás:** o merge do pull remontava a linha do ativo a partir
  da nuvem e a coordenada descia com ela. Um aparelho que já tinha lido o GPS no
  campo recebia de volta o ponto antigo que a nuvem ainda guardava (envio
  anterior, outro aparelho) e o mapa de calor voltava ao lugar errado sem
  ninguém tocar no ativo. O delta tinha o mesmo comportamento.
- **Decidido por tempo, nas duas grafias:** `utils/assetGps.preservarGpsMaisRecente`
  repõe `latitude`/`longitude` e `gps_lat`/`gps_lng` quando a leitura local é
  mais recente — pela data do próprio GPS (`_gps_at`) e, na falta dela, pela
  leitura/toque (`_dataLeitura`, `_lastUpdated`) contra a da nuvem (`updated_at`
  incluído). A nuvem mais recente continua a ganhar e, sem data de nenhum dos
  lados, fica a linha da nuvem. A nuvem sem ponto não apaga a leitura local.
- **Prova:** `src/__tests__/pullGpsMaisRecente.test.ts` (9 casos): local mais
  nova vence, nuvem mais nova vence, nuvem sem ponto, local sem ponto válido,
  ausência de datas, prioridade do `_gps_at` e o `updated_at` da nuvem — mais o
  contrato de que o merge completo e o delta usam a mesma regra.
- **Limite:** a decisão é do registo, não de um ponto por campo — se a nuvem
  tiver uma leitura de GPS legítima mais antiga e o aparelho uma mais nova, fica a
  do aparelho (que sobe no envio seguinte).

### Corrigido — o carimbo da falha sai sempre que o registo fica sincronizado

- **Três escritas de sucesso, uma só limpeza:** `markAssetsSynced` (envio em
  massa e fila de fundo) apagava `_syncFailAt`/`_syncFailReason`; a fila de
  **fotos** marcava `_is_synced = 1` com um `.modify` próprio e deixava o
  carimbo agarrado, e o **estado visual** do App copiava o carimbo para a linha
  «sincronizada». A limpeza passa a ser uma regra só
  (`utils/syncFalha.marcarSincronizadoLocal`), e a foto usa o mesmo ponto
  (`markAssetsSynced` com `_photoUrl`).
- **A recusa atrasada já não carimba um registo igual à nuvem:** a tentativa que
  falhou podia chegar depois de outro caminho (envio em massa, fila, foto,
  pull) já ter marcado o ativo como sincronizado — ficava `_is_synced = 1` com
  selo vermelho, e a recusa antiga reaparecia no toque seguinte. `markAssetsFailed`
  passa a ignorar registos já sincronizados; a falha legítima de um pendente
  continua a ser carimbada.
- **Prova:** `src/__tests__/carimboLimpoNoSucesso.test.ts` (7 casos) cobre o
  patch puro, a fila/envio em massa, a foto, o pull com `markSynced`, a corrida
  nas duas ordens (falha→sucesso e sucesso→falha atrasada) e a contra-prova de
  que uma recusa real não é silenciada.
- **Limite:** bases antigas podem ainda guardar carimbos legados em linhas já
  sincronizadas; o selo continua a escondê-los (`syncFailureInfo`) e a próxima
  escrita de sucesso limpa-os.

### Corrigido — o carimbo da falha morre com o registo na limpeza local

- **O selo contava ativos que já não existiam:** a «Limpeza Total» de uma unidade
  (`MainMenu`/`DataManagementPanel`) e a limpeza em massa filtravam o cache do
  localforage e o estado React, mas deixavam as linhas da unidade nos três
  espelhos Dexie (`local_assets`/`ativos`/`assets`) — com o `_syncFailAt`
  agarrado a elas. O contador do selo somava falhas órfãs e a fila de fundo
  voltava a tentar enviá-las a cada ciclo.
- **A cópia de contingência ressuscitava o ativo:** o rascunho
  `gbr_backup_<tenant>_<filial>` em `localStorage` guarda o ativo inteiro
  (carimbo incluído) e o «Recovery Boot» do Inventory relê-o no arranque. Os
  dois caminhos de limpeza passam a descartar o rascunho e a escrita coalescida
  dos ativos removidos; a limpeza total descarta todos os `gbr_backup_*`.
- **Remoção por unidade, numa transação:** `sqliteService.deleteLocalAssetsByUnits`
  apaga dos três espelhos as linhas das unidades limpas. O carimbo sai com a
  linha e nada mais é tocado: os ativos das outras unidades mantêm
  `_syncFailAt`, `_syncFailReason` e a pendência («morre com o registo, nunca
  antes»).
- **Prova:** `src/__tests__/carimboNoReset.test.ts` (5 casos), um por caminho —
  limpeza total, limpeza de uma unidade, limpeza em massa, «Desvincular e
  Reiniciar» (`hardResetDatabase`) e higienização do Gestor de Base — e em cada
  um o ativo mantido fica com o carimbo intacto.
- **Limite:** a limpeza continua a ser por unidade e sem escopo por `tenantid`
  (a mesma regra que o localforage e o estado já aplicam).

### Adicionado — filtro e exportação das falhas de envio na Auditoria

- **A causa de um «Pendente Nuvem» deixa de se procurar à mão:** a aba «Ativos»
  da Trilha de Auditoria ganha o botão **Só falhas**, que isola as recusas de
  envio (`SYNC_RECORD_FAIL`/`SYNC_RECORD_EXCEPTION`) pela mesma regra
  (`ehFalhaDeEnvio`) dos selos e da retenção de 7 dias. O filtro aplica-se por
  cima da busca, da ação e das datas — dá para cruzar «as falhas de ontem».
- **Levar a lista para fora:** com o filtro ligado, dois botões exportam as
  falhas em **CSV** e **JSON**, com as três colunas que interessam:
  `primarykey` (a chave de origem, ou `record_id` na trilha antiga), `motivo`
  (o detalhe da recusa) e `data`. O ficheiro acompanha o que está no ecrã e um
  motivo com aspas não parte o CSV.
- **Prova:** `src/__tests__/auditoriaFiltroFalhas.test.ts` (11 casos) cobre o
  filtro (uma falha, uma conferência), o cabeçalho e as linhas do CSV, o escape
  de aspas, os campos em falta, as duas ações de recusa e o JSON — mais o
  contrato do ecrã (sem uma segunda regra de falha dentro do componente).

### Corrigido — o pull não desfaz a conferência feita no aparelho

- **A marca voltava a «por conferir»:** o merge do pull remontava a linha da
  nuvem e deixava cair a decisão de conferência da cópia local. Bastava a linha
  da nuvem chegar com `_conferido = 0` (ou sem `data_leitura`) para o item
  conferido no campo voltar a «por conferir» no ciclo seguinte, sem que o
  operador tivesse tocado nele outra vez.
- **Decidida por tempo, nunca por omissão:** `preservarPendenciaLocal` passa a
  receber também a linha da nuvem e, quando a decisão local é mais recente que a
  dela, repõe os campos da decisão (`_conferido`, `_auditor`, `_dataLeitura`,
  `AUDITOR_STATUS_CONFERENCIA` e o `status` textual). A comparação é
  `_dataLeitura` com `_dataLeitura` — e o toque (`_lastUpdated`) quando a
  decisão foi desmarcar, que não tem data de leitura própria. Uma conferência
  da nuvem posterior ao toque continua a ganhar, e sem data de nenhum dos lados
  a linha da nuvem fica.
- **Prova:** `src/__tests__/pullPreservaConferencia.test.ts` (9 casos) cobre o
  desmarcar que não regressa, a marca com autor e data, a nuvem posterior, a
  igualdade de conferência com leitura mais recente e a ausência de datas.
- **Limite:** um aparelho com edição pendente e uma conferência alheia mais
  antiga continua a fazer valer a sua decisão; o conflito por campo (item 24b da
  agenda) é o que resolve dois auditores no mesmo ativo.

### Alterado — Dados e Auditoria passam a viver no Painel Completo

- **Um único hub de governança:** a tool grid da Unidade Operacional fica com
  **AJUSTES · PAINEL**; os botões DADOS e AUDITORIA saíram dela. O **Painel
  Completo** (`isAdminMenuOpen`) passa a abrir os painéis **Gestão e Manutenção**
  (`isDataMenuOpen`, ADMIN) e **Auditoria e Concordância** (`isAuditMenuOpen`,
  TRILHA B) como camadas sobre o próprio hub — o «Voltar» de cada um devolve ao
  Painel Completo, sem passar pelo menu.
- **Acesso ao auditor preservado:** o botão PAINEL aparece para ADMIN **e** AUDITOR,
  para que a TRILHA B continue a chegar à trilha de auditoria; os itens
  administrativos do hub ficam ocultos para quem não é administrador.
- **Contrato fixado por teste:** `src/__tests__/painelControleHub.test.tsx` monta a
  grelha (ADMIN e AUDITOR) e prova que só existem AJUSTES e PAINEL, e que o Painel
  Completo abre Gestão e Manutenção e Auditoria (com o «Voltar» a devolver ao hub).
- **Resíduos removidos:** `NavigationParams.openPanel` e o estado do App ficam
  restritos a `'PREFERENCES' | 'ADMIN'`, e saem do efeito do `MainMenu` os ramos
  inalcançáveis de `initialOpenPanel` para `'DATA'` e `'AUDIT'`. O caminho
  `initialDataMenuOpen` (admin com base vazia → Gestão e Manutenção) mantém-se.

### Corrigido — uma só linha de auditoria por alteração em `public.assets`

- **Duas linhas por `UPDATE`:** dois triggers na mesma tabela chamavam duas
  funções de auditoria (`log_asset_changes` e `trg_audit_asset_changes`), e cada
  alteração entrava duas vezes em `public.asset_logs` — a Auditoria mostrava
  pares idênticos e qualquer contagem pela trilha valia o dobro.
- **Um só escritor no servidor:** `scripts/assets-auditoria-unica.sql` remove os
  triggers que chamam `log_asset_changes` (por função, porque o nome do trigger
  varia por base) e deixa a função como pass-through (`RETURN OLD` no `DELETE`).
  Fica apenas `trg_audit_asset_changes`, que cobre CREATE/UPDATE/DELETE, usa o
  e-mail do JWT e grava `timestamp`. A trilha de campo escrita pelo app
  (`auditService.logAssetChange`) não é tocada.
- **Sem risco de ficar sem trilha:** se houver duplicados para remover e a função
  canónica não existir, o script aborta em vez de apagar o segundo escritor.
  Idempotente, com bloco de verificação por `BEGIN … ROLLBACK` no cabeçalho.
- **Prova:** `src/__tests__/assetsAuditoriaUnica.test.ts` fixa o contrato (um só
  escritor, remoção por função, trava antes do `DROP`, pass-through sem
  `asset_logs`) e garante que o bootstrap não reintroduz o segundo trigger.

### Corrigido — o índice da chave de origem tem de servir de alvo ao `ON CONFLICT`

- **Uma base criada pelo bootstrap recusava o upsert da fila:** o
  `docs/supabase_bootstrap.sql` criava `assets_tenant_primarykey_key` como
  índice único **parcial** (`… WHERE primarykey IS NOT NULL`). O PostgREST não
  envia o predicado, o PostgreSQL não consegue inferir o índice para o
  `ON CONFLICT (tenantid, primarykey)` e a escrita vira `INSERT`, que colide no
  próprio índice — `23505` em vez de actualização, e o cartão do ativo preso em
  «FALHA DE ENVIO» a cada ciclo de sincronização. O predicado era redundante:
  num índice único, NULLs são distintos por omissão. O índice passa a ser total
  no bootstrap e há `scripts/fix-assets-conflict-index.sql` para alinhar bases
  antigas; `src/__tests__/assetsConflictIndex.test.ts` fixa as colunas do índice
  iguais a `ASSETS_CONFLICT_TARGET` e proíbe o predicado de voltar.

### Corrigido — a auditoria de ativos deixava de abortar as escritas

- **`log_asset_changes()` lia a coluna legada:** a função, criada na base fora
  do repositório, gravava `NEW._auditor` em `asset_logs.user_email`. Nas linhas
  com `_auditor` nulo o `INSERT` recebia NULL e — como `user_email` é
  `NOT NULL` — a transacção inteira abortava com `23502`. Toda a `UPDATE`
  desses ativos falhava na nuvem, incluindo o restauro pelo app, que passava na
  trava `assets_bloquear_ressurreicao` e estourava a seguir na auditoria.
  O e-mail passa a vir de `coalesce(auditor, _auditor, JWT, 'system@gbr.com.br')`,
  lido por `to_jsonb(NEW)` para não depender de a coluna existir em todas as
  bases. Script: `scripts/fix-asset-log-auditor-legado.sql`; contrato guardado
  por `src/__tests__/assetLogAuditorLegado.test.ts`.

## [2.8.1] — 2026-11-20

### Adicionado — trava no servidor contra a ressurreição de ativos apagados

- **A exclusão deixa de depender do cliente:** a guarda do #128 só existe no
  APK que a tem. Um APK antigo — ou uma cópia local que nunca recebeu a
  exclusão — envia `is_deleted = false` sobre a linha apagada e o ativo volta
  para todos. O trigger `assets_bloquear_ressurreicao` (`BEFORE UPDATE` em
  `public.assets`) recusa essa escrita com P0001, excepto quando a mesma
  escrita traz um `restored_at` novo.
- **A marca de restauro é explícita:** `restored_at` (coluna nova) só é enviada
  pelo caminho de restauro (`syncAssetsToCloud(..., { allowUndelete: true })`,
  usado por `restoreAsset`). Update normal de um ativo apagado passa (a flag
  fica `true`); restauro passa (traz a marca).
- **Blocos SQL:** `scripts/assets-restauro-trigger.sql` para a base actual e
  `docs/supabase_bootstrap.sql` para as bases novas, ambos idempotentes.

### Corrigido — a exclusão que vence a subida passa a ser aplicada ao registo local

- **O registo ficava pendente para sempre:** quando a guarda de envio
  encontrava a linha já apagada na nuvem, nada era enviado mas o registo local
  continuava `_is_synced = 0`. A fila voltava a tentá-lo — e a gravar
  `SYNC_DELETE_WINS` na trilha — a cada ciclo de 60 s, até um pull chegar.
  `markAssetsDeleted` aplica a exclusão no próprio ciclo (`_is_deleted = 1`,
  `_is_synced = 1`, sem carimbo de falha): o registo sai da fila e das listas,
  e o envio em massa faz o mesmo com as linhas que descarta.
- **A trilha tem janela:** `SYNC_DELETE_WINS` é registada uma vez por registo e
  por janela de 10 min. Mesmo que uma gravação de estado atrasada reponha a
  cópia como pendente, a trilha não ganha uma linha por ciclo.

### Corrigido — a subida deixa de reativar um ativo apagado na nuvem

- **O upsert não lia o estado remoto:** um aparelho que ficou offline com a
  cópia ativa de um ativo apagado noutro lado reenviava-a e reactivava a linha
  em todos os aparelhos — a exclusão nunca era definitiva. O envio passa a
  perguntar à nuvem antes de escrever (`fetchCloudDeletedKeys`, uma consulta por
  lote) e deixa de fora as chaves apagadas, tanto no espelhamento
  (`syncAssetsToCloud`) como na fila de fundo (`processDataSyncQueue`).
- **O restauro é a única excepção:** `syncAssetsToCloud(..., { allowUndelete:
  true })`, usado só por `restoreAsset` — é a operação que pode dizer «vivo»
  sobre uma linha apagada.
- **Sem ciclo de pendência:** com a linha apagada, o pull deixa de preservar a
  pendência local (`devePreservarPendencia`). Antes o registo voltava a
  «Pendente Nuvem» e o envio tentava subi-lo em todos os ciclos.
- **Sem a coluna na nuvem a guarda fica inerte:** se a consulta falhar (schema
  antigo), o envio segue como antes — nunca um bloqueio.

### Corrigido — a exclusão da nuvem vence a edição pendente (o ativo deixa de ressuscitar)

- **A cópia local desfazia a exclusão:** o merge do pull reaplica a cópia local
  por cima da linha da nuvem para não perder alterações por subir. Um aparelho
  que ficou com `_is_deleted = 0` (offline durante a exclusão, `delete` que
  falhou antes, base antiga) desfazia a exclusão em todos os aparelhos no ciclo
  seguinte, sem ninguém tocar no ativo. A exclusão não é um campo do registo: é
  o registo inteiro — quando a nuvem diz «apagado», a cópia local perde por
  inteiro, a pendência é largada (não há o que enviar de um registo apagado) e
  a trilha regista `SYNC_DELETE_WINS`. Com a linha viva na nuvem, a edição
  local continua a ganhar como antes (regra em `src/utils/pendencia.ts` →
  `mesclarComExclusao`).

### Adicionado — a exclusão de um ativo chega à nuvem e desaparece nos outros aparelhos

- **O soft delete não saía do aparelho:** `_is_deleted` vive só no registo
  local, a tabela `assets` não tinha onde o guardar e o payload não o enviava.
  A linha da nuvem ficava intacta, o pull seguinte devolvia-a ativa e o ativo
  «ressuscitava» no outro telemóvel — e, ao reiniciar, no próprio aparelho que o
  apagou. A coluna `is_deleted` passa a viajar no envio em massa
  (`buildPayload`) e na fila (`processDataSyncQueue`), e o pull traduz-a de
  volta para `_is_deleted` (`mapCloudAssetRow`). Bloco SQL em
  `scripts/assets-exclusao.sql` para a base actual e em
  `docs/supabase_bootstrap.sql` para as bases novas.
- **A linha continua na nuvem, marcada:** nada é apagado com `delete`, para o
  restauro e a auditoria continuarem possíveis. O restauro sobe
  `is_deleted = false`.
- **A exclusão grava-se no disco antes de falar com a nuvem:** antes só o modo
  interno escrevia o registo apagado (o modo Supabase só o enviava), e o
  `saveInventory` seguinte não apaga linhas — a exclusão perdia-se ao reiniciar
  e o envio seguinte ressuscitava o ativo.

### Corrigido — o `updated_at` de `assets` passa a mudar em cada actualização

- **A conferência de um aparelho não chegava aos outros:** o pull delta baixa
  `updated_at > checkpoint`, mas a coluna só tinha `DEFAULT now()` — valia no
  `INSERT` e nunca mais. O upsert da fila e o espelhamento actualizavam a linha
  (`conferido`, `auditor`, `data_leitura`) sem tocar no carimbo, e a alteração
  ficava invisível a todos os aparelhos até um pull completo. Um trigger
  `BEFORE UPDATE` (`assets_touch_updated_at`) passa a escrever
  `NEW.updated_at = now()` no servidor — bloco em
  `scripts/assets-updated-at-trigger.sql` para a base actual e em
  `docs/supabase_bootstrap.sql` para as bases novas.
- **O cliente não escreve o carimbo:** a fila continua a não enviar
  `updated_at` de propósito. Com o relógio do aparelho adiantado, um carimbo do
  cliente empurrava o checkpoint do pull para o futuro e os restantes aparelhos
  saltavam alterações até esse instante. O carimbo é do servidor; o app só lê.
- **Linhas sem carimbo:** o backfill (`updated_at = COALESCE(created_at,
  now())`) tira do limbo as linhas antigas, que nunca apareciam no delta.

### Corrigido — o `23505` do espelhamento deixa de contar como sincronizado em silêncio

- **A chave existe com outro `id`:** no isolamento por ativo de
  `syncAssetsToCloud`, um `23505` em `(tenantid, primarykey)` era contado como
  sucesso e o payload era deitado fora — o aparelho ficava «sincronizado» e a
  nuvem por actualizar, com a conferência perdida sem aviso. O envio passa a
  repetir o upsert com `onConflict: 'tenantid, primarykey'`, que actualiza a
  linha certa (mantendo a adaptação de `id`/colunas do `sendBatch`). Só se a
  repetição também falhar é que o ativo é dado como recusado, com motivo.

### Corrigido — o timeout deixa de ser carimbado como recusa definitiva

- **Timeout ≠ recusa:** quando o pedido não responde em 15 s, a fila carimbava
  `_syncFailAt` como se a nuvem tivesse recusado o registo — o cartão ficava
  vermelho («Falha de envio») e o operador lia «Tempo esgotado» 14 min depois
  como recusa de dados. `isSyncTimeoutError` (`src/services/syncQueueGuards.ts`)
  separa os dois desfechos: no timeout o registo continua «Pendente Nuvem», a
  trilha guarda `SYNC_RECORD_EXCEPTION` com o motivo «Servidor não respondeu ao
  envio em 15 s — nova tentativa automática» e o ciclo seguinte volta a tentar.
- **O ciclo não insiste com o servidor mudo:** depois de um timeout o laço dos
  registos pára (200 ativos × 15 s seriam 50 minutos presos) e o botão manual
  continua disponível.

### Corrigido — a fila actualiza a linha existente em vez de falhar com `duplicate key`

- **Alvo de conflito na fila:** `processDataSyncQueue` fazia
  `upsert(payload)` sem `onConflict`. A fila não envia `id`, o PostgREST usava a
  chave primária `(tenantid, id)` e o `INSERT` caía sempre no índice único
  `(tenantid, primarykey)` — um ativo que já existia na nuvem ficava em `23505
  duplicate key` em cada ciclo e nunca recebia a conferência. O upsert passa a
  declarar `onConflict: 'tenantid, primarykey'`, o que actualiza a linha
  existente sem tocar no `id`; o alvo acompanha também a repetição que retira
  uma coluna inexistente (PGRST204).
- **`42P10` accionável:** quando a nuvem não tem o índice único em
  `(tenantid, primarykey)`, o motivo mostra primeiro a acção a tomar («falta o
  índice único…», ver `docs/supabase_bootstrap.sql`) em vez de repetir o pedido
  sem explicação.

### Corrigido — a mesma recusa não volta à trilha por causa do texto volátil

- **A assinatura da falha é estável:** a deduplicação de
  `SYNC_RECORD_FAIL`/`SYNC_RECORD_EXCEPTION` comparava `primarykey|detalhe` com
  o detalhe cru. Como a mensagem pode trazer id de pedido, UUID, data/hora ou
  `ficheiro:linha` da pilha, cada tentativa gerava uma assinatura nova e a mesma
  recusa era registada outra vez em cada ciclo de 60 s. `assinaturaDeFalha`
  (`src/utils/syncFalha.ts`) passa a guardar só a causa: código de erro e
  mensagem, com o resto trocado por marcadores fixos. Linhas antigas são
  normalizadas também na leitura, por isso continuam a contar na janela.

### Corrigido — o pull e o expurgo não apagam a prova da falha de envio

- **Descer a base já não apaga o carimbo:** o merge do pull remontava a linha
  local com a versão da nuvem e só preservava `_is_synced`/`_lastUpdated`,
  deixando cair `_syncFailAt`/`_syncFailReason` — o selo vermelho desaparecia a
  cada pull e o registo recusado voltava a parecer apenas «na fila».
  `preservarPendenciaLocal` passa a receber o registo local inteiro e a manter
  o carimbo (e a data do toque) quando eles existem, sem inventar nenhum.
- **O expurgo de 7 dias deixa de apagar as recusas do envio:** as linhas
  `SYNC_RECORD_FAIL`/`SYNC_RECORD_EXCEPTION` são a causa registada de um ativo
  que não sobe e passam a sobreviver ao *disk saturation guard*
  (`src/services/auditoriaRetencao.ts`); o resto da trilha continua a ser
  expurgado aos 7 dias.

### Adicionado — a falha de envio fica visível ao lado do ativo

- **O aparelho distingue «na fila» de «recusado»:** uma recusa da nuvem só
  existia em `audit_logs` (`SYNC_RECORD_FAIL` / `SYNC_RECORD_EXCEPTION`), longe
  do cartão. Os dois caminhos de envio — o ciclo de fundo
  (`processDataSyncQueue`) e o envio em massa (`syncAssetsToCloud`, usado pelo
  autosave, pelo push delta de boot e pelo Gestor) — passam a carimbar o próprio
  registo local (`_syncFailAt`/`_syncFailReason`, `src/utils/syncFalha.ts`), no
  máximo uma vez por janela de 10 min com o mesmo motivo. O carimbo é apagado
  quando o envio é aceite, pelos dois caminhos (`markAssetsSynced`).
- **Selo vermelho no cartão:** o ativo com recusa mostra «Falha de envio ·
  {motivo} · há X» em vez do âmbar «conferência por enviar», sem esconder que
  continua pendente.
- **Botão global em vermelho:** o contador de sincronização mostra quantos
  pendentes têm falha («N falhas de envio») e mantém o toque para forçar o envio.
- **A falha aparece na aba «Ativos» da Auditoria:** as duas ações passam a ser
  classificadas como de ativo e pintadas de vermelho, junto da conferência que
  explica.

### Corrigido — o GPS da conferência chega à ficha, ao mapa e à nuvem

- **Uma ponte para o par de coordenadas:** a conferência grava `latitude`/
  `longitude`, mas a nuvem guarda o mesmo ponto em `gps_lat`/`gps_lng` e o
  envio não convertia — o ativo subia sem coordenada. `src/utils/assetGps.ts`
  faz a conversão nos dois sentidos e é usada pelo envio
  (`syncAssetsToCloud`), pelo ciclo de fundo (`processDataSyncQueue`), pelo
  pull (`mapCloudAssetRow`) e pela gravação local
  (`bulkInsertAssetsOfflineFirst`, que descartava `latitude` ao remontar a
  linha). O ponto da conferência passa a aparecer na ficha e no mapa de calor.
- **O envio não apaga a coordenada da nuvem:** o payload só leva `gps_lat`/
  `gps_lng` quando o ativo tem leitura válida no aparelho. Sem leitura as
  colunas ficam fora do `upsert` (e não a `null`), por isso um ativo conferido
  sem GPS — ou com a leitura descartada — preserva o ponto que já está gravado
  no Supabase.
- **A captura já não perde leitura utilizável:** a conferência cortava a
  leitura aos 3 s e só aceitava até 50 m. Passa a aceitar até ao limite de
  descarte (150 m) e a esperar os limites do sensor (10 s nativo, 5 s web).
- **A Trilha de Auditoria já não abre vazia:** no modo SUPABASE o ecrã lia
  apenas `asset_logs`/`audit_logs` da nuvem, onde a conferência feita no
  aparelho nunca é escrita. Passa a mostrar também a trilha local (Dexie),
  unida à da nuvem e sem duplicar o mesmo evento.

### Corrigido — «CONFERIDO» passa a ter uma regra e uma escrita só

- **Uma definição da regra:** os contadores (unidade, painel, conciliação), a
  etiquetagem, a busca ativa, o seletor de unidade e a deduplicação de cópias
  liam a conferência cada um à sua maneira — uns `_conferido === 1`, outros
  `!!_conferido`, outros só a coluna de auditoria
  (`AUDITOR_STATUS_CONFERENCIA === 'SIM'`). Todos passam a ler `isConferido`
  (`src/utils/conferencia.ts`), que aceita a flag em qualquer das grafias
  (`true`, `1`, `'1'`) e a coluna de auditoria. Deixa de haver ativo contado
  como pendente num ecrã e conferido noutro só porque a marca veio da coluna.
- **Uma escrita para marcar e desmarcar:** cada ecrã montava o patch à mão —
  uns `_conferido: 1`, outros `true`, uns com `_dataLeitura`, outros sem —, e o
  desmarcar de um não resistia ao envio do outro. `marcarConferido` e
  `desmarcarConferido` são agora o par único (com `alternarConferencia` no
  toque), gravado pelo cartão do inventário, pelo detalhe do ativo, pela
  conciliação, pela etiquetagem, pela persistência e pelo espelho local.
- **O tipo acompanha as grafias:** `_conferido` (`MarcaDeConferencia`, em
  `src/utils/conferencia.ts`) admite booleano, `1`/`0` e o texto legado
  (`'true'`, `'1'`, `'0'`), que é o que existe no Dexie, no espelho SQLite e no
  JSON importado. A fronteira do banco normaliza nos dois sentidos: escrever
  `'true'` grava 1 e ler `'1'` entrega `true` à UI (antes o texto voltava como
  pendente). As leituras cruas que sobravam — a normalização do arranque
  (`!a._conferido`), o merge das três tabelas em `localDbService`
  (`prev._conferido ?? next._conferido`), a contagem por localidade e a
  importação de JSON — passam pela regra (`isConferido`), e a marca pela
  grafia canônica (`marcaLocalConferida`).
- **Merge das três tabelas decidido e escrito:** quando `ativos`, `assets` e
  `local_assets` discordam, a conferência continua monotónica (basta uma cópia
  conferir), mas a prova — `_auditor`, `_dataLeitura` e a coluna de auditoria —
  passa a vir da **cópia que conferiu**, e não da de maior precedência.
  `docs/DECISAO_MERGE_CONFERIDO.md` compara as opções (monotónico, precedência
  da cópia viva, recência), recomenda esta e mostra o efeito em cada ecrã; a
  desmarcação continua a ganhar porque escreve as três tabelas na mesma
  transacção.
- **Desmarcar apaga todas as provas de conferência:** o `status` textual com
  «CONFERIDO» é marcador lido pelo envio e pelo pull da nuvem, por isso
  desmarcar só a flag deixava o item voltar conferido na sincronização
  seguinte. `statusAoDesmarcar` troca **só** o marcador por `PENDENTE` (um
  status de outro teor fica como está), a coluna de auditoria vai a `NAO` e a
  `_dataLeitura` é apagada. O filho criado na unitarização deixou de herdar o
  `status` conferido do pai.
- **A conferência da planilha sobrevive ao Gestor de Base:** a carga gravava
  `_conferido: 0` fixo, pelo que um arquivo já conferido entrava inteiro como
  pendente. A linha passa a ler o `status` e a coluna de auditoria pelo
  predicado — o mesmo caminho que a exportação usa para devolver o estado.
- **A exportação devolve o estado pela regra:** o de-para e a coluna de
  auditoria do Excel/CSV saíam de `_conferido === 1`, e um ativo conferido pela
  coluna de auditoria era exportado como «NAO».
- **O de-para do endereço é uma regra só:** a exportação do App comparava
  `endereco` com o local auditado por `normalizeKey` e a do painel (`GBR_AUDIT`)
  por `===` — o mesmo ativo saía «COM ALTERAÇÃO» num ficheiro e «SEM ALTERAÇÃO»
  no outro. O bloco «Fluxo de Adoção» do cartão e do Kardex também abria com
  `_localMaster !== endereco` cru, mostrando uma adoção que só existia na
  caixa das letras. As quatro pontas passam a chamar `mesmoEnderecoAuditado` e
  `rotuloDePara` (`src/utils/assetAddress.ts`), com a mesma tolerância de
  localidade do resto do app.
- **A nuvem lê o predicado:** `buildPayload` e `conferidoDaNuvem` deixaram de
  repetir a derivação à mão; a coluna remota `conferido` é aceita em qualquer
  das grafias (`true`, `1`, `'1'`, `'true'`) e o conflito do pull e o
  enriquecimento GPS no arranque também. O marcador `status` com CONFERIDO
  continua a valer — é o backfill dos registos anteriores à coluna.
- **O gate deixou de ter exceções:** `conferenciaUsoUnico.test.ts` já não
  carrega lista de sítios por migrar e falha em qualquer cópia da regra — e em
  qualquer comparação de `AUDITOR_STATUS_CONFERENCIA` com `'SIM'` fora do
  predicado. A cobertura nova fixa a escrita (`conferidoEscrita`), o desmarcar
  (`conferidoDesmarcar`), a exportação (`conferidoExportacao`), os contadores e
  a conciliação (`conferidoSitios`), a leitura da nuvem
  (`cloudConferenciaLeitura`, `mapCloudAssetRow`) e a importação verbatim da
  planilha (`importVerbatim`).

### Adicionado — a conferência passa a ser verificável fora do app

- **Prova da carga da planilha a correr no CI:** `provaCargaPlanilha.test.ts`
  estava sempre `skipped` — existia, mas nunca provava nada. O passo dos testes
     do workflow de CI automático (agora removido) passa a definir `PROVA_CARGA_SINTETICA=1`, e a prova importa
  4.000 linhas pelo caminho real do Gestor de Base (duas filiais, chaves de
  origem repetidas e linhas sem chave), comparando planilha N · base N linha
  por linha. Se a variável desaparecer do workflow, o ficheiro falha em vez de
  voltar a saltar em silêncio; na máquina continua opt-in (`npm run
  prova:carga`), para não pesar cada `npm test`.
- **Diagnóstico da conferência na nuvem:**
  `scripts/assets-conferencia-diagnostico.sql` reúne em blocos A–E, somente
  leitura, a verificação da migração (colunas e índice), o backfill do marcador
  legado, o autor e a data da leitura, o volume e o ritmo por filial, as chaves
  de origem repetidas e um veredicto de cinco linhas.
  `docs/DIAGNOSTICO_CONFERENCIA.md` diz a ordem dos passos e o que fazer em
  cada falha, e `diagnosticoConferencia.test.ts` impede que o SQL ganhe
  DML/DDL fora dos comentários ou se afaste da migração e do documento.

### Corrigido — Leitura de código de barras, lanterna e zoom do scanner

- **Leitura 1D a 10 leituras/s:** a configuração anterior limitava a câmara a
  5 fps e descodificava a `fps: 2` — duas hipóteses por segundo, insuficientes
  para um Code 128 ou Code 39 de etiqueta pequena, mesmo visível no ecrã. Passa
  a descodificar 10 leituras/s (6 em economia de bateria), a capturar a 15 fps
  (10 em economia) e a usar `disableFlip` (a câmara é a traseira).
- **Leitura cega: captura de volta a 1280x720 e região de leitura fixa:** o
  html5-qrcode desenha a região de leitura num canvas do tamanho do viewfinder
  em píxeis CSS (~350 px de largura), por isso pedir 1920x1080 só aumentava a
  redução (~5x) — as barras finas de um Code 128 colapsavam em cinzento e o
  leitor deixou de ler. A captura volta a 1280x720 e a região a 350x150
  (280x280 em QR): uma função calculada a partir do viewfinder podia devolver
  0 px no arranque e deixar o canvas vazio, sem erro visível.
- **ZXing em vez do BarcodeDetector nativo:** `experimentalFeatures` com
  `useBarCodeDetectorIfSupported` não devolvia detecções de códigos 1D nesta
  WebView. `formatsToSupport` continua a ir no construtor do `Html5Qrcode`
  (passado ao `start()` era ignorado), mas sem o detector nativo.
- **Lanterna e zoom não funcionavam:** o código chamava `getRunningTrack()`,
  que não existe na API do html5-qrcode; a excepção era engolida e o track
  nunca era guardado. O track passa a vir do `srcObject` do `<video>`, a
  lanterna reaplica-se após cada reinício/troca de câmara e o zoom usa o
  intervalo real do sensor (min/max/step), mostrando o factor relativo.
- **Zoom morto no telemóvel:** a WebView do Android (Capacitor) não expõe
  `zoom` no `MediaStreamTrack.getCapabilities()` nem aceita a constraint — o
  botão aparecia desactivado a 40% de opacidade e o toque não fazia nada. Sem
  zoom de hardware, o controlo passa a fazer zoom digital de 1x a 3x: o vídeo
  é ampliado e centrado e a região de leitura acompanha o mesmo factor, de modo
  que a caixa azul mostra o que é descodificado e as barras deixam de chegar ao
  leitor reduzidas à largura do ecrã. O recorte interno (`qrRegion`) é validado
  antes de se mexer em qualquer coisa: se uma subida do html5-qrcode o renomear
  ou mudar a forma, o controlo fica desactivado em vez de ampliar só a imagem e
  deixar a descodificação numa zona diferente da que o utilizador vê.
- **Foco contínuo:** aplicado quando a câmara o suporta — a imagem desfocada
  era a causa mais comum de um código visível não ser lido.
- **Botão do zoom cortado:** a barra de controlos era uma fila única de três
  colunas `flex-1` com larguras mínimas fixas; num ecrã de 360 px o grupo do
  zoom saía pela direita. Passa a duas filas (acções da câmara e zoom) abaixo da
  área segura do Android.

### Corrigido — «PENDENTE NUVEM» eterno depois de reiniciar o app

- **A filial de envio vinha só do `sessionStorage`:** o Android esvazia o
  `sessionStorage` quando mata a WebView em segundo plano, e todas as guardas
  de sincronização (`processDataSyncQueue`, fila de fotos, campanhas, contador
  de pendentes e o ciclo de 60 s) liam a filial apenas dali. Depois de um
  reinício o ciclo voltava em silêncio sem enviar nada, e ativos conferidos em
  dias anteriores continuavam com a etiqueta «PENDENTE NUVEM» mesmo com a
  unidade visível no ecrã (a UI já caía para o `localStorage`/sessão). A
  leitura passa a seguir a mesma cascata da UI: sessão → unidade seleccionada →
  `localStorage` persistente.

### Alterado — consumo de bateria e aquecimento durante a leitura

- **A câmara deixa de correr a 30 fps para descodificar 10:** o sensor/ISP
  produzia 30 imagens por segundo e a leitura usava uma em cada três. A captura
  passa a 15 fps (10 fps em economia de bateria), com a mesma resolução e a
  mesma cadência de descodificação — a eficácia não muda e o sensor trabalha
  metade das vezes.
- **Bip, vibração e gravação deixam de se repetir em rajada:** um código parado
  à frente da câmara é descodificado ~10x por segundo e cada leitura gerava
  novo `AudioContext`, bipes, vibrações, flash de ecrã e consulta ao banco.
  Passa a haver uma janela de guarda de 2 s por código e uma trava para leituras
  concorrentes.
- **Um único `AudioContext`, suspenso entre bipes:** antes cada bip criava um
  contexto novo e nunca o fechava, mantendo o áudio acordado e a acumular
  objectos durante toda a sessão.
- **Fim do ciclo de câmara por item:** o cooldown de 500 ms pós-leitura pausava
  o scanner e obrigava a parar/reabrir a câmara a cada código confirmado. Além
  disso, o arranque do leitor dependia de `onScan`, cuja identidade muda a cada
  leitura — qualquer mudança de estado do inventário reiniciava a câmara. O
  callback passa a ser lido de uma ref e a câmara só reinicia quando muda a
  câmara, o modo ou o perfil de consumo.
- **Sem desfoque de fundo sobre o vídeo em direto:** os controlos e o indicador
  de estado usavam `backdrop-blur`, recalculado pelo GPU a cada frame. O fundo
  passou a ser opaco e a animação da linha de leitura corre em `transform`
  (composição) em vez de `top` (layout + pintura a cada frame).

### Corrigido — «Nenhum Endereço Cadastrado» com os ativos na tabela de trabalho

- **O ecrã lia as tabelas erradas:** `getLocationsWithStats` consultava
  `addresses`, `assets` e `local_assets`, mas no modo INTERNAL os ativos vivem
  em **`ativos`** — é a tabela que o Dashboard, a Consulta e o Mapa leem. Num
  aparelho com a base carregada só em `ativos` o ENDEREÇO FÍSICO anunciava
  «Nenhum Endereço Cadastrado» (e não havia caminho para o cadastro de ativos).
  Passa a **unir** as três tabelas (canónica `assets`, trabalho `ativos`,
  baseline `local_assets`) — e não a parar na primeira que tem linhas: se
  `assets` tiver a filial só com linhas sem endereço, as localidades de
  `ativos` continuam a aparecer. Cada tabela tenta o índice exacto e, quando
  não o tem, a varredura tolerante do mesmo contrato.
- **Sem contagens duplicadas:** o mesmo ativo espelhado nas três tabelas é
  unido pela chave `tenantid + primarykey` e conta **uma** vez; o endereço vem
  da cópia que o tiver e o estado de conferência é o mais avançado (o trabalho
  de campo grava em `ativos`/`local_assets`, não necessariamente em `assets`).
- **«SEM LOCAL» como localidade de acesso:** ativos **sem** endereço efectivo
  passam a ter a localidade sintética **«SEM LOCAL»**, com as contagens deles.
  O rótulo vive agora numa constante partilhada
  (`constants/addressLabels.ts`), usada também pelo `assetAddressKey` do
  inventário e pelo filtro de localidade — por isso o toque abre exactamente
  esses ativos e o cadastro deixa de ser inalcançável. Aparece **também**
  quando a filial já tem localidades (são os ativos que estavam invisíveis),
  respeita o termo de busca e nunca duplica uma localidade real com o mesmo
  nome.
- **Uma única porta para os ativos sem endereço:** uma linha do índice
  `addresses` com `codigo_endereco` vazio era listada como «GERAL - NÃO
  ESPECIFICADO» — a chave interna de contagem — ao lado da entrada sintética
  «SEM LOCAL», as duas a apontar para os mesmos ativos. Linhas sem endereço
  deixam de ser listadas: esses ativos aparecem só em «SEM LOCAL», com as
  contagens certas.
- **Busca ativa alinhada com o inventário:** o agrupamento/filtro por
  localidade usava só `endereco` e o rótulo «SEM LOCALIZAÇÃO», pelo que não
  encontrava os ativos que o ENDEREÇO FÍSICO lista como «SEM LOCAL». Passa a
  usar o endereço efectivo partilhado (`utils/assetAddress`, mesma regra do
  `assetAddressKey`), com a chave normalizada — e mostra a localidade no cartão
  do item.
- **`_is_deleted` com precedência definida:** quem decide é a cópia de maior
  precedência — **`ativos` (viva)** → `assets` (canónica) → `local_assets`
  (baseline). Uma baixa feita no aparelho esconde o ativo mesmo que a canónica
  ainda esteja viva; uma reposição feita em `ativos` volta a mostrá-lo; e só
  quando a cópia viva não declara o campo se desce para a seguinte.
- **Endereço efetivo, igual ao do inventário:** a extração e as estatísticas
  usavam só `endereco`. Passam a usar a mesma regra de `assetAddressKey`
  (`Inventory.tsx`): `_localMaster` (local auditado) vence, e as colunas legadas
  `LOCALIZACAO`/`CENTRO_CUSTO` também identificam a localidade.
- *Testes:* `activeSearch` (novo) — busca ativa agrupa e filtra pelo endereço
  efetivo: `_localMaster` vence, sem-endereço vira «SEM LOCAL» (e filtra só
  esses ativos), «SEM LOCALIZAÇÃO» já não existe.
- *Testes:* `addressSearch` (+3) — cenário misto com as localidades no índice
  `addresses` e os ativos sem endereço em `assets` (contagens e `locKey`), o
  mesmo entre tabelas (`ativos`) e a linha de índice com endereço vazio sem
  virar «GERAL - NÃO ESPECIFICADO» nem duplicar «SEM LOCAL».
- *Testes:* `addressSearch` (+16) — «SEM LOCAL» sem coluna de endereço (com
  `total`/`checked`), cenário misto (filial com localidades **e** ativos sem
  endereço), sem duplicar uma localidade real com o mesmo nome, «SEM LOCAL» a
  respeitar a busca, precedência do `_is_deleted` nos três
  casos (vivo na viva vence baixado na canónica; baixa na viva esconde;
  fallback para a canónica quando a viva não declara o campo), localidades só
  em `ativos`, união de
  `assets`+`ativos`, **cenário misto** (`assets` com linhas sem endereço e as
  localidades em `ativos`), ativo espelhado nas três tabelas a contar uma vez,
  conferência feita numa só cópia a valer, filial com `_` a partir do cartão
  com espaços, `_localMaster`/`LOCALIZACAO` como endereço e isolamento por
  contrato. A coluna de endereço da base é `endereco` (confirmado pelo
  utilizador), e é a primeira da regra de endereço efectivo.

### Corrigido — campanha ativa aparecia como «falta campanha»

- **O filtro de unidade ia literal para o PostgREST:** `fetchCampaigns` pedia à
  nuvem `.or('filial.eq.010101 CICOPAL GO,filial.is.null')`. A coluna grava
  `010101_CICOPAL_GO` e um valor com espaços nem é sintaxe válida no PostgREST —
  o erro devolvia **zero campanhas**. O contrato CICOPAL listava as filiais com
  âncora verde e, ao mesmo tempo, «AGUARDANDO LIBERAÇÃO · FALTA CAMPANHA» com o
  botão da campanha vermelho, e o ACESSAR ficava travado. A unidade passa a ser
  filtrada **depois do merge**, com a mesma chave tolerante do caminho local
  (`matchUnitKeys`), que aceita `_`/espaços/caixa.
- **O mapa de liberação passou a incluir a campanha da nuvem:**
  `loadActiveCampaignUnits` lia apenas o `campaigns` local e a campanha que
  existe só na nuvem nunca libertava o cartão. Agora lê o local **sem filtro**
  (registros antigos sem contrato continuam a valer) e acrescenta
  `fetchCampaigns(contrato)` — local do contrato + nuvem, sem filtro de unidade.
- **`mergeCampaignRows` deduplica pelo `id`:** a chave era prefixada pela
  fonte (`local-<id>` / `scoped-<id>`), portanto a MESMA campanha vinda do
  banco local e da nuvem entrava duas vezes — o comentário prometia dedupe por
  `id` e não havia nenhum. Agora é uma linha por campanha e, no mesmo `id`,
  vale a versão da nuvem; linhas sem `id` continuam a entrar todas.
- *Testes:* `campaignRelease` (novo, 10) — dedupe por `id` (incluindo `42` vs
  `'42'`), ids distintos preservados, linhas sem `id` sem colisão, campanha só
  da nuvem a libertar, contrato ausente sem chamada remota e falha de cada
  fonte sem perder a outra.
- **A reunião das fontes saiu do App para `utils/campaignRelease`:**
  `loadCampaignUnitsForRelease` lê o local sem filtro e acrescenta o contrato
  (local + nuvem); devolve as unidades `ACTIVE`/gravadas. É a peça que o App
  usa e que os testes exercitam — o caso real deixa de ser simulado à parte.
- **Modo INTERNAL continua sem nuvem:** por soberania, `fetchCampaigns` devolve
  só o local quando o modo é INTERNAL. Uma campanha que exista **apenas** na
  nuvem NÃO liberta a unidade nesse aparelho — tem de ser criada/ativada
  localmente. Este limite está fixado em teste, não é suposição.
- *Testes:* `campaignUnitFilter` (novo, 5) — campanha da nuvem gravada com
  `_` encontrada para o cartão com espaços, filial alheia não vaza, contrato
  inteiro sem unidade pedida, campanhas `GLOBAL` mantidas e falha de nuvem sem
  exceção; e a consulta deixa de usar `.or` com o rótulo literal.
- *Testes:* `cloudCampaignRelease` (novo, 4) — caso real ponta a ponta com
  campanha **só na nuvem** (`010101_CICOPAL_GO`): a cadeia
  `fetchCampaigns → loadCampaignUnitsForRelease → buildUnitReleaseMap`
  devolve `released: true`, o cartão `010101 CICOPAL GO` mostra **LIBERADA PARA
  INVENTÁRIO** e o ACESSAR liberta; campanha de outra filial não liberta; e, em
  modo INTERNAL, o cartão continua em «FALTA CAMPANHA» (limite do produto).

### Corrigido — «Nenhuma filial na base» com a filial configurada

- **A lista de filiais e o estado de liberação vinham de fontes diferentes:** o
  cartão do contrato (`WorkContextSelector`) montava as filiais a partir de uma
  varredura do catálogo local (`listContracts`, feita uma única vez no mount),
  enquanto o aviso de liberação usava o catálogo vivo do App
  (`fullCompaniesWithStatus`). Num aparelho cuja configuração operacional foi
  gravada **sem contrato** (`unit_configs` sem `tenantid`, que o catálogo
  descarta) o ecrã dizia «Nenhuma filial na base deste contrato» e, ao mesmo
  tempo, avisava «Unidade aguardando liberação (falta campanha)» — um aviso a
  apontar uma filial que não existia na lista, com o acesso travado e sem
  saída.
- **O catálogo vivo passou a alimentar o seletor:** o App entrega
  `availableFiliais` (`tenantid` → filiais) ao `WorkContextSelector`, a MESMA
  lista que gera o mapa de liberação (ativos, base interna, âncoras, campanhas,
  lista da nuvem). A filial que o aviso menciona passa a ter cartão para tocar.
- **Pré-seleção validada:** a última escolha só é pré-selecionada quando é uma
  unidade real deste contrato (opção da lista ou configuração gravada com a
  chave exata `TENANTID::FILIAL`); uma escolha antiga de outra base deixa de
  produzir o aviso órfão.
- *Testes:* `workContextUnitReleaseAction` — catálogo local vazio + catálogo
  vivo com a filial (cartão listado), pré-seleção de unidade configurada sem
  campanha (cartão + aviso) e pré-seleção inexistente (sem aviso órfão).

### Corrigido — «Nenhum Endereço Cadastrado» com a base cheia

- **O ecrã de endereços lia a base com o contrato do PERFIL:** `getCurrentTenantid`
  (`src/services/localDbService.ts`) devolvia `user.tenantid` e mais nada. O dono
  global não declara contrato no perfil, então as consultas `[tenantid+filial]`
  rodavam com contrato vazio e todo o inventário interno aparecia vazio — com a
  base carregada e a filial liberada. Passa a usar a cadeia do resto do app:
  **perfil → sessão (`tenantid`) → armazenamento local**, ignorando sentinelas
  (`NULL`, `UNDEFINED`, `N/A`).
- **A filial era comparada LITERALMENTE no índice:** o cartão mostra
  `010101 CICOPAL GO` e a base gravava `010101_CICOPAL_GO`; `getLocationsWithStats`
  fazia `equals([tenant, '010101 CICOPAL GO'])` e devolvia lista vazia, mesmo com
  os ativos e endereços presentes. Agora há um caminho tolerante — mesma chave
  canónica da lista do inventário (caixa, acentos, espaços, `_`/`-`) — restrito ao
  MESMO contrato: rápido pelo índice exato; se ele vier vazio, varre o contrato e
  compara por `normalizeUnitMatchKey`.
- *Testes:* `addressSearch` — `normalizeUnitMatchKey` (espaço/`_`/`-`/caixa/acentos)
  e `getCurrentTenantid` (perfil vence; sem perfil cai na sessão; sentinelas não
  são contrato).
- *Verificado no preview:* filial `010101_CICOPAL_GO` na base, cartão
  `010101 CICOPAL GO` → `ENDEREÇO FÍSICO` lista as localidades com contagem
  (antes: «Nenhum Endereço Cadastrado»).

### Corrigido — biometria deixa de ser exigida no web/desktop

- **O cadastro biométrico obrigatório abria no navegador:** `resolveBiometricStep`
  tratava «autenticador de plataforma disponível» (`Touch ID`, `Windows Hello`)
  como aparelho de campo e exigia o cadastro a quem entrava pelo desktop/web —
  sem credencial, a tela «SEGURANÇA BIOMÉTRICA · CADASTRO OBRIGATÓRIO» travava o
  acesso. A biometria passa a ser **etapa exclusiva do aplicativo móvel** (casco
  nativo): no navegador/desktop o passo não existe — nem cadastro, nem tela de
  dispensa — e o motivo fica registado como `web-session`.
- **O botão «Entrar com Biometria» também é do app:** `Login` só consulta suporte
  e credencial no casco nativo, então no web o formulário fica exatamente
  utilizador + senha.
- **O app não muda:** no casco nativo continua obrigatório onde há biometria e
  com dispensa explícita onde o hardware não verifica (Fase 2/2b).
- *Testes:* `biometricPolicy` — web com e sem autenticador segue direto
  (`web-session`), cadastro obrigatório só com `isNativeApp + nativeBiometry:
  'available'`.

### Corrigido — contrato sem filiais no seletor

- **O seletor mostrava o contrato sem nenhuma filial:** o catálogo de contratos
  (`listContracts`, `src/utils/tenantCatalog.ts`) montava as filiais apenas a
  partir das tabelas de **ativos**, dos perfis e das licenças. Num aparelho onde
  a base de ativos daquele contrato ainda não tinha sido baixada — mas com
  **âncora GPS e campanha gravadas** nas filiais — o contrato aparecia como
  «SEM FILIAL NA BASE» (ou «Nenhuma filial na base deste contrato») e não havia
  como escolher a unidade nem conferir a liberação.
- **A configuração operacional passou a ser fonte do catálogo:** `unit_configs`
  (âncora GPS) e `campaigns` (campanha) entram na lista, por contrato, com
  dedupe tolerante entre as grafias da unidade (`010101_CICOPAL_GO` e
  `010101 CICOPAL GO` são a mesma filial).
- **A lista de unidades do contrato também as inclui:** `fullCompaniesWithStatus`
  passa a somar as filiais da configuração operacional e as âncoras persistidas
  no aparelho à lista base (o escopo do auditor continua a filtrar), e o
  contrato resolvido (`currentTenantid`) é usado na chave da unidade.
- **Verificado no preview:** depois do login do admin global, o contrato CICOPAL
  passou a listar as filiais — `010101 CICOPAL GO` como **LIBERADA PARA
  INVENTÁRIO** (âncora + campanha ativa) e `010201 SNACKS PA` como «aguardando
  liberação · falta campanha» (só âncora).
- *Testes:* `tenantCatalog` (filiais de âncoras/campanhas sem ativos, fontes
  antigas e sentinelas) e `unitRelease`/`collectConfiguredUnitNames` (três
  grafias, dedupe, contrato alheio não vaza, sentinelas).

### Corrigido — «SESSÃO EXPIRADA» em autosave sem contrato

- **Um save em segundo plano deixava de encerrar a sessão:** `syncConfigToCloud`
  desistia da gravação quando não tinha `tenantid` e disparava
  `gbr_session_expired` — o App respondia com o modal «SESSÃO EXPIRADA · o envio
  das configurações foi bloqueado», derrubava a sessão e voltava ao login. Isso
  acontecia em navegação normal: logout, dono global antes de escolher o
  contrato, base ainda sem unidades. Agora o envio é ignorado com aviso no log e
  a sessão fica intacta; a expiração real continua a ser tratada pelo listener
  de auth do Supabase.
- **O autosave passa a levar o contrato da sessão:**
  `persistenceService.saveInventory` resolve `readSessionTenantId()` /
  `readLocalTenantId()` e envia a configuração para `config_<TENANT>` em vez de
  depender de um `tenantid` que o chamador não passava.

### Adicionado — desbloqueio biométrico como primeira etapa no mobile

- **A biometria passou a ser o primeiro passo, não o segundo:** no casco nativo
  o acesso abre com o **último utilizador autenticado no aparelho** e dispara o
  prompt do sistema automaticamente — sem teclado, sem senha. A senha continua
  sempre disponível em **«Usar senha»** (e «Tentar novamente» quando o prompt é
  recusado ou falha); o prompt é automático uma única vez, nunca em loop.
- **O que decide a tela:** `canOfferBiometricUnlock` (`src/utils/biometricUnlock.ts`)
  exige casco nativo + plugin `available` + credencial **nativa** registada para
  esse último utilizador. O identificador é memorizado em
  `gbr_last_login_user` no login por senha e na entrada biométrica (o perfil
  `DEMO` nunca o substitui).
- **Web sem autenticador continua só utilizador e senha:** a tela de
  desbloqueio só é montada no casco nativo; no navegador o caminho actual não
  muda (o botão de biometria do formulário continua a aparecer apenas com
  plataforma disponível e credencial registada).
- **Primeiro acesso intacto:** aparelho capaz sem credencial → senha e depois o
  **cadastro obrigatório** (`BiometricRegistration`), como na Fase 2; só depois
  é que o desbloqueio biométrico passa a ser a primeira etapa.
- **Segundo utilizador no mesmo aparelho:** a tela passa a oferecer **«Entrar
  com outra conta»**, que esquece o último utilizador (`gbr_last_login_user`) e
  abre o formulário **vazio** — ninguém herda o desbloqueio biométrico de quem
  entrou antes. A credencial registada do anterior continua no aparelho (não se
  apaga registo nenhum); só o «último utilizador» é esquecido.
- **Sessão igual à do login por senha:** a entrada biométrica marca a sessão
  como gerida pelo app, grava `LOGIN` com origem «Desbloqueio do aparelho» no
  `audit_logs` e segue para contrato → módulo.

### Corrigido — campanha criada deixa de ser marcada como inexistente

- **Campanha `CREATED` já conta como campanha da filial:** criar uma campanha
  nasce no status `CREATED` e só depois é ativada. O cartão da unidade só
  olhava `ACTIVE`, então uma campanha recém-criada aparecia como "pendente" e o
  botão 📣 abria o cadastro em branco — caminho para duplicar a campanha. O
  estado de liberação passa a distinguir **campanha gravada** (`CREATED` ou
  `ACTIVE`), que deixa o botão verde e abre a ficha, de **campanha ativa**, que
  continua sendo a única que libera o inventário de campo.
- **Aviso da filial alinhado ao botão:** com campanha criada e ainda não ativa,
  o cartão fica com o botão verde, mas a linha continuava a dizer "falta
  campanha". O rótulo passa a apontar **ativar a campanha** (`describeUnitReleaseMissing`),
  e as mensagens de bloqueio deixam de mandar "configurar" o que já existe.
- **Comparação de filial tolerante na campanha:** a gestão de campanhas e a
  leitura local comparavam a filial por igualdade exata; `010101_CICOPAL_GO` e
  `010101 CICOPAL GO` não se encontravam e a tela abria o cadastro por cima de
  uma campanha existente. Agora a comparação usa a mesma chave normalizada da
  liberação da unidade (caixa, `_`, hífen e acento não separam) e considera os
  três campos da unidade (`filial`, `unit_id`, `_unitid`).

### Corrigido — o mapa GPS abre na âncora da filial

- **A unidade era selecionada antes de as âncoras carregarem:** o efeito de
  `initialUnit` corria no mount, com a lista de configs ainda vazia — a âncora
  gravada não era encontrada, o formulário abria em branco e o mapa ficava no
  centro do país. A seleção agora espera o carregamento e acontece uma única vez.
- **Foco aplicado quando o mapa fica pronto:** se o `flyTo` chegasse antes do
  evento `load` do MapLibre (mapa sem instância), o destino era perdido e o mapa
  abria no Brasil. O destino fica guardado e é aplicado assim que o mapa carrega.
- **Âncora gravada só com `filial` deixou de ser ignorada:** a procura no
  `UnitConfigurator` só olhava `unit_id`; registros antigos/vindos da nuvem só
  com `filial` não eram encontrados. `findUnitConfigForUnit` compara os três
  campos com chave normalizada (caixa, `_`, hífen e acento não separam).

### Alterado — botão CAMPANHA abre a campanha ativa ou o cadastro

- **Botão 📣 verde abre a campanha da filial:** com campanha criada e ativa, o
  toque no botão `Campanha` do cartão leva direto à ficha dessa campanha
  (`initialAction: 'OPEN'`), sem passar pela lista.
- **Botão 📣 vermelho abre o cadastro:** sem campanha ativa na filial, a gestão
  de campanhas já nasce no formulário de cadastro daquela unidade
  (`initialAction: 'CREATE'`); se a leitura não trouxer nenhuma campanha, o
  cadastro abre na mesma, em vez de uma lista vazia.

### Alterado — liberação da filial direto no cartão (sem a UNIDADE OPERACIONAL)

- **Dois botões de estado no próprio cartão da filial:** no CONTRATO DE
  TRABALHO, cada unidade passa a trazer os botões **Âncora GPS** e **Campanha**,
  com o estado real da unidade — **vermelho = pendente**, **verde = OK**. Cada
  botão abre a configuração daquela filial diretamente (`UNIT_CONFIGURATOR` e
  `CAMPAIGN_MANAGEMENT`, com `unitName` em parâmetro).
- **O toque do ADMIN/MASTER resolve a pendência:** numa unidade "AGUARDANDO
  LIBERAÇÃO", tocar no cartão abre direto o que falta — a âncora quando ela
  ainda não existe e a campanha quando a âncora já está fixada (e vice-versa).
  O formulário intermediário da UNIDADE OPERACIONAL deixa de ser etapa.
- **Unidade liberada continua sendo escolha, não navegação:** com âncora e
  campanha OK, o toque no cartão — de qualquer perfil — só marca a filial,
  preservando a trilha filial → módulo → "Acessar o Módulo".

### Acesso padronizado — biometria obrigatória com fallback declarado (Fase 2)

- **A etapa deixou de desaparecer em silêncio:** o passo biométrico só abria
  quando o aparelho anunciava autenticador de plataforma; no WebView do app
  nativo ele era simplesmente saltado. Agora a política
  (`resolveBiometricStep`, em `src/utils/biometricPolicy.ts`) decide entre
  `register`, `fallback` e `proceed`, e o pós-login abre a tela em todos os
  casos não resolvidos.
- **Obrigatória onde é verificável:** aparelho com WebAuthn de plataforma e sem
  credencial deste utilizador → cadastro obrigatório, **sem "Pular por
  enquanto"** (`BiometricRegistration` no modo `required`). Só o perfil `DEMO`
  está isento.
- **Fallback explícito e auditado:** WebView/Capacitor e hardware sem
  autenticador → tela de dispensa com o motivo escrito e confirmação em
  "Continuar sem biometria neste aparelho"; a dispensa é registada em
  `audit_logs` como `BIOMETRIC_FALLBACK` (o cadastro concluído regista
  `BIOMETRIC_REGISTER`). Nenhum avanço silencioso e nenhum beco sem saída: se o
  suporte cair depois da decisão, a tela degrada para o fallback.
- **Dispensa por sessão:** vale para o login atual (reabrir o login não repete a
  pergunta), volta a ser exigida na sessão seguinte e é reposta ao trocar de
  utilizador no mesmo aparelho.
- **Falha do cadastro não prende:** no modo obrigatório, quando o registo falha
  (recusa do sensor, tempo esgotado), a tela oferece **"Tentar novamente"** e uma
  saída explícita — "Continuar sem biometria neste aparelho" — que grava
  `BIOMETRIC_FALLBACK` com o motivo `registration-failed`. Antes deste ajuste o
  utilizador ficava sem qualquer botão depois do erro.
- **Testes:** `biometricPolicy` (matriz de decisão) e
  `biometricRegistrationFallback` (tela sem "Pular", fallback explícito e
  conclusão do cadastro).

### Acesso padronizado — biometria nativa no APK (Fase 2b)

- **O WebView deixou de ser um beco:** o cadastro e o login biométrico no app
  nativo passam pelo plugin `@aparajita/capacitor-biometric-auth@8.0.2` (linha
  do Capacitor 6), em vez de depender do WebAuthn — que o WebView do Android não
  expõe ao autenticador.
- **A política pergunta antes de decidir:** `resolveBiometricStep` recebe
  `nativeBiometry` (`available` / `unavailable` / `unknown`). Disponível →
  cadastro nativo obrigatório; indisponível → fallback com motivo de hardware;
  sem resposta (plugin ausente ou falhou) → fallback do WebView. Nenhum suporte
  é presumido.
- **A marca pertence ao casco:** a credencial nativa grava `method: 'native'` e
  só autentica no app; no navegador continua a WebAuthn (`method: 'webauthn'`,
  ou credenciais antigas sem `method`). O prompt do sistema confirma o registo
  antes de a marca ser gravada.
- **Login com biometria no APK:** `Login`/`LoginFlow` deixam de esconder o botão
  quando o WebAuthn não existe; a verificação de suporte passa a consultar o
  plugin no casco nativo.
- **Testes:** `biometricNativeService` (plugin disponível, indisponível, falha,
  registo, recusa e autenticação) e a matriz de `biometricPolicy` alargada aos
  três estados nativos.

### Acesso padronizado — biometria → contrato → SaaS (Fase 1)

- **O contrato deixa de ser saltado:** a última escolha (`app_last_work_context`)
  já não navega direto para o hub no pós-login. Passa a abrir o seletor de
  contrato com contrato, filial e módulo pré-selecionados e só avança quando o
  utilizador confirma em "Acessar o Módulo" (`resolveWorkContextPreselection`).
- **INVENTARIADOR exige filial:** o botão de acesso fica bloqueado enquanto não
  houver filial escolhida, com o motivo escrito; CONTROLE DE ATIVO continua a
  entrar sem filial. Evita o vaivém `/unit` ↔ `/contexto` do auditor quando o
  contrato ainda não tem filiais na base (`canConfirmWorkContext`).
- **Hub exige contexto ativo:** `MAIN_MENU` ("Auditoria Inteligente", `#/menu`)
  devolve ao contrato quando não há unidade ativa
  (`shouldReturnHubToWorkContext`), exceto nos painéis de governança abertos a
  partir do contrato com `openPanel`.
- **Testes:** `accessFlowStandardization` cobre a pré-seleção (incluindo escolha
  revogada e módulo proibido ao auditor), a exigência de filial e o gate do hub.

### Cadastro de acessos — filiais do contrato lidas também da nuvem

- **Lista de filiais sem beco sem saída:** o modal de novo/editar acesso só
  lia as filiais da base local em disco e mostrava "nenhuma filial na base"
  mesmo quando o contrato tem filiais publicadas na nuvem (aparelho novo, base
  ainda não baixada). O modal passa a consultar `fetchUnitNamesFromCloud` (só a
  coluna `filial`, sem baixar ativos) e a fundir as filiais da nuvem com a base
  local e as unidades já atribuídas a perfis do contrato.
- **Mensagem honesta:** enquanto a consulta corre a lista indica "A procurar
  filiais na nuvem..." e o vazio passa a dizer "Nenhuma filial encontrada",
  em vez de afirmar que não existe filial na base.

### Poda de papéis RBAC — GESTOR excluído, AUXILIARY_AUDITOR fundido em AUDITOR

- **Papéis vivos:** `ADMIN`, `MASTER`, `AUDITOR` e `USER`, mais os fluxos de
  licença `DEMO`/`MOBILE_SINGLE`. `GESTOR` (nunca atribuível, só tratado por
  comparação de string) e `AUXILIARY_AUDITOR` saem do enum `UserRole` e do
  seletor da tela de Acessos.
- **Sem perda de acesso:** `docs/supabase_migracao_papeis_legados.sql` remapeia
  `GESTOR → ADMIN` e `AUXILIARY_AUDITOR → AUDITOR` em `user_permissions`; o
  cliente lê a grafia legada `AUXILIARY_AUDITOR` como `AUDITOR`
  (`src/utils/roles.ts`) até o dispositivo sincronizar.
- **Gates inline:** GPS/geocerca, filiais e rotas deixam de listar papéis por
  string e passam por `canonicalRole`/`isFieldAuditorRole`.
- **Testes:** matriz RBAC, escopo de unidades e contexto de trabalho atualizados
  — o papel legado continua a ser lido como auditor e `GESTOR` já não concede
  governança.

### Carga sem perda de registos e campanha como chave de controlo da filial

- **Carga literal e reconciliada:** a planilha entra copiada campo a campo
  (`_sourceRow`), com datas/valores também tipados, e a carga termina exigindo
  `planilha N = base N` por filial — se uma chave repetida substituir outra linha,
  a carga bloqueia em vez de reportar sucesso.
- **Identidade interna do ativo (Fase 2):** `primarykey`/`id` passam a ser uma
  chave interna derivada (chave de origem única → chave canónica; chave repetida →
  derivada de chave + conteúdo), com a `primarykey` da planilha preservada em
  `source_primarykey` e a proveniência em `source_row`/`import_batch`. Nenhuma
  linha é descartada e reimportar o mesmo arquivo não duplica nem perde registos.
- **Campanha = controlo do inventário (Fase 1):** campanha exige filial, só uma
  campanha aberta (`CREATED`/`ACTIVE`) por filial e por contrato — campanha sem
  `tenantid` não bloqueia a de outro contrato —, e campanha com ativos lidos não
  pode ser excluída. A guarda corre nos serviços (vale offline) e o SQL ganhou
  `CHECK` de filial e índice único parcial na migração da Fase 1.

### Remoção da integração Gemini (código morto e chave exposta ao cliente)

- Saem o serviço de IA, o assistente, o modal de chat e o cartão de insight (este
  último sem uso), junto com a dependência `@google/genai` e o selo «AI» do cabeçalho
  que lia a chave da IA no cliente.
- A chave sai do `.env.example`, do `metadata.json` (`majorCapabilities`) e da
  documentação (README, ARCHITECTURE, SPEC, GOVERNANCA); o painel de desempenho global
  deixa de pedir insights por IA. Os tokens `ai-start`/`ai-end` e a classe
  `.ai-gradient` saem do `index.css` por ficarem sem consumidores.

### Muro multi-tenant ponta a ponta — isolamento por `tenantid` (usuário × contrato)

Fechamento do muro de isolamento entre contratos no local e na nuvem, com login
estritamente amarrado ao contrato do usuário (sem "GLOBAL").

- **Chave composta local `[tenantid+primarykey]`** — migração Dexie v6→v7 em 2 passos
  (v6: DROP + backup integral; v7: RECREATE + restauração), preservando 100% dos
  registros; `primarykey` vira índice. Dois contratos com a mesma chave de origem
  coexistem sem colidir. Guard `filterCrossTenantWrites` bloqueia sobrescritas legadas.
- **Nuvem:** upsert escopado `onConflict('tenantid, id')` no `syncAssetsToCloud` + índice
  único composto no `docs/supabase_bootstrap.sql`; sanitização das cargas misturadas
  (CICOPAL × CLIENTETESTE) local e nuvem.
- **Login por contrato:** perfil do dono amarrado ao `tenantid` (semorr → CICOPAL) no
  `user_permissions` + metadata do auth; Barreira Local bloqueia admin/master sem
  contrato (resolve na nuvem antes); sync do dono não puxa mais todos os contratos.
- **RBAC:** `services/rbacService.ts` + `PermissionGate` nos submenus administrativos e
  de auditoria; matriz documentada em `docs/RBAC_GOVERNANCA.md`.
- **Provisionamento de licença:** `LicenseProvisioning` + `tenantProvisioningService` +
  `passwordPolicy` (senha forte validada) — criação de MASTER amarrado ao tenant; correção
  do erro 500 do signUp (`docs/supabase_signup_500_correcao.sql`).
- **Histórico de cargas:** `LoadHistoryScreen` (import/sync por contrato a partir do
  `audit_logs`); tool grid (AJUSTES/DADOS/PAINEL/AUDITORIA) movida para a tela de
  Unidade Operacional (`UnitSelector`) com navegação por painel via `NavigationParams.openPanel`.
- **Testes:** 295/295 (30 arquivos) — baseline do schema atualizado para `verno 7`;
  novos: `rbacService`, `tenantProvisioning`, `passwordPolicy`, `workContextUtils`,
  `routingTenantIsolation`, `postSelectionRouting`, `tenantContext`, `loadHistoryUtils`,
  `countAtivosByTenant`. Gate: `tsc -b --noEmit` ✓ · `vitest run` 295/295 ✓.

### Fase C — Padronização canônica de chaves/valores (UPPER → minúsculo)

Higienização completa do ecossistema para o canônico minúsculo (`endereco`, `etiqueta`, …),
eliminando a dupla grafia estrutural (D1) e a normalização assimétrica (D2) — sem DDL no
Supabase `public` (26/26 colunas canônicas) e com risco zero de perda de dados.

- **C1–C3:** helpers de normalização por classe (K/T/N/D/F) + `CANONICAL_KEY_MAP` + loader M1
  (3 caminhos) + coerções N/D/F (`normalizeNumeric`/`normalizeDateISO`/`normalizeFlag`).
- **M2:** varredura de ~700 chaves UPPER → canônico em ~40 arquivos (serviços, componentes, sync).
- **C4:** migração Dexie `version(5)` idempotente (`src/services/migrationV5.ts`) — reescreve
  chaves UPPER e normaliza valores com dry-run, flag `NORMALIZE_ON_UPGRADE` e reconcile
  aditivo de `addresses`; sync Supabase alinhado (`mapColumnName` verificado).
- **C5:** remoção da tolerância híbrida (leituras diretas canônicas), do bloco de fallback
  UPPER de escrita (`utils/schema.ts`) e varredura final (`pickCanonical` restrito a payloads
  não migrados: migração v5 e QR público).
- **Fixes SRE:** `findByEtiquetaInUnit` (ramo composto do `where()` agora filtra em memória)
  e `.eq('TAG_INVENTARIO')` realinhado ao contrato do `public` (`fetchCampaignStats`).
- **Testes:** 185 (novos `migrationV5`, `assetRepository.where`; baseline `schemaBaseline`
  atualizado para verno 5). Gate: `tsc -b --noEmit` ✓ · `vitest run` 185/185 ✓.

## [2.8.0] — 2026-11-17

### Versionador único: a versão do app em todas as telas, lida do `package.json`

- **Fonte única:** `utils/appVersion.ts` expõe `APP_VERSION`,
  `APP_VERSION_LABEL` (`v2.8.0`) e `APP_VERSION_STAMP` (`GBR v2.8.0`) a partir do
  `package.json` — o mesmo número que o APK (`android-build.yml`) e o protocolo
  do SRE usam. `sreProtocol` passa a importar daqui; um bump de versão atualiza
  todas as telas de uma vez, sem cópia paralela.
- **Selo global automático:** `AppVersionStamp` é montado no router e aparece em
  todas as telas, no mesmo formato e na mesma posição, sem interceptar toques e
  sem ficar por cima dos modais (z-index abaixo de `z-[20000]`). Quando a tela
  tem barra de ação fixa no rodapé (configuradores, seletores, detalhe do ativo),
  o selo sobe acima dela — deixa de cobrir o botão `Aplicar`.
- **Telas ligadas ao versionador:** `App`, `Login`, `Consultation` e o Gestor de
  Base deixam de importar o `package.json` directamente e passam a ler a versão
  (e a etiqueta) de `utils/appVersion`, incluindo o cabeçalho do pacote de
  diagnóstico.
- **Versões chumbadas removidas:** `Protocolo v24.40`, `Field Guard v24.40`,
  `Aplicar v24.40`, `QR Guard v24.40`, `v24.50.2`, `KARDEX DIGITAL v24.50.3`,
  `GBR Auditoria Patrimonial v24.50 Expert`, `Protocolo de Inventário GBR v24`
  (PDF de assinatura), o Manual do Sistema (`v2.6` e `24.50.03`) e as legendas do
  centro de privacidade e da paleta passam a mostrar a versão do build.

## [2.7.9] — 2026-11-17

### Exportações do Gestor de Base deixam de mostrar o tenantid cru

- **Relatório de recno (CSV):** a coluna `tenantid` sai mascarada (`CICOPAL` →
  `CI***`), como já acontecia no pacote de diagnóstico; filial, recno, etiqueta e
  valor continuam legíveis para a conferência no Protheus.
- **Relatório de cópias (`[DEDUP]`):** a identidade do exemplo
  (`tenantid|filial|etiqueta`) leva o mesmo tratamento — o contrato sai mascarado
  e filial/etiqueta ficam legíveis para dizer qual caminho gravou a cópia.
- **`redactTenantId` em `utils/diagnosticRedaction`:** a máscara de um
  identificador isolado (coluna de CSV, chave de relatório) passa a ter função
  própria, com a normalização da base (trim + maiúsculas).
- **Prova disto mesmo:** a linha de base F0 continua a ser JSON válido depois de
  redigida (`tenantid` → `CI***`, restantes campos intactos) e o CSV de recno tem
  teste a exigir `CI***` na coluna do contrato.

## [2.7.8] — 2026-11-17

### Relatório de cópias deixa de contar linhas sem etiqueta como identidades

- **Duas contas no `[DEDUP]`:** o diagnóstico do Gestor de Base passa a mostrar
  `identidades distintas` (`tenantid + filial + etiqueta`) numa linha e, noutra,
  as `linhas sem etiqueta`, que ficam fora do agrupamento e entram uma a uma na
  projeção de linhas. Antes o total de linhas (11 832) era apresentado como se
  todas fossem identidades — são 11 437 identidades + 395 sem etiqueta.
- **Sem alteração de dados:** continua a ser leitura pura; nenhum registo é
  apagado e a contagem de cópias não muda.

## [2.7.7] — 2026-11-17

### Protocolo SRE com versão fixa e placar das duas bases

- **Versão na primeira linha:** o Gestor de Base de Dados abre com
  `INVENTARIADOR v2.7.7 · SRE · GESTOR DE BASE DE DADOS` na tela e no terminal
  SRE; a mesma linha vai à frente do log copiado e do pacote de diagnóstico
  exportado, para que chat e ticket identifiquem sempre o build.
- **Placar LOCAL × SUPABASE (online):** um cartão mostra o total de registos do
  contrato no aparelho e o total lido agora na tabela `assets` da Nuvem
  (`count: exact`, só leitura), com estado `ONLINE`/`OFFLINE`/`NÃO CONFIGURADO`.
  O botão `ATUALIZAR` repete a consulta; nada é enviado, alterado ou apagado, e
  os dois totais seguem também no log copiado e no pacote `.md`.

## [2.7.6] — 2026-11-17

### Envio à nuvem deixa de recusar etiquetas repetidas da planilha

- **Guarda por registo, não por identidade:** a tabela `assets` guarda uma linha
  por `(tenantid, primarykey)`. Duas linhas da planilha com a mesma etiqueta
  (`tenantid + filial + etiqueta`) são registos distintos e passam a subir as
  duas; o bloqueio fica reservado ao MESMO registo repetido no payload, que o
  upsert por `(tenantid, id)` não consegue gravar (ON CONFLICT ... cannot affect
  row a second time).
- **Identidade repetida vira diagnóstico:** o Gestor de Base continua a mostrar
  quantas linhas partilham a etiqueta e o terminal avisa uma vez, mas o envio
  segue — exigir "limpar cópias" era pedir para apagar registos.
- **Identidade já presente na nuvem com outro `primarykey`** deixa de recusar o
  lote (passa a aviso): a segunda linha legítima da planilha chegava depois da
  primeira e ficava bloqueada.

## [2.7.5] — 2026-11-16

### Summary

Correção da âncora da unidade operacional e da posição dos ativos. APK de campo
`gbr-kardek-v2.7.5-20261116.apk` (release `v2.7.5`, commit `8c09673`), assinado com a
chave fixa de `keystore/debug.keystore` — instala por cima do 2.7.4 sem desinstalar.

### GPS: a posição do ativo deixou de ser inventada

- `FIXAR ÂNCORA GPS` configura a **unidade**; a âncora não é copiada para os ativos.
- Bypass administrativo/offline deixou de gravar a âncora da unidade no ativo e de
  anunciar "POSIÇÃO FIXADA!" sem leitura real.
- `UnitConfigurator` abre sem coordenada (Brasília fica como centro visual do mapa).
- Portão único `persistableAssetGps` recusa bypass/âncora/zero/NaN antes de gravar GPS;
  o administrador lê o sensor como qualquer operador.
- A linha global do `inventory_config` já não zera a âncora da filial.

### Âncoras apagadas na nuvem não voltam pelo cache do aparelho

- `src/utils/revokedAnchors.ts` revoga **MATRIZ** e **010101 CICOPAL GO** pela chave
  *unidade + coordenada exacta* (tolerância 1e-6).
- `fetchUnitConfigs` filtra as revogadas e limpa o `local_unit_configs`;
  `collectGpsAnchorsFromStorage` ignora-as; `saveUnitConfig` recusa a coordenada revogada.
- Reposicionar a filial noutro ponto grava normalmente.

### `unit_configs` é a fonte canônica da âncora

- A linha de `unit_configs` vence o `inventory_config` quando tem coordenada real; o
  `inventory_config` fica como compatibilidade de leitura para APKs antigos.
- `saveUnitConfigFlags` deixou de escrever `lat: 0` numa gravação só de flags.

### Infra

- `versionCode` 20705.
- Removido o `android-build.yml` duplicado dentro do app (ignorado pelo GitHub, disparava
  APK em cada push); o workflow real continua sob demanda (Run workflow, tag `v*`, `/apk`).

### Gates

- `lint` · `tsc --noEmit` · `npm test` (88 ficheiros, 840 testes) · `npm run build` ·
  `check-docs` · `verify:governanca` — todos verdes.

## [2.7.4] — 2026-11-12

> Entrada reconstruída a partir dos squashes em `main`; a versão não teve tag nem release.

### Summary

Fecha a contagem lenta das unidades, devolve a conferência à fila da nuvem, permite escolher
a âncora no mapa por clique/arrasto e sanea o espelho local de ativos.

### Unidades e conferência

- #50–#52 — contagem de ativos por unidade numa só passagem; lista de filiais presa ao
  utilizador e ao contrato; carga inicial exige a filial e nunca baixa o contrato inteiro.
- `_is_synced` zerado no ponto único de gravação; delta aceita o checkpoint do contrato como piso da filial; o selo
  "Sincronizado" só aparece em ativo conferido.
- Envio da conferência do aparelho religado ao Supabase; variações do rótulo da unidade
  aceitas e descarte de pendentes auditado.

### Inventário

- Rótulo `RAD` único por unidade e aparelho, com contador; registro adotado ganha identidade
  `rad_NNNNNN` e `subreg`.
- Cópia para item novo usa lista branca e `rad_recno`; "não localizado" copia os dados em vez
  de adotar outra unidade.
- Lote por plaqueta ou registro num só modal; lote manual renomeado para seleção manual e
  passa a exigir endereço.
- Módulo INVENTARIADOR travado em unidade não liberada.

### Base e ativos

- Chave canônica única em todos os caminhos de escrita, com guardião suave de duplicidade por
  `sn1_recno` do Protheus.
- Limpeza de cópias repetidas por contrato, filial e etiqueta, com registro em auditoria e
  recálculo da unidade.
- Gestor de Base: relatório de recno separado e exportação em CSV.

### Mapa e GPS

- #58 e #59 — âncora escolhida por clique e arrasto no mapa.

### Modo de base e campanhas

- Um único `getDatabaseMode` como resolver do modo, usado por campanhas, snapshots, fila de
  fotos e `updateCampaignStatus`.
- Exclusão de campanha deixa de "não fazer nada" e a permissão fica unificada no cartão e na
  ficha; laudo sempre gravado no aparelho, com leitura de fallback local.

## [2.7.3] — 2026-11-09

> Entrada reconstruída a partir dos squashes em `main`; a versão não teve tag nem release.

### Summary

Ficha do ativo, etiquetagem e tags de auditoria; cabeçalho do inventário com telemetria;
sincronização em lotes paralelos.

- `#32` — liberação da unidade lê a campanha do banco persistido.
- `#33`/`#34` — documentação: migração das colunas de `tenant` para `tenantid` e fluxograma do
  login na nuvem e download da base.
- `#35`/`#36` — tags de auditoria, lista dos ativos do endereço, ficha do ativo consolidada e
  etiquetagem.
- `#37` — ativo localizado pela busca de patrimônio.
- `#38` — painel único de preferências do inventário.
- `#39` — busca por foto removida (sem assets de OCR).
- `#40`–`#43` — telemetria no cabeçalho em marquee, endereço numa linha, confirmação em barra
  na base do card e endereço/progresso acima da barra de busca.
- `#44` — sincronização em lotes paralelos, com a fila de nuvem fora do caminho visual.
- `#45`/`#46` — espelhamento adaptado ao `id` uuid do schema remoto; Gestor de Base conta os
  três espelhos locais e limpa o espelho virtual.
- `#47` — correções da unidade operacional, da configuração e do APK.
- `#48` — conferência em lote volta a ficar pendente de nuvem até subir.
- `#49` — testes do `syncConfigToCloud` deixam de depender das credenciais do ambiente.

## [2.7.2] — 2026-11-08

> Entrada reconstruída a partir dos squashes em `main`; a versão não teve tag nem release.

### Summary

O build do APK passa a falhar em vez de publicar um APK inútil.

- `#29` — o build falha quando a URL do Supabase é inutilizável.
- `#30` — o build falha quando a credencial não fica embutida no APK.
- `#31` — versão para 2.7.2.

## [2.7.1] — 2026-11-08

> Entrada reconstruída a partir dos squashes em `main`; a versão não teve tag nem release.

### Summary

Contrato de trabalho único (base, filial, auditor) e assinatura estável do APK.

- `#19` — o contrato vem da base e libera o dono global.
- `#20` — carga de planilha passa a operar na base local.
- `#21` — saída para o Gestor de Base quando não há contrato.
- `#22` — coluna `filial` exibida exactamente como veio da planilha.
- `#23` — auditor criado com contrato e filial, mantendo a sessão.
- `#24`/`#26`/`#27` — a mesma chave de assinatura em todos os builds: keystore criado antes do
  build, fixo e verificado (sem ele o Android recusa a instalação por cima).
- `#28` — contrato de trabalho único, liberação por âncora/campanha e admin; sobe a versão
  para 2.7.1.

## [2.7.0] — 2026-11-08

> Entrada reconstruída a partir dos squashes em `main`. Foi a primeira versão 2.7 e a única
> da série com tag e release até à 2.7.5.

### Summary

Primeira versão da série 2.7: CI e APK confiáveis, boot e autenticação estáveis, e a
documentação de arquitetura que os builds seguintes usaram. O período entre a 2.6.0 e esta
versão tem 137 commits, boa parte aplicada directamente em `main` — os PRs abaixo são os que
ficaram registados como squash.

- `#9` — admin email e URL do Supabase no workflow.
- `#11` — `AGENTS.md` com a regra de entrega no GitHub.
- `#12`/`#15` — correcção dos nomes e da sintaxe de secrets nos workflows.
- `#13` — o APK deixa de crashar quando a URL do Supabase está malformada.
- `#14` — chip CAMPANHA ao activar em modo offline.
- `#16` — documentação do fluxo build-time até `isInternalMode`.
- `#17` — o build falha quando faltam as credenciais do Supabase.
- `#18` — versão para 2.7.0.
- Trabalho directo em `main` no mesmo período: hardening do workflow Android (Java 21 e
  Gradle 8.11), remoção do `android-build.yml` duplicado dentro do app (`c6e0198`), auto-flush
  no `useBufferController` e correcções de boot/login/imports.

## [2.6.0] — 2026-07-24

### Summary

Major stability release focusing on mobile boot reliability, authentication overhaul with MASTER DRIVE bypass, CI/CD pipeline with automated APK builds, and Dexie.js offline-first persistence.

### Highlights

#### 🚀 MASTER DRIVE — Super Admin Bypass

Users can now authenticate offline with the sovereign credential `Glaucio@1970` / `admin`, bypassing all local validation, SQLite, and Supabase checks. The bypass injects `gbr_admin_scope: GLOBAL_SUPER_ADMIN` and routes directly to the database manager screen.

- Fast credential check at the top of `handleSubmit` — early return guaranteed
- Session cleanup via `sessionStorage.clear()` before injecting admin scope
- `tenantId` set to `GBR_SUPER_ADMIN_CORINGA` for ecosystem-wide access
- Email `semorr@gmail.com` included in the master user profile for post-login routing

#### 🛡️ Boot Stability — No More Black Screen

Three-layer defense against black screen on mobile:

1. **Module-level `InitializeBootPipeline` removed** — previously removed the loader before React mounted. Now runs inside `useEffect` after React is safely mounted
2. **Global try/catch in `index.tsx`** — wraps `createRoot().render()` with a DOM fallback that shows the error and a "REINICIAR APP" button
3. **Init timeout reduced from 35s to 6s** — forces `setIsInitializing(false)` after 6 seconds, guaranteeing the login screen appears even if SQLite hangs

#### 🔐 Offline-First Authentication

Three-tier authentication pipeline:

1. **MASTER DRIVE** (sovereign bypass — `Glaucio@1970` / `admin`)
2. **Dexie.js / localforage lookup** (`localDb.users.get({ email })`) — searches persisted user profiles for offline login
3. **Supabase Cloud Auth** — falls through to cloud with network error detection; successfully authenticated cloud users are persisted locally for future offline access

#### 📱 PWA & CI/CD Improvements

- Android APK workflow with Gradle 8.11.1 and JDK 21
- Explicit Cache scoping to `Inventariador-main/` subdirectory
- PWA precache reconfigured: removed `.wasm` from glob to fix conflicting cache entries
- Service Worker now generates 23 precache entries (down from 24)
- Logo placeholder created in `/public/logo.png` to resolve manifest icon 404

### Features

- `feat(auth)`: MASTER DRIVE — sovereign credential bypass with GLOBAL_SUPER_ADMIN scope ([7d2975c])
- `feat(storage)`: `navigator.storage.persist()` — prevents OS from clearing IndexedDB ([c23b468])
- `feat(persistence)`: Dexie offline-first fallback across Dashboard, Consultation, AssetMap, AssetDetail ([fb1a4d1])
- `feat(ux)`: Loading skeleton states while Dexie queries run ([8d31465])
- `feat(ci)`: Android APK build workflow with dynamic versioning and caching ([8a0a5cc])

### Bug Fixes

- `fix(boot)`: Removed module-level `InitializeBootPipeline()` that removed loader before React mount ([f18a669])
- `fix(boot)`: Added global try/catch in `index.tsx` with DOM error fallback ([f18a669])
- `fix(boot)`: Reduced initialization timeout from 35s to 6s to guarantee login screen ([e7a2dee])
- `fix(boot)`: Fixed black screen after MASTER DRIVE — `LOAD_DATABASE` not in enum, replaced with `DATABASE_MANAGER` ([b54f954])
- `fix(boot)`: Added `.catch(() => 0)` to `countAtivos()` for fresh-install SQLite edge case ([4585782])
- `fix(auth)`: MASTER DRIVE credential changed from `semorr@gmail.com` to `Glaucio@1970` ([ee36aa2])
- `fix(auth)`: Added `email` field to masterUser for post-login routing ([f93d658])
- `fix(auth)`: Added validation console.log at start of `handleSubmit` for mobile diagnostics ([2baff0f])
- `fix(nav)`: Added `/auditor/selecionar-filial` to path mapping ([92a6dc9])
- `fix(ui)`: Replaced hardcoded `VERSÃO 2.6` with dynamic `pkg.version` ([c480ba1])
- `fix(ci)`: Upgraded JDK 17→21 and Gradle 8.11.1 for `bcprov-jdk18on` compatibility ([3d4662d])
- `fix(ci)`: Scoped Cache and Upload paths to `Inventariador-main/` subdirectory ([a92aadf])
- `fix(build)`: Fixed Motion imports for ESM compatibility ([d4517fe])
- `fix(pwa)`: Removed `.wasm` from glob patterns to fix conflicting cache entries ([2baff0f])
- `fix(cleanup)`: Removed ~48 lines of dead commented code (iFrame session injection) from App.tsx ([546eb96])
- `fix(observability)`: Replaced `console.error` with `logger.error` in InitializeBootPipeline for proper error capture in Capacitor WebView ([c508eee])

### Code Cleanup

- `refactor(login)`: Eliminated duplicated `normalizedUsername` declaration — outer scope variable used via closure ([d11b804])
- `chore(docs)`: Upgraded CHANGELOG to Keep a Changelog format ([0cd1a3a])

### Chores

- `chore(ci)`: Force-trigger build workflow ([8428dfb])
- `chore(ci)`: Remove stale nested workflow to avoid duplicates ([c6e0198])

### Dependencies Updated

| Package | From → To | Reason |
|---------|-----------|--------|
| `motion` | 10.16.4 → 11.11.17 | ESM import compatibility |
| `vite-plugin-pwa` | 0.17.4 → 0.19.0 | PWA generation fixes |
| `@capacitor-community/sqlite` | 5.x → 6.x | Native SQLite stability |
| `vite` | 5.0.11 → 5.1.4 | Build toolchain |

### Known Issues

- `logo.png` is a placeholder 1x1 red pixel — needs a proper 192x192 logo for PWA icons
- `sessionStorage.clear()` in MASTER DRIVE is aggressive — may remove boot flags set by other modules
- App may load slowly on first install due to IndexedDB initialization

### Upgrade Guide

1. Update to the latest APK from GitHub Actions
2. Login with the new sovereign credential: `Glaucio@1970` / `admin`
3. If experiencing black screen, wait up to 6 seconds for the forced login render
4. Clear browser/WebView cache if Service Worker conflict errors appear

[2.6.0]: https://github.com/semorrecualg/Inventariador/compare/f93d658...d11b804
