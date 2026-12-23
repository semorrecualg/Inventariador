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

## 4. Depois da correção

Repetir a mesma folha, no mesmo aparelho e nas mesmas três condições. A
diferença entre as duas folhas é o que a correção valeu.

Metas da agenda (alvo, não promessa):

- leitura mais lenta abaixo de **500 ms**;
- **zero** plaquetas erradas em 60 leituras;
- leitor pronto abaixo de **1,5 s**;
- **zero** leituras fora da caixa azul aceites.

## 5. O que esta etapa não muda

Nada do comportamento do leitor. Só contadores em memória — sem storage, sem
rede, sem texto do código lido guardado. Os números desaparecem quando a app
fecha, como o resto do diagnóstico.
