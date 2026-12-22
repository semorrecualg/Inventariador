# Âncora GPS e Mapa de Calor — estado atual e modelo canônico

Documento de referência do subsistema de posição do app. Cobre **onde cada peça
vive**, **como elas se ligam hoje**, **o que foi corrigido** e **qual é o modelo
canônico** de coordenada que as rotinas internas devem consumir.

Complementa `docs/ARCHITECTURE.md`.

---

## 1. Mapa do estado atual

### 1.0 Satélite puro vs rede

O plugin `@capacitor/geolocation` (v6) não escolhe o fornecedor: no Android usa
`FusedLocationProvider` com `PRIORITY_HIGH_ACCURACY`, que mistura satélite,
Wi-Fi e antena de telemóvel. Com dados ligados, o telemóvel aceita um ponto de
Wi-Fi e o pino cai dezenas de metros. Em modo avião não há rede e sobra o
satélite — foi essa a condição das leituras de campo boas (21/12/2026).

A ponte `window.GpsSateliteModule` (casco Android) escuta apenas
`LocationManager.GPS_PROVIDER`. `getCurrentLocation` pede primeiro ao satélite
puro e só cai no plugin quando não há ponto fresco. A âncora e o desvio fixo
**não** substituem isto: com Wi-Fi ligado o ponto salta entre fornecedores e o
desvio deixa de ser estável.

### 1.1 Captura (sensor)

| Arquivo | Papel |
|---|---|
| `src/utils/gpsCore.ts` | **Núcleo único** (novo): validação, faixas de precisão, filtro anti-jitter, suavização e conversão de leitura. Puro, sem React/Capacitor. |
| `src/utils/gpsUtils.ts` | Porta de entrada do sensor: `getPreciseFix()` (leitura real ou `null`), `getCurrentDeviceLocation()` (contingência só com âncora da unidade; sem ela, `null`), `getCurrentLocation()` (cache de 30s; `null` sem leitura precisa), `startAutonomousTracking` / `stopAutonomousTracking` e `subscribeGpsLocation` (um só `watchPosition` partilhado), `calculateDistance`. |
| `src/utils/gpsSatelite.ts` | **Satélite puro**: lê a ponte `window.GpsSateliteModule` do casco Android e devolve só pontos do `GPS_PROVIDER`, frescos. Sem ponte devolve `null` e a captura segue a via de sempre. |
| `android-overlay/MainActivity.java` | Casco Android: expõe `window.ThermalModule` e `window.GpsSateliteModule`. A ponte de satélite escuta só o `GPS_PROVIDER` e fecha-se 60 s após o último pedido. |
| `src/components/PermissionGate.tsx` | Pede a permissão de localização (`@capacitor/geolocation`). |
| `src/services/permissionsService.ts` | Verifica/concede permissões de GPS no fluxo de onboarding. |

### 1.2 Âncora (ponto de referência da unidade)

| Arquivo | Papel |
|---|---|
| `src/utils/gpsAnchors.ts` | `hasRealAnchor()` (guarda defensiva de âncora real), `collectGpsAnchorsFromStorage()` (varre `kardek_gps_ancora_*` e `gps_lat_/gps_lng_`), `mergeUnitConfigIntoList()`. |
| `src/components/UnitConfigurator.tsx` | Tela de configuração: mapa MapLibre, círculo de geocerca (`turf.circle`), botão **FIXAR ÂNCORA GPS**, grava âncora em `unit_configs` + `kardek_gps_ancora_<unidade>`; rascunho em `kardek_temp_gps_*`. |
| `src/components/WorkContextSelector.tsx` | Mostra o status de geocerca por unidade usando `turf.distance` contra a âncora. |
| `src/components/GPSComplianceGuard.tsx` | Guarda de conformidade: mede a distância do aparelho até a âncora e libera/bloqueia o inventário; `watchPosition` contínuo. |
| `src/services/supabaseService.ts` | `saveUnitConfig()` → âncora em `inventory_config`, política/flags em `unit_configs`; `fetchUnitConfigs()` faz merge local + nuvem + âncoras de storage e drena a fila de âncoras por subir; `flushAncorasPendentes()` reenvia a fila. |
| `src/utils/ancoraPendente.ts` | Fila durável `gbr_unit_config_pending` (uma entrada por filial): registra a âncora que a nuvem não confirmou e remove-a quando sobe. Puro, testável com storage mock. |
| `src/utils/unitConfigFlags.ts` / `unitRelease.ts` | `hasGps` derivado da âncora real; liberação da unidade = âncora **e** campanha. |
| `src/components/Dashboard.tsx` | Entrada "Ajustar Perímetro Virtual (GPS Geofencing)". |

**Modelo de âncora** (`UnitConfig`, `src/types.ts`): `tenantid`, `filial` (canônico)
/ `_unitid`, `unit_id` (legado), `lat`, `lng`, `radius_meters`, `is_active`,
flags (`hasGps`, `requireNf`, …), `updated_at`, `updated_by`.

### 1.3 Posição do ativo (o que alimenta o mapa)

| Arquivo | Papel |
|---|---|
| `src/types/inventory.ts` | Campos de posição do `Asset`: `latitude`, `longitude`, `_gps_accuracy`, `_gps_source`, `_gps_at` (declarados neste update), `gps_lat`/`gps_lng` (legado), `_altitude_metros`, `_id_andar`. |
| `src/components/AssetDetail.tsx` | Carimba a posição do ativo na edição (antes somava âncora + deslocamento aleatório). |
| `src/components/Inventory.tsx` | Configuração de âncora pelo mapa na tela de inventário. |
| `src/App.tsx` | `patchAsset` com `latitude`/`longitude` + precisão/origem/data no histórico e no patch; o andar não vem da altitude GPS. Merge em massa e conferência. |
| `src/components/AssetControlModule.tsx` | Captura `gpsData` (`latitude`/`longitude`) no módulo contábil. |
| `src/services/syncService.ts` | Mapeia o par e o trio de qualidade (`gps_lat`/`gps_lng`, `gps_accuracy`/`gps_source`/`gps_at`) para a nuvem. |

### 1.4 Mapa de Calor

| Arquivo | Papel |
|---|---|
| `src/components/AssetMap.tsx` | MapLibre + heatmap. Modos: `ADDRESS` (perímetro do endereço + calor da densidade; pedido pelo cartão MAPA DE CALOR do hub), `DENSITY`, `VALUE`, `AREA` (padrão das outras entradas), `GRID`. Exporta o **Laudo PNG** no modo `ADDRESS`. |
| `src/utils/perimetroEndereco.ts` | Perímetro geográfico de um endereço a partir dos pontos GPS (nuvem convexa + folga; círculo de contingência com menos de 3 leituras). Puro, testável. |
| `src/utils/laudoEndereco.ts` | Projecção/enquadramento do PNG do laudo, barra de escala, formatação e nome do ficheiro. Puro, testável. |
| — | `filteredAssets` = somente `_conferido` (ou `AUDITOR_STATUS_CONFERENCIA === 'SIM'`), filtrado por piso/origem/local. |
| — | `geojsonAssets` (pontos dos **conferidos**; a GPU filtra piso/origem/localidade), `geojsonArea` (convex hull por local via Turf, ≥3 pontos), `gridData`/`geojsonGrid` (binning de ~20 m; O(N) em vez de interseção de polígonos). |
| `src/services/demoSeed.ts` | Gera coordenadas **aleatórias** para a base de demonstração (aceitável apenas em modo demo). |

### 1.5 Como se ligam hoje

```
PermissionGate / permissionsService
        │ permissão
        ▼
UnitConfigurator ── FIXAR ÂNCORA ──▶ unit_configs (Dexie) + kardek_gps_ancora_*
        │                                   │
        │ turf.circle (geocerca)            │ saveUnitConfig()
        ▼                                   ▼
GPSComplianceGuard ◀── hasRealAnchor ── inventory_config (Supabase)
        │ distância até a âncora
        ▼
liberação do inventário
        │
        ▼
Inventory / AssetDetail ── latitude, longitude ──▶ local_assets (Dexie)
        │                                              │ patchAsset
        ▼                                              ▼
AssetMap (heatmap, área, grade)  ◀──────────  syncService → assets (Supabase)
```

---

## 2. Problemas encontrados e corrigidos neste update

| # | Problema | Efeito real | Correção |
|---|---|---|---|
| 1 | `AssetDetail` gerava **`Math.random()`** quando não havia GPS ou o deslocamento era "absurdo" | Pontos falsos no mapa de calor e no relatório; densidade e valores por área errados | Sem âncora real ou sem leitura precisa, o ativo **não recebe** coordenada |
| 2 | `getCurrentDeviceLocation` devolvia a âncora da unidade com **`accuracy: 1.0`** como se fosse leitura do sensor | Conformidade "perfeita" com GPS desligado; auditoria sem prova real | Contingência agora vem com `isSynthetic: true` e `accuracy: NaN`; leitura real passa por `getPreciseFix()` |
| 3 | Leitura usava `enableHighAccuracy: false` e `maximumAge: 60000` | Âncora fixada com erro de centenas de metros | `getPreciseFix()` tenta alta precisão (cache 10s) e repete sem cache; descarta acima de 50 m |
| 4 | Sem filtro de ruído: cada oscilação recalculava o perímetro | Tela piscando entre liberado/fora; bateria e re-render | `GpsJitterFilter`: descarta impreciso, repetido e salto impossível (30s / 5 m / 300 m) |
| 5 | Bloqueio por uma única leitura ruim | Auditor trancado no portão por erro de antena | Histerese: 5% de tolerância na borda + 2 leituras seguidas fora |
| 6 | `watchPosition` com `maximumAge: 30000` e recálculo a cada evento | Consumo desnecessário | `maximumAge: 60000` + gate anti-jitter por deslocamento |
| 7 | `hasRealAnchor` só testava finito e ≠ 0 | Aceitava lat 500 / lng 999 | Usa `isValidCoordinate` (faixas geográficas + rejeita `(0,0)`) |
| 8 | `hasValidCoords` no mapa aceitava `(0,0)` | Ponto espúrio no oceano no heatmap | `hasMapCoords`: coordenada válida + `_gps_source !== 'synthetic'` + precisão ≤ 150 m |
| 9 | Três critérios diferentes de "coordenada boa" (âncora, ativo, mapa) | Divergência entre telas | Um único critério: `gpsCore.isValidCoordinate` |

---

## 3. Modelo canônico

### 3.1 Âncora (por unidade)

```
UnitConfig { tenantid, filial, lat, lng, radius_meters, is_active, flags… }
```

Regras:

- `lat`/`lng` só existem se `isValidCoordinate` passar **e** os dois componentes
  forem diferentes de zero. Zero aqui é convenção de "ausente": uma chave
  `gps_lng_<unidade>` faltando no `sessionStorage` é lida como `0`, e aceitar
  esse zero colocaria a unidade em cima do meridiano de Greenwich.
- `radius_meters` default **500 m**; o bloqueio usa borda com 5% de tolerância.
- A âncora é **ponto de referência**, não posição de ativo: nunca deve ser
  copiada para `asset.latitude` como se fosse uma leitura.

### 3.2 Posição do ativo

| Campo | Tipo | Regra |
|---|---|---|
| `latitude` | number | graus decimais, validado por `isValidCoordinate` |
| `longitude` | number | idem |
| `_gps_accuracy` | number (m) | precisão informada pelo sensor no momento da gravação |
| `_gps_source` | `'sensor' \| 'manual' \| 'synthetic'` | `synthetic` **nunca** entra no mapa |
| `_gps_at` | ISO string | instante da leitura |
| `_altitude_metros` | number | altitude bruta do sensor (metadado) |
| `_id_andar` | number | andar do cadastro do ativo ou escolha do auditor; **nunca** derivado da altitude GPS |
| `gps_lat`, `gps_lng` | number \| null | **legado** (carga de planilha); leitura apenas |

### 3.3 Contrato de precisão (`GPS_ACCURACY`)

| Constante | Valor | Uso |
|---|---|---|
| `COLLECT` | 50 m | carimbar posição do ativo e decidir geocerca |
| `DISCARD` | 150 m | acima disto é ruído: fora do mapa |
| `MAX_JUMP_METERS` | 300 m | salto considerado impossível |

---

## 3.4 Contrato de `null` e consumo (atualizado)

- `getCurrentLocation()` e `getCurrentDeviceLocation()` **não têm mais coordenada fixa de Goiânia**. Sem leitura válida e utilizável e sem âncora da unidade, devolvem `null`.
- A captura pontual do ativo aceita até ao limite de **descarte** (`DISCARD`, 150 m), e não só até aos 50 m de `COLLECT`: uma leitura de 60–150 m ainda situa o ativo no mapa de calor, e recusá-la deixava a conferência sem GPS em aparelhos cujo sensor não chega aos 50 m. Acima de 150 m continua a ser ruído e é recusado.
- A captura do ativo já não é cortada por um prazo próprio de 3 s: corre depois do commit local e usa os limites do próprio sensor (10 s nativo, 5 s web), devolvendo `null` quando não há fix.
- Chamadores tratam `null`: o cadastro de ativo (`AssetControlModule`) não grava coordenada e mostra aviso ao usuário; o registro de lote (`App.tsx`) segue sem coordenada; o guard de conformidade (`GPSComplianceGuard`) mostra "sem sinal".
- `startAutonomousTracking` passa toda leitura por `GpsJitterFilter`; só leituras aceitas atualizam a última posição. As rejeitadas são logadas e não são guardadas. O filtro é zerado (`reset`) ao parar o rastreamento.
- Mapa de calor (`AssetMap.tsx`): todos os pontos, o contador e as agregações passam por `hasValidCoords` (que delega a `isValidCoordinate`). Nenhum outro consumidor lê lat/lng cru para plotar.

### 3.5 Bateria (valores escolhidos)

- `watchPosition`: `enableHighAccuracy: false` (rede/Wi-Fi), `maximumAge: 60000` (no máximo 1 leitura por minuto aproveitada), `timeout: 15000`.
- O watch só existe enquanto o rastreamento é necessário: parado no unmount do efeito de Field Mode ou quando a funcionalidade é desligada.
- Captura pontual de ativo usa `getPreciseFix()` (alta precisão, cache de 10s), chamada apenas ao salvar.

### 3.6 Schema do banco

O ponto do ativo viaja entre as duas grafias por uma única ponte
(`src/utils/assetGps.ts`): `latitude`/`longitude` no app e `gps_lat`/`gps_lng`
na tabela `assets`. A ponte é usada no envio (`syncAssetsToCloud`), no ciclo de
fundo (`processDataSyncQueue`), no pull (`mapCloudAssetRow`) e na gravação
local (`bulkInsertAssetsOfflineFirst`), que antes descartava `latitude`.

No sentido do envio, as colunas `gps_lat`/`gps_lng` **só entram no payload
quando o ativo tem leitura válida** (`assetGpsColumns` devolve `{}` sem leitura).
Um `gps_lat: null` num `ON CONFLICT DO UPDATE` apagaria o ponto que já está na
nuvem; a coluna ausente deixa o valor existente intacto.

**Qualidade do ponto na nuvem.** A tabela `assets`recebe também `gps_accuracy`, `gps_source` e `gps_at` (migração em `scripts/assets-gps-qualidade.sql`). No envio, `assetGpsColumns` só inclui as colunas do trio quando existem no registo; um ponto manual envia `gps_accuracy = null` e `gps_source = 'manual'`. No pull, `mapCloudAssetRow` traduz o trio para `_gps_accuracy`/`_gps_source`/`_gps_at`. Sem a migração aplicada, o loop PGRST204 retira a coluna e o ativo sobe na mesma.

### 3.7 Âncora entre dispositivos (fila por subir)

O portão da F5 é *a âncora volta noutro aparelho*. O `UnitConfigurator` grava
sempre primeiro no aparelho (SQLite/Dexie/localStorage) e só depois tenta a
nuvem; o que faltava era o passo seguinte quando essa tentativa não era
confirmada.

```
FIXAR ÂNCORA ──▶ SQLite + Dexie + kardek_gps_ancora_*   (sempre)
      │
      ├─ online + nuvem OK ──▶ inventory_config + unit_configs
      │
      └─ sem rede / BASE LOCAL / erro ──▶ gbr_unit_config_pending
                                              │  arranque (fetchUnitConfigs)
                                              │  online (App.tsx)
                                              ▼
                                    flushAncorasPendentes()
```

Regras:

- Uma entrada por filial (chave normalizada), com a **posição mais recente** —
  dois salvamentos sem rede não acumulam fila.
- Só entra coordenada válida (`hasRealAnchor`); lixo no storage é ignorado.
- `flushAncorasPendentes` só corre em modo online com credenciais: em BASE LOCAL
  a fila espera, sem uma única chamada de rede (F1).
- Âncora revogada na nuvem sai da fila em vez de ser reposta.
- O envio só conta como confirmado quando **as duas** gravações passam
  (`inventory_config` com a âncora e `unit_configs` com a âncora + flags); uma
  âncora sem as regras deixaria a filial «sem regras» noutro aparelho.
- Prova: `src/__tests__/ancoraEntreDispositivos.test.ts` (sem rede → reconexão
  → aparelho B com storage vazio lê a âncora pelo `fetchUnitConfigs`).

### 3.8 Perímetro do endereço (mapa de calor do inventário em andamento)

O inventário é feito por **endereço**: os ativos de um mesmo local partilham a
posição GPS lida no campo. A vista **Endereço** do `AssetMap` transforma essas
leituras na **pegada** do local e desenha o calor dentro dela.

```
ENDERECO do ativo (_localMaster || endereco)
      │  ativos do inventário com ponto válido (participaDoInventario)
      ▼
perimetroEndereco(pontos)
      ├─ ≥ 3 pontos ──▶ convex hull + folga de 10 m
      ├─ 1–2 pontos / colineares ──▶ círculo (raio mínimo 12 m)
      └─ 0 pontos ──▶ sem perímetro (nada é inventado)
      ▼
perimeter-fill / perimeter-line  +  heatmap da densidade (mesmo filtro de origem e endereço)
```

Regras:

- A vista **não recorta por piso**: o perímetro é a pegada do endereço, não de
  um andar; o seletor de piso continua a valer nos modos `DENSITY`/`VALUE`/
  `GRID`.
- Entram os ativos que participam do inventário — a regra única
  `participaDoInventario(asset) = isConferido(asset) || hasMapCoords(asset)` —
  com ponto de mapa (`mapPointOf`): sintéticos e leituras acima de 150 m ficam
  fora, como em todos os modos. A mesma regra alimenta chips, contagens,
  perímetro, calor, resumo e laudo: um inventário com a posição GPS lida mas
  sem `AUDITOR_STATUS_CONFERENCIA` mostra o mapa, em vez de abrir vazio.
- O cartão **Mapa de Calor** vive no hub **AUDITORIA INTELIGENTE – SAAS
  ENTERPRISE** (`MainMenu`), visível para ADMIN e AUDITOR (só leitura), e abre
  esta vista com a **filial já seleccionada** (`filteredAssetsByUnit`), pedindo
  `mapMode: 'ADDRESS'` nas `NavigationParams`. O cabeçalho do mapa mostra o
  chip «Filial X». Já não há cartão equivalente no PAINEL DE CONTROLE; as outras
  entradas do `AssetMap` (Dashboard) abrem no modo `AREA` de sempre.
- O botão **Laudo PNG** (canto inferior direito, modo `ADDRESS`) gera
  `laudo-perimetro-<endereco>-<data>.png` com o perímetro, o calor e o resumo.

### 3.9 Colcha de retalhos (vista de Endereço)

Cada perímetro de endereço é um **retalho**; o conjunto dos retalhos visíveis é a
**colcha**. A regra vive em `src/utils/colchaRetalhos.ts` (pura, testável):

- **Cor estável por localidade** (`coresDosRetalhos`, FNV-1a do nome + paleta de
  10 cores, atribuída por lista ordenada): a mesma localidade tem a mesma cor no
  ecrã, nos cartões e no laudo.
- **Três números por retalho** — área, contagem e valor —, tirados da **mesma**
  derivação do perímetro (`geojsonPerimetro` + `resumoPorEndereco`). Não há
  contagem paralela.
- **Área é a pegada desenhada**, não uma medição: nuvem convexa + 10 m, ou
  círculo de 12 m com menos de 3 leituras. Nesse caso o retalho é **estimado** e
  leva `≈` no ecrã e no laudo.
- **Ecrã**: preenchimento/contorno na cor do retalho, escolhido em destaque,
  rótulos HTML (o estilo não tem `glyphs`, por isso nada de camadas de símbolo),
  cartões com `área · n itens · R$ valor` e painel *Colcha de Retalhos*.
- **Laudo**: título *Colcha de Retalhos*, retalhos coloridos com os números,
  cartão «ÁREA DA COLCHA», calor na mesma rampa do mapa e lista de até 6
  retalhos (`+N outros`).

### 3.9.1 Pontos fracos no painel

O painel de informações do mapa de calor mostra a secção **Pontos fracos**
quando há ativos que precisam de nova medição:

- **GPS com precisão fraca**: precisão declarada acima de 25 m
  (`GPS_QUALITY.MEDIA`), incluindo os pontos acima de 50 m que ainda entram no
  mapa;
- **Pino manual**: ponto com `_gps_source = 'manual'`, sem precisão de sensor.

A lista usa a mesma população e os mesmos filtros do mapa (origem e
localidade): ponto sintético e ruído acima de 150 m ficam de fora, salvo em
endereço com contorno marcado à mão. Cada item mostra etiqueta, endereço,
descrição e o motivo (`GPS ±N m` ou `Pino manual`). O toque centra o mapa no
ponto (zoom mínimo 18). O cálculo vive em `utils/pontosFracos.ts`
(`motivoDoPontoFraco`, `listarPontosFracos`).

### 3.9.2 Rota de retorno pelos pontos fracos

A mesma secção apresenta a **rota de retorno** de campo:

- **Agrupada por endereço**: cada endereço é um grupo, com o número do
  primeiro ponto e a distância da referência.
- **Ordenada por proximidade**: parte do centro do mapa (referência). Os
  endereços mais próximos vêm primeiro e, dentro de cada endereço, o próximo
  ponto é sempre o mais perto do anterior. Sem centro do mapa, os endereços
  ficam por ordem alfabética e o encadeamento por vizinho mais próximo mantém-se.
- **Paragem numerada**: cada ponto tem o número da paragem na rota (1..N) e a
  distância desde a referência ou da paragem anterior. O toque centra o mapa
  no ponto, como antes.
- **Marcar «Revisitar»**: o botão por ponto marca o ativo para nova leitura. A
  marca fica guardada no aparelho (`gbr_revisitar_pontos_v1`) e sobrevive ao
  fecho do mapa. Quando o ativo recebe uma leitura boa deixa de ser ponto fraco
  e sai da rota.
- A rota lê a **mesma** lista de pontos fracos e os **mesmos** filtros; não há
  segundo cálculo. A lógica pura vive em `utils/rotaDeRetorno.ts`
  (`construirRotaDeRetorno`, `alternarMarcaDeRevisita`,
  `lerMarcasDeRevisita`, `gravarMarcasDeRevisita`). Testes:
  `rotaRetornoPontosFracos.test.tsx`.

### 3.10 Calor em qualquer zoom

O heatmap tinha `maxzoom: 15` e `heatmap-opacity` 1→0 entre 14 e 15: a mancha
sumia no zoom de rua. Os parâmetros estão em `src/utils/calorDoMapa.ts`
(`maxzoom: 22`, opacidade mínima 0.5, raio que se fecha com o zoom) e são
reaplicados a cada render, para um layer já criado não ficar com os valores
antigos. `src/__tests__/calorDoMapa.test.ts` trava a regressão.

### 3.6 Modo só leitura (item 5)

O mapa aberto pelo hub é **só leitura**: entra com `mapReadOnly` (além do
`mapMode: 'ADDRESS'`), mostra o selo **Só leitura** no cabeçalho e o cartão
do hub avisa no subtítulo. Neste modo o `App` nem passa `onSelectLocation`
— a saída para o inventário (edição) não existe — e o mapa não grava na
base (só lê Dexie) nem navega para telas de edição. A exportação do laudo
é saída, não mutação. O contrato está travado em
`src/__tests__/mapaCalorSomenteLeitura.test.tsx` (5 testes: auditor e admin
abrem em só leitura; nenhum gesto chama escrita ou edição; Dashboard sem o
selo; fonte sem escrita nem navegação).

### 3.7 Guarda de filial no destino (item 6)

O mapa nunca abre com filial errada, vazia ou desconhecida em silêncio: sem
`filial` — ou com filial fora de `filiaisConhecidas` (`inventory.companies`)
— o `AssetMap` mostra o aviso (**Mapa sem filial** ou **Filial desconhecida**,
conforme o caso) e o botão **Voltar ao contrato**, sem inicializar o
MapLibre. Casos cobertos: deep-link `#/map`, Dashboard sem contexto, sessão
sem unidade ou com unidade obsoleta. Lista vazia ou omissa = base ainda a
carregar: não bloqueia (só a filial ausente bloqueia). Comparação por
`normalizeKey`. O `App` alimenta sempre `filial={selectedUnit || undefined}`
mais `filiaisConhecidas={inventory.companies}`, nunca fixa. Provas em
`src/__tests__/mapaFilialGuard.test.tsx` (6 testes: sem filial há aviso e o
mapa nem constrói; com filial abre normal; desconhecida tem aviso próprio;
lista vazia não bloqueia; `#/map` move o estado para a tela guardada; App
passa unidade ativa e conhecidas).
  É desenhado a partir do GeoJSON do mapa (sem tiles do OSM): sai igual offline
  e não depende de `preserveDrawingBuffer`. Entrega por
  `services/laudoEnderecoExportService`: no APK grava em
  `Documentos/GBR_KARDEK_DATA` (mesma pasta dos backups, via `Filesystem`); no
  browser descarrega pelo link.
- Endereço **sem nenhuma leitura GPS**: o chip do endereço fica desactivado
  («sem GPS»; com todos assim, um aviso substitui os chips). Pelo filtro de
  localidade o endereço **pode** ser escolhido mesmo sem pontos: a selecção é
  respeitada e um aviso explica que não há perímetro nem calor para a origem
  activa — antes a escolha voltava sozinha a «Todos os endereços», o que se lia
  como o select a recusar a localidade.
- Chips, perímetro, **calor**, resumo e laudo saem de **uma única derivação**
  (`resumoPorEndereco`, uma passagem por ativo com `isConferido` + `mapPointOf`
  + filtro de origem) e a chave do endereço tem uma só grafia (`localDoAtivo`):
  não existe contagem paralela que possa divergir. A mancha de calor deixou de
  ler todos os ativos com GPS — `geojsonAssets` corta primeiro por
  `isConferido`, para desenhar a mesma população que os números ao lado.
- O filtro de **localidade** lista os endereços conferidos **agrupados pela
  filial** do ativo, com `com GPS/conferidos` na etiqueta; o de **origem** mostra
  a contagem real de conferidos por código (200, 400, 600, 800 e «sem origem»)
  — os números entre parênteses eram códigos de movimento do ERP, não
  quantidades. O filtro chama-se **«Origem dos itens inventariados»** e lê o
  carimbo `_origemConferencia` (`utils/origemConferencia.ts`): a tela que
  conferiu o item (200 inventário · 400 etiquetar · 600 conciliação · 800
  impairment), gravado na passagem para conferido e **não reescrito** por
  edições posteriores. `_origemTransacao` é a **última** transação e só serve
  de contingência para os registos antigos; sem código nenhum, o conferido
  conta como **INVENTÁRIO (200)** — a conferência é a transação do inventário e
  é a população deste mapa. Só o ativo que entra apenas por GPS fica em «sem
  origem». O carimbo viaja no Dexie (`mapAssetToDexie` + `CAMPOS_DO_APARELHO`)
  e na nuvem (`origem_conferencia`, `scripts/assets-origem-conferencia.sql`);
  sem a coluna aplicada, o pull não apaga o carimbo local. O aviso de «sem
  leituras GPS» do inventário é calculado sobre todos os inventariados, não
  sobre o recorte de origem; uma origem sem ativos tem aviso próprio.
- O laudo só assina o endereço quando ele está entre os perímetros desenhados
  (`enderecoDoLaudo`), senão é `todos-os-enderecos`. Sem pontos não há
  perímetro — e não se mostra um mapa vazio.
- O perímetro é uma **imagem derivada** da posição dos ativos; não substitui a
  âncora/geocerca da unidade (que continua a ser o portão do inventário).

### 3.11 Qualidade do posicionamento (FILIAL, ENDEREÇOS, ATIVOS)

- **Leitura fresca no navegador**: com `forceRefresh` (ativo, canto do contorno,
  âncora) o pedido web usa `enableHighAccuracy: true` e `maximumAge: 0`. Sem
  `forceRefresh` mantém-se a leitura de rede, para poupar bateria.
- **Média de leituras** (`getAveragedLocation` + `mediaDeLeiturasGps`): FILIAL,
  ENDEREÇOS e ATIVOS pedem 3 leituras frescas (sem memória nem cache), recusam
  cada leitura acima de 50 m e exigem pelo menos 2 leituras boas. A posição sai
  do procedimento único `consolidarLeituras` (o mesmo do canto do contorno):
  média ponderada por 1/erro², com o piso do erro. A precisão gravada nunca é
  menor do que essa consolidada nem do que a dispersão das leituras. Sem
  leituras boas suficientes o resultado é `null` — nunca há posição inventada.
- **Âncora da filial** (`UnitConfigurator`): «Minha Posição» usa a média de 3
  leituras, sem posição antiga em memória. A precisão do sensor é guardada em
  `UnitConfig.accuracy`, no JSON local e em `inventory_config.data` (JSONB, sem
  coluna nova); `unit_configs` continua a ser a linha canónica da âncora. O ecrã
  mostra «Precisão GPS ±N m» no painel inferior e avisa quando a precisão passa
  de 50 m.
- **Geocerca da filial**: a guarda exige `hasRealAnchor` e uma leitura fiável
  (`≤ 150 m`), validada por `gpsCore`; leitura imprecisa não decide perímetro.
  O cartão do contrato mostra «SEM SINAL GPS» quando não há leitura — já não
  afirma «DENTRO DO PERÍMETRO» sem posição.
- **Ativos**: a captura por conferência e o lote usam a média de leituras e
  gravam o trio `_gps_accuracy`, `_gps_source`, `_gps_at`. O cartão do ativo na
  lista mostra «GPS ±N m» com a precisão guardada.
- **Captura do ativo mais longa** (`capturarGpsDoAtivo`): pede 5 leituras
  frescas com 700 ms de pausa, exige 3 boas, recusa o conjunto com dispersão
  acima de 8 m e, com sinal fraco, cai na contingência curta (3 leituras,
  mínimo 2) para não deixar o ativo sem ponto. As leituras entram na mesma
  janela do contorno (`juntarLeitura`: 12 s, máximo 6, sem recomeço por
  distância — quem recusa o conjunto espalhado é a dispersão de 8 m) e a
  média é a mesma `consolidarLeituras`. A qualidade sai da precisão gravada
  (`classificarQualidadeGps`): **boa** até 10 m, **média** até 25 m, **fraca**
  até 50 m. A ficha mostra a precisão e a classe.
- **Desvio fixo corrigido no ponto do ativo** (`calibracaoGps.ts`): teste de
  campo em modo avião, só satélite, área livre — a app declarou ±7 m e o pino
  ficou 17 m fora. Média não tira erro de sistema. O desvio medido no ecrã do
  contorno (um toque no canto da laje que o operador vê na imagem) passa a ser
  guardado por endereço em `gbr_calibracao_gps_v1`, com validade de duas horas e
  limite de 50 m. `capturarGpsDoAtivo(calibracao)` soma o desvio ao ponto médio e devolve
  `desvioM`; a conferência e o lote leem a calibração do endereço do inventário
  (`lerCalibracao`) e o histórico do ativo regista «desvio N m corrigido».
  «Sem correção» no contorno apaga a calibração. Sem calibração, o ponto é a
  leitura crua do sensor.
- **Pino manual no satélite** (`AjustarPosicaoModal` na ficha do ativo): o
  auditor arrasta o pino ou toca no lugar físico do ativo sobre imagens Esri.
  A gravação usa `latitude`/`longitude`/`gps_lat`/`gps_lng`, `_gps_source =
  'manual'`, `_gps_accuracy = null` e `_gps_at`, e guarda o ponto anterior no
  histórico (`AJUSTE MANUAL DE POSIÇÃO`). O ponto manual entra no mapa de calor
  e a lista mostra «Pino manual». Enquanto o ponto for manual, editar a ficha
  não volta a pedir GPS ao sensor (`temPontoManual`).
- **Endereços**: o contorno usa o pino ao vivo do GPS (leitura fresca, sem
  memória, precisão visível em metros) e o auditor marca o canto quando aceita a
  leitura. O contorno marcado decide dentro/fora; o mapa e a colcha H3 aceitam o
  ativo dentro do polígono mesmo com precisão acima de 150 m / 20 m. A
  âncora/geocerca da filial não é substituída pelo contorno.

### 3.12 Marcar os cantos do endereço (satélite, roteiro e GPS)

- **Base de satélite por omissão**: o ecrã de mapear contorno abre com imagens
  reais (Esri World Imagery) para o auditor ver o telhado e tocar no canto
  físico. O botão «Ruas» troca para o estilo limpo; a escolha fica guardada no
  aparelho (`gbr_contorno_basemapa_v1`). A troca de base repõe o desenho.
- **Roteiro de leitura**: uma faixa fina no topo do mapa mostra os cantos
  numerados e setas na ordem `1 porta → 2 parede da direita → 3 fundo à
  direita → 4 fundo à esquerda → 1`. Depois de 4 cantos válidos o ecrã diz «CONTORNO PRONTO» e
  pede para gravar; locais irregulares continuam a aceitar mais cantos.
- **Fecho do anel**: tocar a menos de 1 m do primeiro canto (com 3 ou mais
  marcados) fecha o desenho e não cria um ponto sobreposto na porta.
- **Mapa estável**: sem rotação, sem duplo-toque de zoom e sem recentrar depois
  do primeiro canto — o mapa não pode deslocar a referência visual do auditor.
- **Pino ao vivo**: o ecrã tem UM só pino de canto (o número do próximo canto),
  alimentado por leitura fresca do sensor a cada 1,2 s
  (`getCurrentLocation(true, { permitirMemoria: false })`, sem abrir um segundo
  `watchPosition`). Em volta do pino aparece o círculo do erro e o rodapé mostra
  `GPS ±N m` com o nível: excelente (≤ 5 m), boa (≤ 10 m), aceitável (≤ 25 m)
  ou fraca (> 25 m).
- **Leitura consolidada**: cada leitura fresca espera até 8 s pelo sensor e
  entra numa média ponderada (1/erro²) das últimas 6 leituras, com janela de
  12 s (`consolidarLeituras` / `juntarLeitura`, no `gpsCore`). É o MESMO
  procedimento da leitura do ativo no inventário. O erro mostrado nunca é menor
  do que metade do melhor erro lido (leituras seguidas do mesmo sensor não são
  independentes) nem menor do que 2 m.
- **Sem recomeço por distância**: a janela só perde leituras pelo tempo (12 s)
  e pelo máximo de 6. Não há reinício quando a leitura salta: as leituras do
  contorno chegam a cada 1,2 s, e uma caminhada normal não faz 5 m entre duas
  delas. Medido com ruído de ±3 m e o operador parado, o reinício antigo
  disparava a cada ~8 leituras. Um conjunto espalhado é recusado pela
  dispersão da média (`dispersaoMaximaM`), não por reinício da janela.
- **Poda da janela**: uma leitura que fica fora da nuvem não entra na média.
  O limite é a maior distância entre 10 m e o dobro do erro que a própria
  leitura declara (`leituraDentroDaNuvem`, no `gpsCore`). Medido em campo: com
  o operador parado, o pino pulsava a cada 1,2 s e nunca se aproximou; a nuvem
  misturava posição de satélite com posição de rede/Wi-Fi. Três leituras
  seguidas fora da nuvem trocam a nuvem inteira, para um primeiro fix mau não
  prender o pino no ponto errado.
- **Precisão nunca melhor do que o sensor declarou**: a média baixa o erro
  indicado (1/√n), mas leituras seguidas do mesmo sensor não são
  independentes. O número mostrado tem como piso a melhor precisão declarada
  na janela (`precisaoDaJanela`), não o erro da média.
- **Sem passo obrigatório de tocar no mapa**: o ecrã abre no pino ao vivo e no
  botão «Marcar canto N». Dentro de uma área coberta o operador não se
  reconhece no satélite, por isso pedir «toque no ponto onde está de pé» não
  tinha resposta: o toque era adivinhação e o botão do canto ficava desligado
  até ele acabar. O GPS marca e o operador confirma.
- **Estabilidade do pino**: o círculo do erro não encolhe até metros dentro de
  um galpão. O rodapé mostra o que é mensurável: «parado N s · melhor ±M m» e,
  com a melhor leitura dentro do limite do canto e o pino parado há
  `SEGUNDOS_PARA_PINO_ESTAVEL` (6 s), «estável, pode marcar». Sem isso diz
  «ainda a melhorar» ou «espere o sinal». Um pino que se afasta mais de
  `DESLOCAMENTO_QUE_RECOMECA_M` (5 m) recomeça a contagem. Conta pura em
  `estabilidadeDoPino`.
- **Correção do desvio com ponto de referência**: desvio fixo (medido: 15 a
  18 m com a app a declarar ±7 m) não sai com média nenhuma. O botão
  «Corrigir desvio do GPS» pede **um** toque no canto da laje que o operador vê
  na imagem — um ponto que ele e o mapa vêem ao mesmo tempo, e não «onde estou».
  A app mede a diferença (`desvioAteReferencia`), mostra-a em metros, aplica-a
  às leituras seguintes (`aplicarDesvio`) e grava o canto com `desvioM`, para o
  registo dizer que houve correção. Desvio acima de 50 m é recusado com aviso e
  pede outro toque (`desvioDeReferenciaAceitavel`): um dedo a escorregar no mapa
  deslocaria todos os cantos. «Sem correção» volta à leitura crua. Isto
  não fere a regra 1 do § 4: não inventa coordenada — parte de uma leitura
  real do sensor e de um toque explícito do operador, e a correção é visível e
  reversível.
- **Área útil do mapa**: o ecrã não tem cartão grande, botões empilhados nem
  linhas de leituras antigas. Sobram a faixa do roteiro, três botões de mapa
  numa coluna à direita (centrar, desfazer, recomeçar), a base do mapa em baixo
  à esquerda e o rodapé com os números, o botão «Marcar canto N» e «Gravar»
  (este só aparece com 3 cantos). `ResizeObserver` + `map.resize()` mantêm o
  desenho e a atribuição no sítio quando o rodapé muda de altura.
- **Abrir um contorno gravado**: a vista abre sobre o centro do contorno
  existente, não sobre o GPS, para o auditor corrigir cantos onde eles estão.
- **Marcar e avançar**: um só botão grande «Marcar canto N» fica no rodapé
  (os dois botões de GPS repetidos foram removidos). O toque grava a posição
  do pino, vibra, avança o roteiro para o canto N+1 e recentra o mapa no
  operador. Com precisão fraca o botão fica âmbar e avisa; o auditor pode
  esperar ou ajustar o pino. A gravação continua bloqueada sem leitura e sem
  toque no mapa.
- **Ajustar o pino**: tocar no mapa coloca o pino nesse ponto (passa a ponto de
  mapa, sem precisão de sensor); arrastar o pino ou qualquer canto numerado
  corrige a posição. Um canto arrastado passa a `origem: 'mapa'`. O botão
  «Voltar ao GPS» repõe o pino na leitura do sensor e o ponto real fica
  visível enquanto o pino está à mão.
- **Linha-guia e distâncias**: uma linha tracejada liga o último canto ao pino,
  e o rodapé mostra a distância ao canto anterior e ao canto 1 (avisa quando o
  pino está a menos de 1 m da porta, onde o desenho fecha).
- **Leitura ao vivo**: uma leitura acima de `PRECISAO_DE_DESCARTE_M` (150 m,
  `GPS_ACCURACY.DISCARD`) é lixo e não desenha o pino. Não é a precisão que se
  aceita num canto: dentro de um armazém o sensor fica entre 60 e 150 m. O
  canto que serve sem aviso é até `PRECISAO_MAXIMA_DO_CANTO_M` (25 m, banda
  `GPS_QUALITY.MEDIA`); acima disso o nível é `fraca` e o ecrã pede para
  aguardar o sinal ou ajustar no mapa, mas o canto pode ser marcado.
- **Cantos que cruzam paredes**: o ecrã avisa «OS CANTOS CRUZAM AS PAREDES» e
  pede para desfazer o último canto e seguir o roteiro.
- **Aviso de precisão acima de metade do menor lado**: quando um canto lido com
  GPS tem precisão maior do que metade do menor lado do contorno (arestas entre
  cantos seguidos, com a aresta de fecho), o ecrã avisa e pede para repetir a
  leitura ou ajustar o pino sobre o satélite. O aviso não bloqueia a gravação. O
  cálculo vive em `menorLadoDoContornoM` e
  `cantosComPrecisaoAcimaDeMetadeDoMenorLado`; o nível da leitura vive em
  `nivelDaPrecisaoDoCanto` (`utils/contornoDoEndereco.ts`).

### 3.13 Porta única do GPS e um só `watchPosition`

- **Um só rastreio contínuo**: `gpsUtils` é o dono do único `watchPosition`
  do app. `startAutonomousTracking` (ecrãs de conferência) e
  `subscribeGpsLocation` (guarda de conformidade, contrato de trabalho)
  partilham a mesma escuta; ela para quando não há pedido do App nem
  assinantes. O watch continua com `enableHighAccuracy: false`, `maximumAge: 0`
  e passa pelo filtro anti-jitter.
- **Assinantes**: `subscribeGpsLocation(assinante)` recebe cada leitura aceite
  (`GpsLocation`, com `accuracy`) e devolve a função de cancelar a assinatura.
- **Guarda de conformidade** (`GPSComplianceGuard`): já não abre
  `watchPosition` próprio; assina o rastreio único e entrega as leituras ao
  `DecisorDePerimetro`.
- **Contrato de trabalho** (`WorkContextSelector`): pede uma leitura fresca
  com `getCurrentLocation(true, { permitirMemoria: false })` e assina o
  rastreio único para a posição continuar a atualizar. Sem geolocalização, o
  cartão mostra «SEM SINAL GPS».
- **Endereço automático** (`Inventory`, `AssetDetail`): usa
  `getCurrentLocation(true)`; sem leitura válida avisa «Sem sinal de GPS.» e
  não chama o serviço de endereço.
- Nenhum componente chama `navigator.geolocation` diretamente. Testes:
  `portaUnicaGps.test.ts`, `workContextGeofence.test.tsx`.

---

## 4. Regras para novas rotinas (obrigatórias)

1. **Nunca** gere coordenada com `Math.random()`, "âncora + desvio" nem média de
   pontos sem leitura. A média só é permitida sobre leituras reais do sensor
   (`getAveragedLocation`), com recusa das leituras fracas. Sem leitura, o
   resultado é `null` e a UI mostra *sem sinal*.
2. Valide com `isValidCoordinate` / `hasMapCoords` **antes** de gravar, plotar ou
   agregar.
3. Grave sempre o trio `_gps_accuracy`, `_gps_source`, `_gps_at` junto das
   coordenadas — sem isso não há como provar a qualidade do ponto depois.
4. Em `watchPosition`, passe a leitura por `GpsJitterFilter` e use a **última
   aceita**, não a bruta.
5. Consumo no mapa: filtrar por `_conferido` + `hasMapCoords` + piso/origem/local.
   Agregações (densidade, valor por área, convex hull) usam a mesma base filtrada.
6. Testes: qualquer mudança de critério espacial precisa de caso em
   `src/__tests__/gpsCore.test.ts`.

---

## 5. Evolução sugerida (reestruturação)

1. **Persistir a qualidade na nuvem (feito).** `assets` recebe agora
   `gps_accuracy`, `gps_source` e `gps_at`, aplicados por
   `scripts/assets-gps-qualidade.sql`. Sem `default`: linhas antigas ficam sem
   proveniência até uma nova leitura as atualizar.

   ```sql
   alter table assets
     add column if not exists gps_accuracy numeric(8,2),
     add column if not exists gps_source   text,
     add column if not exists gps_at       timestamptz;
   create index if not exists assets_gps_idx
     on assets (tenantid, filial) where gps_accuracy is not null;
   ```

2. **Um único carimbo de posição.** Consolidar `latitude`/`longitude` e
   `gps_lat`/`gps_lng` num par canônico; o legado vira leitura temporária.
3. **Âncora versionada.** Guardar `anchor_history` (quem fixou, quando, precisão
   e motivo) — a âncora muda de lugar e hoje não há rastro da mudança.
4. **Mapa de calor como consulta, não varredura.** Para bases grandes, agregar
   por célula (grade de ~20 m) no servidor e trafegar só as células; o app já usa
   binning local, que é o caminho certo.
5. **Anti-fraude de posição** (junto da Malha de Auditoria de Campo): comparar a
   leitura com a âncora e com o histórico do aparelho; bloquear salto impossível
   também na gravação, não só no filtro de tela.

---

## 6. O que **não** foi testado

- Sensor real em aparelho Android: os limites (50/150 m) são conservadores, mas
  precisam de validação em campo.
- `watchPosition` em `@capacitor/geolocation` com `maximumAge: 60000`: o
  comportamento exato difere do navegador e deve ser confirmado no APK.
- Mapa de calor com base grande (12.636 ativos) após o novo filtro: verificar se algum ativo legítimo foi excluído por falta de `_gps_accuracy`.
- Reinstalação real num segundo aparelho contra o Supabase de produção: o
  percurso sem rede → reconexão → outro aparelho está coberto por teste com
  nuvem simulada (`ancoraEntreDispositivos`); a prova manual numa segunda
  instalação (ou APK) continua por fazer.
