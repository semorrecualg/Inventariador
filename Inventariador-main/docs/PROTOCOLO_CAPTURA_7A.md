# Protocolo da captura 7a — a temperatura da bateria contra o estado térmico

> **Para quê:** a regra térmica bloqueia as leituras acima de 48 °C, mas esse
> número foi escolhido antes de haver medição. A ponte `window.ThermalModule`
> (casco em `android-overlay/MainActivity.java`) passou a devolver a temperatura
> **da bateria** e o `thermalStatus` do sistema, e é com dados de campo que o
> limiar se afina. Este documento fixa **antes de ir a campo** o que se recolhe,
> o que se descarta e **qual é a regra** que transforma as amostras num número —
> para o limiar não ser escolhido depois de ver os dados, à medida do que
> aparece.
>
> **O que este protocolo não decide:** o degrau de fps (captura 7b), que sai da
> mediana do orçamento térmico (`src/utils/thermalBudget.ts`), não desta captura.
> Também não decide se a bateria é um bom proxy da junção do SoC — isso é uma
> limitação conhecida do sensor, não uma coisa que estas amostras provem.

---

## 1. Antes de sair

| Item | Exigência |
|---|---|
| Aparelho | **um só modelo**, o do campo. Amostras de modelos diferentes não se misturam: o ponto de throttling é do aparelho |
| APK | o da artifact `gbr-kardek-apk` do run que inclui a ponte (o cabeçalho mostra `GBR V3.1.0` ou superior com a ponte) |
| Ponte a responder | a faixa de telemetria **não** pode mostrar «(simulada)» — o app só marca `source: 'device'` quando a ponte devolveu a temperatura da bateria. Se mostrar, o sensor não respondeu e a sessão é inválida |
| Bateria | entre **50 % e 100 %**, e **fora do carregador** durante toda a sessão |
| Lanterna | **desligada** (aquece à parte) |
| Início frio | telemóvel em repouso ≥ 30 min antes da primeira sessão (sem bolso, sem carga, sem uso) |
| Ambiente | anotar onde corre (armazém, sala, rua) e se está quente/frio. Duas sessões em sítios diferentes são **sessões diferentes** |
| Capa | a mesma em todas as sessões; se mudar, anotar |

## 2. Que sessões correr

Mínimo **3 sessões válidas**, de preferência em 2 dias (dá rampas com pontos de
partida distintos):

| Sessão | Como começar | Até onde ir |
|---|---|---|
| **S1 — frio** | telemóvel em repouso, primeira sessão do dia | leitura contínua até ao bloqueio dos 48 °C, ou até 20 min sem bloqueio |
| **S2 — quente** | a seguir à S1, **sem arrefecer** (nem bolso, nem AC) | idem |
| **S3 — recuperação** | depois de arrefecer (≥ 15 min e abaixo de 36 °C) | idem |
| **S4 — ambiente quente** (opcional, mas o mais informativo) | armazém/sala quente, telemóvel já ambientado | idem |

Regras da sessão: leitor aberto e a ler de forma contínua (não é preciso acertar
em etiquetas, o que aquece é a câmara a correr); não abrir outras apps; não
carregar; não pousar o telemóvel numa superfície quente nem ao sol direto.

## 3. Que campos registar

Uma linha por amostra. **Temperatura sempre em °C com 1 decimal.**

| Campo | Como se obtém |
|---|---|
| `sessao` | `S1`, `S2`, … |
| `data_hora` | hora local, `AAAA-MM-DD HH:MM` |
| `modelo` | modelo + versão do Android (ex.: `SM-A546E · Android 14`) |
| `versao_app` | o que está no cabeçalho (`GBR V3.1.0`) |
| `momento` | `inicio` · `meio` · `lento` · `bloqueio` · `arrefece` (ver § 5) |
| `temp_c` | a temperatura que a ponte devolve — `EXTRA_TEMPERATURE ÷ 10` (décimos de °C) |
| `thermal_status` | `none` · `light` · `moderate` · `severe` · `critical` (ou `—` quando não há portátil, ver § 4) |
| `battery_pct` | % de bateria da faixa |
| `carregando` | `sim` / `não` |
| `lanterna` | `on` / `off` |
| `leitor` | `aberto` · `standby` · `bloqueado` |
| `orcamento` | a linha «Leitor até 48 °C» do painel, com o `n` (ex.: `12,4 min (n=1)`) |
| `nota` | o que se viu/ouviu: «frames a falhar», «leitura a demorar», «normal» |

Cadência: **≥ 8 amostras por sessão** — uma ao abrir, depois de 2 em 2–3 min, e
**sempre** nas transições (ficou mais lento, bloqueou, começou a arrefecer). No
momento «lento» regista-se **na hora**, não no fim: a temperatura já subiu mais
quando a sessão acaba.

## 4. Como ler cada valor (e onde está)

- **Temperatura e bateria:** faixa do cabeçalho do inventário —
  `TELEMETRIA: 35 °C | BAT: 98%`. É o mesmo número da ponte, arredondado na UI;
  se precisares do decimal, lê a ponte (ponto seguinte).
- **`thermalStatus`:** a faixa de telemetria (a do *bypass* de homologação)
  mostra-o a seguir à bateria — `Térmico: light` — por isso a 7a já **não precisa
  de portátil em campo**. Quando a ponte não o devolve, a faixa mostra `—` (é
  dado, não é `none`); nesse caso o cruzamento apoia-se só no momento `lento`.
  O portátil com `chrome://inspect` fica como verificação de recurso (temperatura
  com decimal e o JSON cru):
  `chrome://inspect` → a WebView do app → consola →
  `window.ThermalModule.getDeviceMetrics()` devolve
  `{"temp":35.2,"battery":98,"source":"battery","thermalStatus":"none"}`.
  A ponte responde `source: "battery"` quando leu o sensor e
  `source: "unavailable"` quando não leu (**nunca** `device` — é o que está em
  `android-overlay/MainActivity.java`); quem normaliza `battery` para
  `source: "device"` é o app, em `src/services/telemetryService.ts`. No registo,
  `battery` e `device` são a mesma medição — só `unavailable` se descarta (D1).
  Sem a faixa (por exemplo, *bypass* inativo), a coluna fica `—` e o cruzamento
  apoia-se só no momento `lento` (marcado à mão) — nesse caso valem as
  exigências duplas do § 7.
- **Orçamento térmico:** Gestor de Base → «Diagnóstico de Leitura (Scanner)» →
  linha «Leitor até 48 °C: …», e o botão «COPIAR DIAGNÓSTICO» para levar o bloco
  de texto (`thermal { samples, median }`).
- **Nunca inventar:** valor em falta é `—`. Um `—` é dado; um número estimado
  contamina a escolha do limiar.

## 5. Os cinco momentos

| `momento` | Quando |
|---|---|
| `inicio` | leitor acabado de abrir, telemóvel em repouso |
| `meio` | a meio da sessão, sem nada de anormal |
| `lento` | **primeiro instante** em que a leitura/ecrã parece mais lento (frames a falhar, leitura a demorar). É a evidência mais valiosa: é o throttling que o operador sente |
| `bloqueio` | o cartão «Resfriamento Necessário» apareceu (48 °C) |
| `arrefece` | depois do bloqueio, leitor parado ou a arrefecer, até voltar ao normal |

## 6. Como descartar amostras não plausíveis

Descarta-se **a amostra**, não a sessão — exceto quando a regra diz «sessão».

| # | Situação | Ação |
|---|---|---|
| D1 | `source` = `unavailable` (o sensor não leu) ou `simulated` (preview). A ponte devolve `battery` quando mediu — é medição **válida**, o app é que a marca como `device` | descartar a amostra |
| D2 | `temp` ausente, ≤ 0 °C ou ≥ 120 °C | descartar (é lixo da ponte ou sensor avariado) |
| D3 | falta modelo, momento ou hora | descartar (transcrição incompleta: não se sabe o que é) |
| D4 | `carregando = sim` | descartar do cruzamento — a carga aquece a bateria sem throttling do sistema; serve só de contexto |
| D5 | `lanterna = on` | descartar do cruzamento — o LED aquece à parte |
| D6 | primeira amostra da sessão já acima de 48 °C (abriu já bloqueado) | **sessão sem rampa**: fora do cruzamento (não há aquecimento a medir) |
| D7 | a mesma temperatura em ≥ 6 amostras seguidas (≥ 30 s) enquanto a bateria varia ou o estado sobe | sensor preso: descartar a série |
| D8 | salto > 8 °C entre amostras consecutivas com ≤ 10 s de intervalo | descartar a amostra (glitch) |
| D9 | `thermalStatus` ausente ou fora do enum (`none`…`shutdown`) | a amostra **conta para a curva de temperatura**, mas **não** para o `T_onset` |
| D10 | mais de 20 % das amostras da sessão com `unavailable` | **sessão inválida** (sensor instável) |
| D11 | duas amostras com < 5 s de diferença | guardar a primeira (5 s é o período do poller) |
| D12 | amostras com `momento = arrefece` | fora do `T_onset` (são a descida); usam-se para a histerese, § 7 |

Amostra descartada não se apaga do caderno: fica marcada com o código (`D4`,
`D8`, …) e o motivo, para a decisão poder ser auditada.

## 7. O cruzamento: onde está o ponto P

Por **sessão válida** (depois do § 6):

1. **`T_onset`** — temperatura da **primeira** amostra cujo `thermalStatus`
   deixou de ser `none` (a rampa tem de começar em `none`; se a sessão abre já em
   `light`, não há onset e fica `—`).
2. **`T_lento`** — temperatura da primeira amostra marcada `lento`.
3. **`P_sessao`** = o **menor** dos que existirem. O primeiro sinal a chegar é o
   que manda: o limiar tem de estar abaixo do primeiro, não do segundo.
4. **`P`** = o **menor `P_sessao`** entre todas as sessões válidas. É
   deliberadamente conservador: um caso que começa a throttlar cedo é um caso
   real, e o custo de bloquear cedo é uma pausa; o custo de bloquear tarde é
   perder leituras a meio do inventário.
5. Reportar também a **mediana** e a **amplitude** dos `P_sessao`: amplitude
   acima de 5 °C quer dizer que o ponto depende do ambiente, e aí o menor é
   mesmo o que interessa.

## 8. A regra do limiar com margem

```
BLOCK   = floor(P − 4)          # 3 °C de folga de disparo + 1 °C de ruído
UNBLOCK = BLOCK − 3             # histerese, igual ao par atual 48/45
```

- **Margem de 4 °C:** o poller lê de 5 em 5 s, a UI arredonda e a bateria sobe
  depressa numa rampa — 3 °C de folga impedem que o bloqueio chegue *depois* do
  primeiro sinal, e 1 °C cobre o arredondamento (o sensor dá décimos, o registo
  dá 1 decimal, a UI mostra inteiros).
- **Teto 48 °C:** se `P − 4 > 48`, o limiar **não sobe** — mantém-se 48 e
  registra-se «o aparelho tolera mais do que o limiar atual». Subir o limite não
  ganha nada em segurança e ainda não está provado que o leitor não perde
  leituras entre 48 °C e P.
- **Piso 40 °C:** abaixo disso, não é o aparelho a throttlar — é capa, sol,
  carregamento ou sensor. Não se desce o limiar: revê-se as amostras (D4, D5) e
  recolhe-se de novo.
- **Histerese de 3 °C:** confirma-se nas amostras `arrefece` que o estado volta a
  `none` acima de `UNBLOCK`; se ainda estiver em `light` a `UNBLOCK`, a histerese
  é curta e alarga-se (o bloqueio a oscilar a cada poll é pior do que bloquear
  cedo).
- O valor aplica-se em `src/hooks/useThermalBudget.ts` (`THERMAL_BLOCK_C` /
  `THERMAL_UNBLOCK_C`) e o par muda **junto** — nunca um sem o outro.

**Evidência mínima para mexer no código:**

| Evidência | Mínimo |
|---|---|
| `P` definido (onset **ou** `lento`) | ≥ 3 sessões válidas, com `P` em ≥ 2 |
| `P` só por `lento` (sem `thermalStatus`, coluna `—`) | ≥ 2 sessões com `P` a ± 1 °C |
| Sem qualquer sinal de throttling | **não mexer**: mantém-se 48/45 e repete-se em ambiente quente (S4) |

Sem esse mínimo, a saída da captura é «7a sem evidência de throttling» e o
limiar fica como está. Um limiar novo com uma sessão só é uma impressão, não uma
medição.

## 9. Exemplo de cálculo (ilustrativo — números inventados)

| Sessão | `T_onset` | `T_lento` | `P_sessao` |
|---|---|---|---|
| S1 | 47,9 °C (`light`) | — | 47,9 |
| S2 | 46,8 °C (`light`) | 48,3 °C | 46,8 |
| S3 | — | — | — (não throttlou) |

`P = 46,8` → `BLOCK = floor(46,8 − 4) = 42` → `UNBLOCK = 39`.

Só se aplica porque há 3 sessões válidas e `P` em 2 delas. A S3 não contar não é
falha: uma sessão que não throttla diz que o limiar atual não é absurdo, mas não
diz onde é o ponto.

## 10. O que fica escrito quando o limiar mudar

No `CHANGELOG.md`, na mesma alteração que muda as constantes:

- o valor escolhido (`BLOCK` / `UNBLOCK`) e o `P` que o justificou;
- a margem aplicada e a regra do § 8 (para se saber que não foi arbitrário);
- o **modelo** do aparelho, a data e o ambiente das sessões;
- que o sensor é a **bateria** (`EXTRA_TEMPERATURE`), não a junção do SoC;
- quantas sessões válidas e quantas amostras descartadas, com os códigos.

## 11. Folha de recolha

```
Sessão: S1   Data: ____-__-__   Modelo: ______________  Android: ____
App: GBR V3.1.0   Ambiente: ____________   Capa: sim/não   Início frio: sim/não

| hora  | momento  | temp °C | thermalStatus | bat % | carreg. | lantern. | leitor    | orçamento | nota |
|-------|----------|---------|---------------|-------|---------|----------|-----------|-----------|------|
| 09:12 | inicio   |         |               |       | não     | off      | aberto    |           |      |
| 09:15 | meio     |         |               |       | não     | off      | aberto    |           |      |
| 09:18 | lento    |         |               |       | não     | off      | aberto    |           |      |
| 09:21 | bloqueio |         |               |       | não     | off      | bloqueado |           |      |
| 09:26 | arrefece |         |               |       | não     | off      | standby   |           |      |

Descartes: D__ (motivo) · D__ (motivo)
```

Com esta folha preenchida, o cruzamento do § 7 e a regra do § 8 dão o número — e
o número só entra no código com a evidência do § 8.
