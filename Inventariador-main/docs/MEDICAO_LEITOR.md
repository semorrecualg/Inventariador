# Medição do leitor de códigos — folha de registo

> Etapa 1 da correção do leitor: **medir antes de mexer**. Nenhuma mudança ao
> leitor acontece antes desta folha ter números.
>
> Onde ver: **Gestor de Base → Diagnóstico de Leitura (Scanner)**. Os mesmos
> números saem em **COPIAR DIAGNÓSTICO**.

---

## 1. O que o painel conta agora

| Número | O que responde | De onde vem |
|---|---|---|
| Arranque até à 1.ª leitura | quanto tempo o operador espera pela primeira plaqueta | `markReaderOpened` / `recordStartToFirstRead`; **uma amostra por abertura do leitor** |
| Mediana e P95 até ler | quanto tempo passa entre o primeiro quadro legível e a leitura | leitor web (recorte do ZXing); o leitor nativo ainda não tem este número |
| Confirmação após descodificar | quanto tempo passa entre a leitura e a base aceitar | as duas leitoras, com as fases leitura/gravação/auditoria/callback |
| Leituras gravadas · recusadas pela base | o desfecho real da gravação | `recordReadingSaved` / `recordReadingRefused` |
| Tempo de gravação | quanto a chamada à base leva, gravada ou recusada | `recordSaveLatency` (etapa 4); mediana de até 30 amostras; leitura sem gravação (`void`) não conta |
| Tentativas por motivo | sem recorte, região pequena, não descodificou, lido e não gravado | ring das últimas 30 tentativas da sessão |
| Caixa azul: aceites · fora · sem geometria | se a caixa está a filtrar leituras | contador da etapa 2 (leitor nativo) |
| Geometria da caixa | onde estava a caixa e onde caiu o centro do último código | última leitura julgada pela caixa |
| Rearmes por falta de recorte | se a câmara foi rearmada e se isso resolveu | limiar de 3 s |
| Arranque da câmara | retomadas automáticas e toques em «Tentar Novamente» | capturas 5 e 9 |
| Leitor até 48 °C | quando o aparelho aquece demasiado | orçamento térmico |

O **P95** é a leitura quase mais lenta da sessão. Com 20 amostras é a segunda
pior. A mediana esconde as leituras más: é o P95 que compara com a meta de
500 ms.

Um número **não se mede** hoje, e o painel di-lo por palavras para ninguém o
procurar nem o ler como zero: **votos por leitura** — o plugin ML Kit não expõe
quantos votos usou.

O **tempo de gravação** (etapa 4) é a duração da chamada do leitor à base: entra
na conta a leitura gravada e a recusada. Uma leitura sem gravação (`onScan`
devolve `void`) **não** conta: nada foi gravado nem recusado, e misturá-la
diluía a mediana. É este número que diz se o aviso «a gravar…» aparece sempre
ou só nos casos lentos.

As **leituras fora da caixa azul** deixaram de ser uma promessa: desde a etapa 2
o leitor nativo só entrega o código cujo centro cai na caixa, e conta os que
recusa. O leitor web continua a filtrar pelo recorte do `qrbox` e não alimenta
este contador.

## 2. Regras da medição

- Escrever sempre **o aparelho** (marca e modelo) e a **versão do app**. Sem
  isso, dois números iguais não se podem comparar.
- Não medir no emulador e tratar como verdade.
- **Uma sessão = 20 leituras seguidas** com o mesmo modo (barras ou QR) e a
  mesma luz. No fim, tirar `COPIAR DIAGNÓSTICO` e guardar o texto.
- Três sessões no mesmo dia: uma de perto, uma de longe (1 a 2 m), uma com a
  etiqueta inclinada.
- «Limpar» no painel antes de cada sessão. O arranque do inventário também
  repõe os contadores.

## 3. Folha de registo — antes da correção

| Campo | Sessão 1 | Sessão 2 | Sessão 3 |
|---|---|---|---|
| Data | por medir | por medir | por medir |
| Aparelho | por medir | por medir | por medir |
| Versão do app | por medir | por medir | por medir |
| Modo (barras/QR) | por medir | por medir | por medir |
| Distância | por medir | por medir | por medir |
| Leitura mais lenta (P95, ms) | por medir | por medir | por medir |
| Arranque até à 1.ª leitura (ms) | por medir | por medir | por medir |
| Mediana até ler (ms) | por medir | por medir | por medir |
| Confirmação após descodificar (ms) | por medir | por medir | por medir |
| Gravadas | por medir | por medir | por medir |
| Recusadas pela base | por medir | por medir | por medir |
| Tempo de gravação (mediana, ms) | por medir | por medir | por medir |
| Leituras fora da caixa (ignoradas) | por medir | por medir | por medir |
| Plaquetas **erradas** gravadas | por medir | por medir | por medir |
| Temperatura ao fim da sessão | por medir | por medir | por medir |

«Plaqueta errada» é a contagem que manda: um código que entrou na base e não era
o que o operador apontava. Sem ela, os outros números só descrevem velocidade.

## 4. Depois da correção — APK com 2 votos

Repetir a mesma folha, no mesmo aparelho e nas mesmas três condições. A
diferença entre as duas folhas é o que a correção valeu.

### 4.1 Preparar o APK e o aparelho (uma vez)

1. Abrir o run [51490936791](https://github.com/semorrecualg/Inventariador/actions/runs/51490936791)
   em **Actions** e descarregar o artefacto `gbr-kardek-apk`. É o APK com o patch
dos votos (limite 2), gerado em `main` @ `8c7459d`.
2. No passo **«Verificar APK e publicar SHA-256»** do run, copiar o valor do
   SHA-256. Anotá-lo na folha.
3. Instalar o APK no aparelho, por cima da versão anterior.
4. Abrir a app e entrar com a conta de teste.
5. Sincronizar e escolher a filial, a campanha ativa e a **área**. Sem área o
   botão do leitor fica desativado.
6. Em **Ajustes de campo**, confirmar: **Auto-Conferência** LIGADA, **Economia
de bateria** DESLIGADA, lanterna desligada.
7. Em **Gestor de Base → Diagnóstico de Leitura (Scanner)**, confirmar que o
   **leitor nativo (ML Kit)** está LIGADO.
8. Preparar **20 etiquetas pendentes e distintas**, na mesma filial e área, e
   numerá-las de 1 a 20 com fita antes de começar. As sessões gravam na base:
   usar filial/campanha de teste ou ativos reservados para o teste.

### 4.2 Como correr cada uma das três sessões

Um dia, três sessões de 20 leituras, nesta ordem. Modo **Barras** nas três.

| Sessão | Condição | Como apontar |
|---|---|---|
| 1 | Perto | 20 a 30 cm da etiqueta, etiqueta de frente |
| 2 | Longe | 1 a 2 m da etiqueta, mesma luz |
| 3 | Inclinada | 20 a 30 cm, etiqueta inclinada (30° a 45°) |

Em cada sessão:

1. Em **Gestor de Base → Diagnóstico de Leitura (Scanner)**, tocar em **LIMPAR**.
2. Voltar ao **Inventário** e estar atento: entrar no Inventário reinicia os
   contadores, por isso este passo é o que conta como início da sessão.
3. Anotar a hora e a temperatura do cabeçalho.
4. Abrir o leitor no botão da câmara e **não fechar o leitor** até às 20
   leituras. Não tocar em zoom nem na lanterna.
5. Apontar a etiqueta **1** e esperar por «Lido!». Anotar o valor **«Arranque
   até à 1.ª leitura»** que o painel mostrar depois.
6. Ler as etiquetas pela ordem **1 a 20**, uma a uma. Depois de cada «Lido!»,
   confirmar na faixa que o código gravado é o da etiqueta apontada. Se o código
   for outro, marcar **«errada»** na lista.
7. Se uma etiqueta sair como «recusada pela base» ou «já conferida», marcar na
   lista e avançar para a seguinte. Não repetir a leitura dentro da sessão.
8. Depois da etiqueta **20**: fechar o leitor e ir **direto** ao Gestor de Base →
   Diagnóstico de Leitura. Não voltar a entrar no Inventário antes disto, porque
   a sessão recomeça.
9. Tocar em **ATUALIZAR** e ler o painel: P95, mediana até ler, confirmação após
   descodificar, gravadas, recusadas, tempo de gravação, leituras fora da caixa,
   temperatura.
10. Tocar em **COPIAR DIAGNÓSTICO** e guardar o texto na secção 4.5.
11. Antes da sessão seguinte, repetir o passo 1 (LIMPAR) e escolher a condição
    da tabela.

**Plaqueta errada** é a única contagem que depende do operador: um código que
entrou na base e não era o que estava apontado. Marcar a etiqueta na lista de
cada sessão.

### 4.3 Folha de registo — depois da correção

APK: `gbr-kardek-apk` do run 51490936791 (`main` @ `8c7459d`). Preencher só
com o que o painel e o aparelho mostrarem.

| Campo | Sessão 1 | Sessão 2 | Sessão 3 |
|---|---|---|---|
| Data | | | |
| Hora de início | | | |
| Aparelho (marca e modelo) | | | |
| Versão do app (cabeçalho `GBR V…`) | | | |
| Nome do ficheiro do APK | | | |
| SHA-256 do APK | | | |
| Modo (barras/QR) | | | |
| Condição (perto / longe / inclinada) | | | |
| Distância | | | |
| Leitura mais lenta (P95, ms) | | | |
| Arranque até à 1.ª leitura (ms) | | | |
| Mediana até ler (ms) | | | |
| Confirmação após descodificar (ms) | | | |
| Gravadas | | | |
| Recusadas pela base | | | |
| Tempo de gravação (mediana, ms) | | | |
| Leituras fora da caixa (ignoradas) | | | |
| Plaquetas **erradas** gravadas | | | |
| Temperatura ao fim da sessão | | | |
| Observações | | | |

### 4.4 Lista de etiquetas por sessão

Preencher durante a sessão: marcar **G** (gravada), **R** (recusada ou já
conferida) ou **E** (errada, gravou outro código) em cada etiqueta.

| Etiqueta | Sessão 1 | Sessão 2 | Sessão 3 |
|---|---|---|---|
| 1 | | | |
| 2 | | | |
| 3 | | | |
| 4 | | | |
| 5 | | | |
| 6 | | | |
| 7 | | | |
| 8 | | | |
| 9 | | | |
| 10 | | | |
| 11 | | | |
| 12 | | | |
| 13 | | | |
| 14 | | | |
| 15 | | | |
| 16 | | | |
| 17 | | | |
| 18 | | | |
| 19 | | | |
| 20 | | | |

### 4.5 Diagnóstico copiado

Colar aqui o texto de **COPIAR DIAGNÓSTICO** de cada sessão.

**Sessão 1:**

```
(colar aqui)
```

**Sessão 2:**

```
(colar aqui)
```

**Sessão 3:**

```
(colar aqui)
```

### 4.6 Metas da agenda

(alvo, não promessa)

- leitura mais lenta abaixo de **500 ms**;
- **zero** plaquetas erradas em 60 leituras;
- leitor pronto abaixo de **1,5 s**;
- **zero** leituras fora da caixa azul aceites.

## 5. O que esta etapa não muda

Nada do comportamento do leitor. Só contadores em memória — sem storage, sem
rede, sem texto do código lido guardado. Os números desaparecem quando a app
fecha, como o resto do diagnóstico.
