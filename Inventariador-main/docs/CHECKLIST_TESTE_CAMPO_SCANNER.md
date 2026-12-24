# Checklist fixo — teste de campo do leitor e do bloqueio térmico (APK)

> **Para que serve:** validar no aparelho o que mudou no PR #398 (merge
> `ff3e6d8`) e confirmar que o bloqueio térmico de 48 °C / 45 °C continua
> correto. É uma lista fixa: faz-se pela ordem indicada, cada item tem um
> critério de aceitação e o resultado fica registado no fim.
>
> **O que não cobre:** leitura nativa ML Kit (fase seguinte), formato de dados,
> sincronização na nuvem, e o standby próprio do leitor aos 180 s (60 s com
> «Economia de bateria»). O standby de 30 s é que foi removido e é testado no
> SC-05.
>
> Guia de instalação do APK: [GUIA_APK.md](GUIA_APK.md).
> Protocolo detalhado de medição térmica: [PROTOCOLO_CAPTURA_7A.md](PROTOCOLO_CAPTURA_7A.md).

---

## 0. Identificação da execução

Preencher antes de começar.

| Campo | Valor |
|---|---|
| Data e hora de início | |
| Data e hora de fim | |
| Modelo do aparelho | |
| Versão do Android | |
| Versão mostrada no cabeçalho da app (`GBR V…`) | |
| APK — nome do ficheiro | |
| APK — SHA-256 (do run que gerou o APK) | |
| APK contém o merge `ff3e6d8` (PR #398)? (sim/não) | |
| Filial / campanha / área usada no teste | |
| Auditor (nome) | |
| Bateria no início / fim (%) | |
| Carregador ligado? (sim/não — deve ser não no teste térmico) | |
| Lanterna (deve ficar desligada) | |
| Ambiente (sala, armazém, rua; quente/frio) | |
| Outros testes/apps abertos? | |

### 0.1 Aviso sobre os dados

Os testes **gravam conferências** na base local. Use uma filial/campanha de
teste ou ativos reservados para o teste. As novas gravações ficam pendentes de
sincronização como habitualmente. Ativos `BAIXADO` não devem ser usados neste
teste.

### 0.2 Etiquetas de teste

| Código | O que é | Estado inicial | Uso |
|---|---|---|---|
| **A** | Ativo pendente normal, na campanha ativa, na filial e área escolhidas | Por conferir | SC-01 a SC-08, SC-11 |
| **B** | Outro ativo pendente normal, na mesma filial e área, etiqueta diferente de A | Por conferir | SC-01, SC-06, SC-07 |
| **C** | Ativo já conferido na campanha ativa, na mesma filial | CONFERIDO | SC-03, SC-04 |
| **X** | Etiqueta que **não existe** na filial de trabalho (de preferência existe noutra filial, para o passo opcional da ficha) | Ausente na filial | SC-07 |
| **D / E** | (Se existirem) dois ativos pendentes com a **mesma etiqueta** na filial de trabalho | Por conferir | SC-08 |
| **Q** | (Se existirem) etiqueta em QR Code de um ativo pendente | Por conferir | SC-09 |

Marcar as etiquetas físicas A, B, C, X, D/E e Q antes de abrir a app.

### 0.3 Preparação da app

1. Instalar o APK e entrar com a conta de teste.
2. Sincronizar e escolher a filial de contrato, a campanha ativa e a **área**
   (área é obrigatória; sem área o botão do leitor fica desativado).
3. Abrir **Ajustes de campo** e confirmar:
   - **Auto-Conferência** LIGADA;
   - **Economia de bateria** DESLIGADA;
   - lanterna desligada.
4. Som e vibração do aparelho ligados. O modo de retorno do leitor deve incluir
   som e vibração (por exemplo, «Ambos»), quando existir essa opção.
5. Anotar o contador **Conferidos X/Y** da área antes de cada teste que grava.
6. Para o teste de zoom padrão (SC-09): usar **instalação limpa** ou limpar os
   dados da app antes de abrir o leitor pela primeira vez. A preferência de zoom
   fica guardada no aparelho (`gbr_scanner_zoom`); se o aparelho já usou uma
   versão anterior, pode ter 1.5x guardado. Limpar dados apaga a base local:
   voltar a entrar e sincronizar antes do teste.

### 0.4 Como ler o diagnóstico (usado em SC-11, SC-12 e TH-03)

O painel fica em **Gestor de Base → «Diagnóstico de Leitura (Scanner)»**.
Botões: **ATUALIZAR**, **LIMPAR**, **COPIAR DIAGNÓSTICO**.

> O diagnóstico é da sessão e vive em memória. **Ao reentrar no Inventário a
> sessão recomeça.** Depois de terminar uma sessão de leitor, ir ao Gestor de
> Base e ler o painel **antes** de voltar ao Inventário.

---

## 1. Critério de aprovação

- **PASS:** o comportamento observado cumpre o critério de aceitação.
- **FAIL:** o comportamento diverge do critério, ou ocorre um dos casos abaixo.
- **N/A:** só quando o item não se aplica ao aparelho/base, **com motivo
  escrito**. Um item obrigatório não pode ficar em branco.

**Reprova na hora (FAIL):**

- «Lido!», som ou vibração sem gravação confirmada.
- Duas gravações para a mesma leitura, ou gravação de ativo já conferido.
- Gravação com uma janela aberta ou com o bloqueio térmico ativo.
- O leitor pára sozinho aos ~30 s sem toque.
- Fechar uma janela deixa a câmara em ecrã preto, obriga a fechar/abrir o
  leitor, ou o sensor só volta com «Reiniciar».
- A câmara reinicia em ciclo por falta de recorte (mais de um rearme sem uma
  leitura nova).
- Bloqueio térmico acima de 48 °C não acontece, ou acontece com valor ≤ 48,0 °C;
  libertação com temperatura ≥ 45,0 °C; ou o bloqueio não sai depois de
  arrefecer abaixo de 45,0 °C.
- A app fecha, congela ou perde a leitura já confirmada.

**Aprovação:** todos os itens aplicáveis em PASS, nenhum FAIL, e o diagnóstico
copiado anexado ao registo.

---

## 2. Leitura contínua — PR #398

### SC-01 — Duas etiquetas diferentes em sequência (sem cooldown de 500 ms)

- **Obrigatório:** Sim.
- **Passos:**
  1. Abrir o leitor no ecrã do Inventário (botão da câmara: «Leitor de código
     de barras / QR»). O modo deve ser **Barras** (ecrã mostra «Modo Código de
     Barras»).
  2. Anotar o contador Conferidos.
  3. Apontar para **A** e esperar por «Lido!».
  4. Assim que «Lido!» aparecer, apontar de imediato para **B**, sem esperar,
     sem tocar no ecrã.
- **Aceitação:**
  - A grava e B grava, cada um **uma vez**, com «Lido!» verde, som e vibração.
  - A faixa de confirmação mostra «Ativo Conferido com Sucesso» com a etiqueta
    certa.
  - O contador Conferidos sobe **2** (de X/Y para X+2/Y) e não há segunda
    gravação de nenhum deles.
  - Não é preciso esperar 500 ms entre A e B.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (tempo aproximado entre A e B, contador antes/depois):**

### SC-02 — Mesma etiqueta dentro de 2 s

- **Obrigatório:** Sim.
- **Passos:**
  1. Abrir o leitor e apontar para **A**; esperar por «Lido!».
  2. Afastar e voltar a apontar para **A** dentro de 2 s.
  3. Esperar **mais de 2 s** e apontar outra vez para **A**.
- **Aceitação:**
  - No passo 2 não há segunda gravação, nem novo «Lido!», nem novo som/vibração.
  - No passo 3 aparece o aviso azul **«Já conferido»** com o texto
    «Etiqueta A já foi conferida.» — e **não** «Lido!».
  - O contador Conferidos sobe só **1** no conjunto (o de A na primeira
    leitura); não há segunda gravação nem segundo registo de conferência.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado:**

### SC-03 — Ativo já conferido no mesmo endereço pergunta antes de regravar

- **Obrigatório:** Sim.
- **Passos:**
  1. Confirmar que **C** está CONFERIDO no endereço do inventário e anotar o
     contador Conferidos.
  2. Abrir o leitor e apontar para **C**.
- **Aceitação:**
  - Abre a janela **«Item já Conferido»**, com «Atualizar dados», «Ficha do
    ativo» e «Entendido». Nada é gravado sem toque.
  - **Não** aparece «Lido!»; **não** há som de sucesso nem vibração de sucesso.
  - O contador Conferidos **não muda**; não nasce outro registo de conferência
    para C.
  - Em **«Atualizar dados»**, o registro é gravado de novo e a auditoria local
    ganha um log `RECONFERENCIA`.
  - Em **«Ficha do ativo»**, abre a ficha completa do ativo, sem gravar.
  - Se **C** estiver conferido noutro endereço, mantém-se o aviso «Já conferido»
    e nada é gravado.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado:**

### SC-04 — Aviso durante gravação em curso

- **Obrigatório:** Não (ítem condicional). Marcar N/A se não for observado.
- **Passos:**
  1. Abrir o leitor e apontar a duas etiquetas diferentes o mais rápido possível
     (ou usar uma base maior/lenta), para tentar que uma segunda leitura chegue
     enquanto a primeira ainda está a ser gravada.
  2. Observar o ecrã durante a gravação.
- **Aceitação:**
  - **Se o aviso aparecer:** mostra **«Leitura recebida»** e
    «Aguarde — a anterior ainda está a ser gravada.»; a segunda leitura **não**
    é gravada em paralelo e não mostra «Lido!» antes de ser gravada. Depois de
    a primeira terminar, apontar novamente para a segunda etiqueta grava-a
    normalmente.
  - **Se o aviso não aparecer:** não é FAIL por si só (a gravação no aparelho
    pode ser rápida e não haver leitura concorrente). Registar N/A com o motivo
    e confirmar que nenhuma etiqueta foi gravada duas vezes e que não houve
    «Lido!» falso.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado / motivo do N/A:**

### SC-05 — Sem standby automático aos 30 s

- **Obrigatório:** Sim.
- **Passos:**
  1. Confirmar que **Economia de bateria** está DESLIGADA.
  2. Abrir o leitor com a câmara a mostrar imagem (apontar para uma parede ou
     superfície sem código).
  3. **Não tocar no ecrã durante 45 a 60 s.** Não esperar mais de 120 s.
  4. Aos 45–60 s, apontar para **A** (ou outra etiqueta pendente).
- **Aceitação:**
  - Não aparece o ecrã «Standby Térmico» nem o texto «O scanner foi pausado
    devido ao tempo de inatividade…» aos 30 s.
  - A imagem da câmara continua viva (não fica preta nem congela).
  - A etiqueta lida aos 45–60 s grava normalmente, com «Lido!».
- **Nota:** o standby próprio do `Scanner` aos **180 s** (60 s com Economia de
  bateria) **continua a existir** e está fora deste teste. Não esperar mais de
  120 s com Economia de bateria desligada.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (tempo esperado, estado do ecrã):**

### SC-06 — Janela «Confirmar Inventário» bloqueia a gravação

- **Obrigatório:** Sim.
- **Preparação:** Abrir **Ajustes de campo → Auto-Conferência no scanner** e
  **DESLIGAR**. Fechar ajustes. Voltar a LIGAR no fim do teste.
- **Passos:**
  1. Abrir o leitor, anotar o contador Conferidos e apontar para **A**.
  2. Deve abrir a ficha **«Confirmar Inventário»** com A. **Não tocar em
     Confirmar/Confirmar + Foto.** Fechar com **Cancelar**.
  3. Repetir o passo 1 para A e, com a ficha aberta por cima do leitor, apontar
     para **B** e manter B no enquadramento durante 3 s.
  4. Fechar a ficha com **Cancelar** (sem confirmar A).
  5. Ainda com o leitor aberto, apontar para **B**.
- **Aceitação:**
  - A ficha abre com A e, enquanto está aberta, **B não é gravado** (sem
    contador a subir, sem som/vibração de sucesso, sem «Lido!» de B).
  - Ao fechar com Cancelar, a câmara continua viva, **sem ecrã preto** e sem
    precisar de «Reiniciar».
  - A seguir, B abre a ficha **«Confirmar Inventário»** (prova de que não foi
    gravado antes). Confirmar B com **Confirmar**: B é gravado uma vez e o
    contador sobe 1.
  - A continua por conferir (Cancelar não grava).
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (confirmar que Auto-Conferência foi reposta LIGADA):**

### SC-07 — Janelas «Bem não localizado» e «Ficha do Ativo» bloqueiam a gravação

- **Obrigatório:** Sim.
- **Passos:**
  1. Abrir o leitor, anotar o contador Conferidos e apontar para **X** (etiqueta
     ausente na filial de trabalho).
  2. Deve abrir **«Bem não localizado»** (o log de divergência de X é esperado;
     não é uma conferência). Com esta janela aberta, apontar para **A** durante
     3 s.
  3. Fechar com **Cancelar / Voltar** (sem escolher «Não · incluir item novo»).
  4. Ainda no leitor, apontar para **A**.
  5. **Passo opcional** (só se X existir noutra filial): em «Bem não localizado»,
     tocar em **«Sim · consultar nas outras filiais»**, depois em **«Ver Ficha
     do Ativo»** para abrir a ficha. Com a ficha aberta, apontar para **B**
     durante 3 s. Fechar a ficha com **Voltar** e depois fechar «Bem não
     localizado».
- **Aceitação:**
  - Com qualquer das janelas aberta, A/B **não são gravados**: contador parado,
    sem «Lido!», sem som/vibração de sucesso.
  - Ao fechar a janela, a câmara continua viva (sem ecrã preto) e A grava
    normalmente na leitura seguinte (uma vez, com «Lido!»).
  - «Bem não localizado» não grava X como CONFERIDO.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (indicar se o passo opcional foi feito):**

### SC-08 — Janela «Conferência em lote» bloqueia a gravação

- **Obrigatório:** Só se existirem D/E (mesma etiqueta, 2+ pendentes na filial).
  Se não existirem, marcar N/A com o motivo.
- **Passos:**
  1. Abrir o leitor e apontar para a etiqueta repetida **D/E**; deve abrir a
     janela de **conferência em lote** com os dois registos.
  2. Com a janela aberta, apontar para **A** durante 3 s.
  3. Fechar com **Fechar** (não confirmar o lote).
  4. Ainda no leitor, apontar para **A**.
- **Aceitação:**
  - Com o lote aberto, A não é gravado (contador parado, sem «Lido!», sem
    som/vibração de sucesso).
  - Ao fechar, a câmara continua viva e A grava normalmente.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado / motivo do N/A:**

> As janelas `duplicateAsset`, `isManualEntryOpen`, `isSettingsOpen` e
> `fichaPreview` também estão guardadas pelo mesmo bloqueio `isModalOpenRef` e
> têm teste automático no PR #398. Se alguma delas abrir com o leitor vivo no
> aparelho, aplicar o mesmo critério: nada grava enquanto está aberta e a
> câmara volta sem ecrã preto.

### SC-09 — Zoom de arranque: barras 1.0x e QR 1.5x

- **Obrigatório:** Sim para barras. Para QR, só se houver etiqueta QR; caso
  contrário N/A.
- **Preparação:** Instalação limpa / dados limpos (ver 0.3, passo 6). **Não**
  tocar em Aumentar/Reduzir zoom antes deste teste.
- **Passos:**
  1. Abrir o leitor no modo **Barras**. Ler o valor ao centro dos controlos de
     zoom (mostra `1.0x`).
  2. Tocar em **p/ QR** para mudar para **Modo QR Code**. Ler o valor do zoom.
     Se houver etiqueta QR, apontar para **Q** e confirmar que lê à primeira
     tentativa.
  3. Voltar a **p/ Barras**.
- **Aceitação:**
  - Barras: mostra **1.0x** ao abrir, sem preferência anterior (ou o mínimo do
    aparelho, se for maior do que 1,0x — anotar o valor).
  - QR: mostra **1.5x** ao abrir no modo QR, sem preferência anterior (ou o
    máximo do aparelho, se for menor do que 1,5x — anotar o valor).
  - O diagnóstico mostra o intervalo do aparelho e o valor de arranque
    (`arranque 1.0x` nas barras, `arranque 1.5x` no QR). Anotar o intervalo.
  - Se havia preferência antiga guardada no aparelho (instalação por cima), o
    valor antigo pode aparecer; nesse caso SC-09 fica **N/A** e anota-se o
    valor. Não é FAIL se a instalação não foi limpa.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (valor em barras / valor em QR):**

### SC-10 — Zoom manual persiste e não desce abaixo de 1.0x

- **Obrigatório:** Sim.
- **Passos:**
  1. No modo **Barras**, tocar em **Aumentar zoom** até o valor ficar acima de
     1.0x. Anotar os valores mostrados.
     - Em zoom digital (software), o passo é 0.5x: `1.0x → 1.5x → 2.0x`.
     - Em zoom de hardware, o passo depende da câmara: anotar o valor.
  2. Fechar o leitor (X «Fechar scanner») e abrir outra vez, no mesmo modo.
  3. Tocar em **Reduzir zoom** várias vezes, até não mudar mais.
  4. Fechar e abrir a app, voltar ao leitor no modo Barras.
- **Aceitação:**
  - Ao reabrir o leitor (passo 2), o valor guardado no modo Barras mantém-se
    (não volta a 1.0x).
  - Ao reduzir (passo 3), o valor mínimo é **1.0x**; nunca mostra menos de
    1.0x.
  - O valor mínimo escolhido (1.0x) também persiste ao reabrir a app.
  - O modo QR continua com a preferência própria (não é alterado pelo zoom das
    barras).
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (valores em barras; valor em QR):**

### SC-11 — Rearme A9b depois de 3 s sem recorte

- **Obrigatório:** Sim, se for possível provocar falta de recorte. Se o contador
  não subir, marcar N/A e anexar o diagnóstico.
- **Passos (na mesma sessão de Inventário, sem sair para o Gestor):**
  1. Entrar no Inventário e abrir o leitor; confirmar que a imagem aparece. O
     diagnóstico começa a zero ao entrar no Inventário; **não** ir ao Gestor e
     voltar antes do teste, porque reentrar no Inventário limpa a sessão.
  2. Com a câmara já viva, **tapar a objetiva por completo** ou apontar para uma
     superfície lisa e escura sem código durante **5 s**.
  3. Manter tapado mais **5 a 10 s**.
  4. Destapar e apontar para **A** para ler normalmente.
  5. Depois de A gravado, tapar outra vez a objetiva durante **5 s**.
  6. Sair do leitor e do Inventário, ir a **Gestor de Base → Diagnóstico de
     Leitura (Scanner) → ATUALIZAR** e ler a linha
     **«Rearmes por falta de recorte: N (resolveram: M) · dispara após 3 s sem
     recorte»**.
- **Aceitação:**
  - O primeiro período tapado provoca **um** rearme (a imagem pode reiniciar
    uma vez). O contador fica em **1**; continuar tapado não provoca segundo
    rearme.
  - Pode haver o breve reinício só depois de ~3 s de câmara viva; **não** deve
    haver reinícios repetidos nos primeiros instantes de arranque.
  - Ao ler A, a contagem de «resolveram» sobe para **1** e o rearme fica em 1.
  - Depois de A, o segundo período tapado pode provocar **mais um** rearme:
    contador total **2**. Isto prova «um rearme por série».
  - Se a leitura de A não funcionar logo a seguir ao rearme, registar FAIL.
- **Nota:** se o contador ficar a 0 e a imagem nunca reiniciar, o aparelho pode
  não estar a produzir `noRegion` com a objetiva tapada (pode estar a dar
  `decodeFailed`/`regionTooSmall`). Nesse caso marcar **N/A**, descrever o que
  apareceu na linha «Última tentativa» e anexar o diagnóstico.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (rearmes após 1.º período / resolvidos / após 2.º período):**

### SC-12 — Diagnóstico e export mostram «limiar 3 s»

- **Obrigatório:** Sim.
- **Passos:**
  1. Em **Gestor de Base → Diagnóstico de Leitura (Scanner)**, tocar em
     **ATUALIZAR**.
  2. Ler a linha de rearmes e confirmar o texto **«dispara após 3 s sem
     recorte»**.
  3. Tocar em **COPIAR DIAGNÓSTICO** e abrir o texto exportado.
  4. Confirmar que o texto contém **«limiar 3 s»** na linha
     `Rearmes por falta de recorte: …` e contém a linha
     `Leitor até 48 °C: …`.
  5. Tocar em **LIMPAR**: os contadores de rearmes voltam a 0 e a linha térmica
     passa a `Leitor até 48 °C: sem amostra`.
- **Aceitação:** todos os textos e a reposição do LIMPAR estão corretos.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado:**

### SC-13 — Um sinal só, depois de gravar (etapa 4)

- **Obrigatório:** Sim.
- **Preparação:** Modo de retorno do leitor em **«Ambos»** (som e vibração).
  Leitor nativo (ML Kit) ligado.
- **Passos:**
  1. Abrir o leitor e apontar para **A**.
  2. Observar o ecrã entre a imagem e o «Lido!»: deve aparecer o aviso
     **«A gravar…»**, sem som nem vibração de sucesso.
  3. Depois do «Lido!», confirmar **um** sinal apenas: o som, sem vibração
     (em «Ambos», economia de bateria desligada).
  4. Ler **B** com economia de bateria ligada (Gestor de Base → preferências):
     o sinal passa a ser **só a vibração**, sem som.
  5. Provocar uma recusa: apontar para **C**, ativo já conferido no mesmo
     endereço, e confirmar a janela «Item já Conferido».
  6. Ler o painel: **Gestor de Base → Diagnóstico de Leitura → ATUALIZAR** e a
     linha **«Tempo de gravação: N ms · n=N»**.
- **Aceitação:**
  - Nenhum som nem vibração de sucesso antes de a gravação terminar.
  - Um sinal por leitura gravada: som em «Ambos» sem economia; vibração em
    «Ambos» com economia de bateria.
  - A recusa tem sinal próprio (tom grave e curto; um toque seco em «Vibrar»),
    e **não** mostra «Lido!».
  - Uma leitura entregue sem gravação (o consumidor devolve `void`) também é
    «lido, não gravado»: sem «Lido!», sem sinal de sucesso, com o cartão e o
    botão «Repetir gravação». O sinal dela é neutro (tom médio, curto) e
    **não** há flash vermelho — o flash e o tom grave são só da recusa.
  - A linha «Tempo de gravação» tem amostras depois destas leituras (só
    gravadas e recusadas; uma leitura sem gravação não conta), e o texto
    copiado no COPIAR DIAGNÓSTICO contém a mesma linha.
- **Nota:** no **leitor web** a recusa por `false` continua sem sinal nem
  cartão — este item mede o leitor nativo. Marcar N/A se o aparelho estiver no
  leitor web.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (sinal em A / sinal em B / tempo de gravação):**

### SC-14 — Uma paragem por janela e a câmara volta (etapa 6)

- **Obrigatório:** Sim, com o leitor nativo (ML Kit) ligado.
- **Preparação:** Gestor de Base → Diagnóstico de Leitura → **LIMPAR**, para a
  linha da câmara começar em `0 paragens`.
- **Passos:**
  1. Abrir o leitor e ler **A**, para a câmara estar viva.
  2. Provocar uma janela (por exemplo «Bem não localizado» com **X**, ou
     «Confirmar Inventário» com **A**) e **fechar** a janela.
  3. Voltar ao Gestor de Base → Diagnóstico de Leitura → **ATUALIZAR** e ler a
     linha **«Câmara: N paragens (…) · M reaberturas»**.
  4. Repetir com o leitor em pausa e com a app em segundo plano, e ler a linha
     outra vez.
- **Aceitação:**
  - Uma janela aberta e fechada soma **uma** paragem, com o motivo `janela`,
    e **uma** reabertura.
  - Fechar a janela devolve a imagem da câmara, sem ecrã preto nem pedido de
    permissão novo.
  - Lanterna e zoom ficam como estavam antes da janela.
  - O texto copiado no COPIAR DIAGNÓSTICO contém a mesma linha da câmara.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (paragens / reaberturas / motivo):**

### SC-15 — A mesma etiqueta não conta duas vezes (etapa 7)

- **Obrigatório:** Sim, no leitor em uso (nativo ou web).
- **Preparação:** Gestor de Base → Diagnóstico de Leitura → **LIMPAR**.
- **Passos:**
  1. Ler **A** duas vezes seguidas, com a etiqueta quase parada à frente da
     câmara (dentro de 2 s).
  2. Repetir com a etiqueta a mudar de posição, e uma vez com a câmara mais
     perto e outra mais longe.
  3. Ler **B** e, sem esperar, voltar a **A**.
- **Aceitação:**
  - As duas leituras de **A** dentro de 2 s dão **um** só aviso de gravação.
  - **A** depois de **B** conta como leitura nova.
  - O COPIAR DIAGNÓSTICO mostra `1` leitura gravada, não `2`.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (leituras em A / leituras em B):**

### SC-16 — Texto do código e formatos por modo (etapa 7)

- **Obrigatório:** Sim, com o leitor nativo (ML Kit) ligado.
- **Preparação:** etiquetas de teste com barras **Code 128** e um **QR** de
  controlo.
- **Passos:**
  1. No modo de barras, ler a etiqueta **Code 128** e confirmar que o valor
     gravado é o conteúdo do código, sem zeros nem espaços a mais.
  2. Mudar para o modo QR e ler o **QR** de controlo.
  3. Ler o **QR** no modo de barras e o **Code 128** no modo QR.
  4. Abrir o COPIAR DIAGNÓSTICO e ler a linha do leitor nativo. Se aparecer
     `displayValue N`, anotar o N.
- **Aceitação:**
  - Cada modo lê o seu formato e ignora o outro.
  - O valor gravado é o texto do código.
  - `displayValue` aparece só quando o plugin não deu o valor cru; o número
    anotado explica quantas leituras usaram o recurso.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (formato lido / displayValue N):**

### SC-17 — Dois votos entregam a leitura (etapa 5)

- **Obrigatório:** Sim, com o **APK da etapa 5** (votos a 2). Sem esse APK,
  marcar N/A.
- **Preparação:** dois APK no mesmo aparelho — o de hoje (limite 10) e o da
  etapa 5. Passo a passo em
  [ETAPA5_VOTOS_FORK_MLKIT.md](ETAPA5_VOTOS_FORK_MLKIT.md).
- **Passos:**
  1. Com o APK de hoje, fazer uma sessão de 20 leituras e anotar «Arranque até
     à 1.ª leitura» e o P95.
  2. Repetir a mesma sessão com o APK da etapa 5, no mesmo local e luz.
  3. Contar as plaquetas **erradas** gravadas nas duas sessões.
  4. Apontar a etiqueta **A** um instante, afastar, e voltar a apontar.
- **Aceitação:**
  - A primeira leitura chega mais cedo no APK da etapa 5 do que no de hoje.
  - Zero plaquetas erradas em 60 leituras com o limite 2.
  - A leitura repetida de **A** não grava duas vezes.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (ms arranque/P95 nos dois APK / erradas):**

---

## 3. Bloqueio térmico — 48 °C / 45 °C

> **Segurança:** não aquecer o aparelho com secador, sol direto, bolsa térmica,
> gelo, frigorífico ou água. Use apenas utilização normal (câmara aberta).
> Parar se o aparelho avisar que está quente, se a bateria estiver instável ou
> se houver desconforto. Bateria entre **50 % e 100 %**, **fora do carregador**,
> lanterna **desligada**, **Economia de bateria desligada**.
>
> O mesmo teste serve para o protocolo 7a: anotar os valores pedidos em
> [PROTOCOLO_CAPTURA_7A.md](PROTOCOLO_CAPTURA_7A.md), se aplicável.

### TH-01 — Bloqueio acima de 48,0 °C

- **Obrigatório:** Tentar até **20 min** de leitor aberto. Se não atingir 48 °C,
  marcar N/A (não forçar).
- **Passos:**
  1. Com a app no Inventário e a área escolhida, fechar o leitor se estiver
     aberto e anotar a temperatura do cabeçalho (ex.: `36 °C`) e a hora.
  2. Abrir o leitor e **manter a câmara aberta e viva** de forma contínua,
     apontando para um código ou para uma superfície (não é preciso acertar
     etiquetas; o que aquece é a câmara). **Não fechar o leitor durante o
     teste.**
  3. Quando aparecer o cartão vermelho **«Resfriamento Necessário»**, anotar:
     hora, texto **«Temperatura Crítica (…°C)»**, e o estado do leitor.
  4. Com o bloqueio visível, tentar apontar para **uma etiqueta pendente**
     durante 10 s.
- **Aceitação:**
  - O cartão aparece **acima de 48,0 °C** medidos (o valor mostrado no cartão é
    a temperatura do sensor; deve ser > 48,0 °C).
  - O estado passa a **«Scanner Pausado»**, a imagem fica desfocada/escura e os
    controlos ficam atenuados.
  - Durante o bloqueio **não há gravação**: contador Conferidos parado, sem
    «Lido!», sem som/vibração de sucesso.
  - Se a temperatura do cabeçalho parecer um valor simulado (a saltar ao acaso
    entre 35 e 42 °C a cada 5 s, sem acompanhar o aquecimento do aparelho), a
    sessão térmica é inválida: marcar N/A/«sensor não medido» e avisar quem cuida
    do projeto. A app só bloqueia com temperatura medida no aparelho.
  - Se em **20 min** a temperatura não passar de 48,0 °C: marcar **N/A** («não
    atingido em 20 min»), anotar a temperatura máxima vista e **não** marcar
    FAIL.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (hora do início, temperatura inicial, hora do bloqueio, valor do
  cartão, contador antes/depois):**

### TH-02 — Libertação só abaixo de 45,0 °C (histerese)

- **Obrigatório:** Só se TH-01 tiver bloqueado. Caso contrário N/A.
- **Passos:**
  1. Com o cartão «Resfriamento Necessário» visível, manter o aparelho em
     repouso, à sombra/temperatura ambiente, **sem o arrefecer artificialmente**
     e com o leitor aberto.
  2. Observar quando o cartão desaparece. Anotar a hora e, se possível, fechar
     o leitor de imediato e ler a temperatura no cabeçalho.
  3. Com o cartão fora, confirmar o estado **«Scanner Ativo»** e, sem fechar e
     reabrir o leitor, apontar para uma etiqueta pendente e ler.
- **Aceitação:**
  - O bloqueio **não sai** enquanto a temperatura medida estiver entre 45,0 °C e
    48,0 °C (por exemplo, 46 ou 47 °C continuam bloqueados).
  - O cartão desaparece apenas quando a temperatura desce **abaixo de 45,0 °C**.
  - A câmara volta sozinha, sem ecrã preto nem «Tentar Novamente»; a leitura
    seguinte grava normalmente, com «Lido!».
  - O texto do cartão («Aguarde 60 segundos para dissipação de calor.») é uma
    indicação: a regra que liberta é a temperatura **< 45,0 °C**, não um
    temporizador de 60 s. Registar o tempo real de libertação.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (hora de libertação, temperatura aproximada na libertação, tempo
  total bloqueado, leitura seguinte):**

### TH-03 — Orçamento térmico no diagnóstico

- **Obrigatório:** Só se TH-01 tiver bloqueado com o leitor aberto durante pelo
  menos 1 s antes do bloqueio. Caso contrário N/A.
- **Passos:**
  1. Depois de TH-01/TH-02, **sair do Inventário sem voltar a entrar** e abrir
     **Gestor de Base → Diagnóstico de Leitura (Scanner) → ATUALIZAR**.
  2. Ler a linha **«Leitor até 48 °C: …»**.
  3. Tocar em **COPIAR DIAGNÓSTICO** e confirmar que o bloco térmico exportado
     tem `thermal` com `samples` e `median`.
  4. Tocar em **LIMPAR** e confirmar que a linha passa a
     «Leitor até 48 °C: sem amostra».
- **Aceitação:**
  - A linha mostra uma duração e **`(n=1)`** (não «sem amostra»), porque houve
    um episódio de bloqueio com câmara viva.
  - O bloqueio repetido do poller enquanto a temperatura continua acima de
    48 °C **não** conta como segunda amostra.
  - **LIMPAR** repõe «sem amostra».
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (linha «Leitor até 48 °C» antes/depois de LIMPAR):**

---

## 4. Busca de endereço da âncora offline — PR #402

> **Para que serve:** confirmar que a busca da âncora GPS funciona com os dados
> locais do aparelho, sem rede, e que o aviso separa a falha local da falha da
> nuvem. A nuvem (Nominatim) só é usada quando a base local não dá coordenada;
> o prazo da nuvem é de cerca de 6 s.
>
> **Preparação (uma vez, antes de SB-01):**
> 1. Com internet, sincronizar a base local e confirmar que existe pelo menos
>    uma unidade com âncora GPS guardada (ex.: `010101 CICOPAL GO` com latitude
>    e longitude preenchidas).
> 2. Anotar uma localidade da base local **com** GPS (ex.: um endereço com
>    latitude/longitude em `local_assets`) e outra **sem** GPS (ex.: `PORTARIA`).
> 3. Ligar o modo avião, ou desligar Wi-Fi e dados móveis. Manter o GPS do
>    aparelho ligado.
> 4. Abrir a tela de configuração da unidade / âncora GPS (campo «BUSCAR CIDADE
>    OU ENDEREÇO…»).
>
> A busca ignora maiúsculas, acentos, `_` e `-`, e compara pedaços do texto com
> filial, unidade e endereço.

### SB-01 — «CICOPAL» offline pela âncora local

- **Obrigatório:** Sim.
- **Passos:**
  1. No campo de busca, digitar `CICOPAL` e tocar em **BUSCAR**.
  2. Observar a mensagem e o mapa.
- **Aceitação:**
  - Em menos de ~2 s aparece a mensagem verde
    **«COORDENADAS LOCAIS ENCONTRADAS: …»** com a filial ou unidade da âncora.
  - O mapa centraliza na coordenada da âncora.
  - Não aparece «BUSCA INDISPONÍVEL» e não há espera de 6 s (prazo da nuvem).
  - Com internet ligada de novo, repetir `CICOPAL` dá o mesmo resultado local.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (texto da mensagem, tempo, coordenada aplicada):**

### SB-02 — Localidade com GPS guardado em `local_assets`

- **Obrigatório:** Sim (se a base local tiver uma localidade com GPS). Se não
  houver, marcar N/A com o motivo.
- **Passos:**
  1. Sem rede, digitar parte do endereço anotado na preparação (ex.:
     `ALMOXARIFADO`) e tocar em **BUSCAR**.
  2. Observar a mensagem e o mapa.
- **Aceitação:**
  - Aparece **«COORDENADAS LOCAIS ENCONTRADAS: …»** com o endereço.
  - O mapa centraliza na coordenada guardada em `local_assets`.
  - A busca não recorre à nuvem.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (endereço, texto da mensagem, coordenada):**

### SB-03 — Localidade sem coordenadas e nuvem a falhar

- **Obrigatório:** Sim.
- **Passos:**
  1. Sem rede, digitar a localidade anotada **sem** GPS (ex.: `PORTARIA`) e
     tocar em **BUSCAR**.
  2. Esperar pelo aviso (cerca de 6 s). Observar a mensagem e o mapa.
- **Aceitação:**
  - Aparece a mensagem vermelha: **«"PORTARIA" EXISTE NA BASE LOCAL (…), MAS
    SEM COORDENADAS GRAVADAS. A BUSCA NA NUVEM FALHOU (SEM REDE). TOQUE NO MAPA
    PARA MARCAR A POSIÇÃO.»**
  - A mensagem não diz «BUSCA INDISPONÍVEL».
  - O mapa volta para Brasília e **não** grava coordenada.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (texto da mensagem, tempo):**

### SB-04 — Lugar inexistente na base local e nuvem a falhar

- **Obrigatório:** Sim.
- **Passos:**
  1. Sem rede, digitar um lugar que não exista (ex.: `LUGAR INEXISTENTE XYZ`)
     e tocar em **BUSCAR**.
  2. Esperar pelo aviso (cerca de 6 s). Observar a mensagem e o mapa.
- **Aceitação:**
  - Aparece a mensagem vermelha: **«"LUGAR INEXISTENTE XYZ" NÃO ESTÁ NA BASE
    LOCAL. A BUSCA NA NUVEM FALHOU (SEM REDE). TOQUE NO MAPA PARA MARCAR A
    POSIÇÃO DA UNIDADE.»**
  - O mapa volta para Brasília e **não** grava coordenada.
  - Se aparecer «BUSCA LOCAL INDISPONÍVEL E BUSCA NA NUVEM FALHOU (SEM REDE)…»,
    a base local não abriu: registar FAIL e o texto exato.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado (texto da mensagem, tempo):**

### 4.1 Registo — busca na nuvem da âncora escolhe a sede urbana (PR #405)

- **Data do teste:** 18/12/2026.
- **APK testado:** `gbr-kardek-v3.1.2-sede-urbana-20261218.apk`
  (SHA-256 `1ec4b05f68c6f78a74709b3f6d64527aaa8df51f7713813aefd5395f2d1edfb9`,
  gerado a partir de `main` em `126ccec`).
- **Regra testada:** quando a busca devolve mais de um candidato com o mesmo
  nome, a app usa geocodificação inversa e escolhe o candidato do centro urbano.
- **Resultado:** PASS.

| Cidade pesquisada | Resultado observado no aparelho |
|---|---|
| Uberlândia | Caiu no centro urbano |
| Rio de Janeiro | Caiu no centro urbano |
| São Paulo | Caiu no centro urbano |

Todas as consultas caíram no centro da cidade pesquisada. O APK foi instalado
no aparelho real e testado pelo utilizador.

### 4.2 Registo — busca offline da âncora (SB-01 a SB-04)

- **Data do teste:** 18/12/2026.
- **Aparelho:** aparelho real, com o APK
  `gbr-kardek-v3.1.2-sede-urbana-20261218.apk` (o mesmo da secção 4.1).
- **Condição:** modo avião ligado, GPS ligado, tela de configuração da âncora.
- **Resultado:** FAIL.
- **Observado:**
  - Consultas feitas em modo avião: `Morrinhos`, `Uberlândia` e `São Paulo`.
  - Em todas, a app mostrou o nome da cidade consultada e a mensagem
    **«"<CIDADE>" NÃO ESTÁ NA BASE LOCAL. A BUSCA NA NUVEM FALHOU (SEM REDE).
    TOQUE NO MAPA PARA MARCAR A POSIÇÃO DA UNIDADE.»**
  - O pino ficou travado no centro da cidade de **Anápolis**.
  - Não houve mensagem «BUSCA LOCAL INDISPONÍVEL».
- **Leitura por item:**
  - **SB-01, SB-02 e SB-03:** não concluídos. O teste não reportou os termos
    `CICOPAL`, um endereço com GPS (ex.: `ALMOXARIFADO`) nem uma localidade sem
    GPS (ex.: `PORTARIA`). Nomes de cidade não existem na base local: em modo
    avião, a busca local só encontra âncoras e endereços locais.
  - **SB-04:** mensagem de «NÃO ESTÁ NA BASE LOCAL» conforme a aceitação; falha
    na parte do mapa. O pino devia voltar para Brasília e ficou no centro de
    Anápolis.
- **Causa provável do pino parado:** em caso de falha, o código só chama
  `flyTo(BRASILIA_DEFAULT)`; não limpa `currentConfig.lat`/`lng`, por isso o
  marcador continua na coordenada anterior.

### 4.3 Registo — busca offline `CICOPAL` com o APK de #408

- **Data do teste:** 18/12/2026.
- **Aparelho:** aparelho real, com o APK
  `gbr-kardek-v3.1.2-pino-offline-20261218.apk` (gerado a partir de `main` em
  `160e3c0`, PR #408).
- **Condição:** modo avião ligado, GPS ligado, tela de configuração da âncora,
  unidade `010101 CICOPAL GO` selecionada.
- **Consulta feita:** `CICOPAL` e tocar em **BUSCAR**.
- **Resultado:** FAIL.
- **Observado:**
  - Apareceu a mensagem verde **«COORDENADAS LOCAIS ENCONTRADAS: 010…»**.
  - O pino e a coordenada ficaram em **Anápolis**:
    latitude `-16.333283`, longitude `-48.952576`.
  - O aviso de sucesso dizia que a coordenada local foi encontrada, mas o
    ponto não é a âncora da unidade.
- **Causa:** a busca local de endereços comparava o texto também com a
  **filial**. `CICOPAL` está no nome de todos os ativos do contrato, e o GPS do
  ativo é a posição do aparelho na leitura (ex.: inventário feito em Anápolis),
  não a coordenada da unidade. Sem âncora guardada da unidade (a âncora antiga
  de `010101 CICOPAL GO` foi revogada), a busca aplicava o GPS do primeiro ativo
  com coordenada. Além disso, a âncora de outra filial podia ganhar da unidade
  selecionada.
- **Correção:** PR #409 (commit `aad330e`).
  - A busca local de endereços usa só o **texto do endereço**; a filial sozinha
    não dá coordenada (o aviso offline passa a dizer «EXISTE NA BASE LOCAL …,
    MAS SEM COORDENADAS GRAVADAS»).
  - A âncora da **unidade selecionada** tem prioridade quando o termo casa com
    várias filiais.
  - Testes: `unitConfiguratorBuscaLocal.test.tsx` (11 testes) e
    `npm run portoes` verdes.
- **Ação:** repetir SB-01 a SB-04 com o APK gerado após #409.

---

## 5. Fecho da sessão

1. Fechar o leitor e voltar ao Inventário.
2. Confirmar que os contadores finais fazem sentido com as etiquetas que
   gravaram: A e B (e o lote, se aplicável) contados uma vez; C e X não
   contados; nenhuma etiqueta gravada duas vezes.
3. Se possível, verificar no Gestor de Base/relatório que não há duplicados de
   conferência para C nem para etiquetas lidas com janela aberta.
4. Guardar o texto de **COPIAR DIAGNÓSTICO** (colar no fim deste documento ou
   anexar) e uma foto/vídeo curto do bloqueio térmico (TH-01) e do cartão
   «Já conferido» (SC-03).
5. Limpar os dados de teste conforme a regra da equipa. Se não quiser
   subir estas conferências para a nuvem, não sincronizar.

### 5.1 Folha de resultados

| ID | Resultado (PASS / FAIL / N/A) | Observado (curto) | Evidência (foto / vídeo / diagnóstico) |
|---|---|---|---|
| SC-01 | | | |
| SC-02 | | | |
| SC-03 | | | |
| SC-04 | | | |
| SC-05 | | | |
| SC-06 | | | |
| SC-07 | | | |
| SC-08 | | | |
| SC-09 | | | |
| SC-10 | | | |
| SC-11 | | | |
| SC-12 | | | |
| SC-13 | | | |
| SC-14 | | | |
| SC-15 | | | |
| SC-16 | | | |
| SC-17 | | | |
| SB-01 | FAIL | 18/12/2026: APK de #408 — mensagem local de `CICOPAL` com pino em Anápolis (`-16.333283, -48.952576`); causa em filial/GPS do ativo (ver 4.3). Re-teste com #409 pendente | — |
| SB-02 | | | |
| SB-03 | | | |
| SB-04 | FAIL | 18/12/2026: mensagem «NÃO ESTÁ NA BASE LOCAL» correta, mas o pino ficou em Anápolis (ver 4.2) | — |
| TH-01 | | | |
| TH-02 | | | |
| TH-03 | | | |

### 5.2 Decisão final

- Total PASS: ___ / ___ · FAIL: ___ · N/A: ___
- N/A justificados:
- Resultado final: `[ ] APROVADO` `[ ] REPROVADO`
- Data e assinatura do auditor:
- Diagnóstico copiado anexado? `[ ] Sim` `[ ] Não`

---

## 6. Leitor nativo ML Kit — fases 6 e 7 (comparação para a fase 8)

> **Para que serve:** comparar o leitor nativo Android (ML Kit) com o leitor
> web (html5-qrcode + ZXing). O leitor antigo continua a abrir por omissão. O
> leitor nativo liga-se no **Gestor de Base → Diagnóstico de Leitura**, botão
> «Leitor nativo (ML Kit): LIGADO». A escolha vale no próximo leitor que abrir.
>
> **Obrigatório:** Sim, se o APK tiver o leitor nativo. Com o leitor nativo
> desligado, o comportamento de SC-01 a SC-12 não muda.

### TL-01 — Ligar o leitor nativo e ver o diagnóstico de câmara

- **Passos:**
  1. Abrir Gestor de Base → Diagnóstico de Leitura.
  2. Tocar em «Leitor nativo (ML Kit): LIGADO». Abrir o leitor no inventário.
  3. Voltar ao painel e tocar em **ATUALIZAR**.
- **Aceitação:**
  - O leitor abre com a câmara visível e a caixa azul por cima, sem fundo preto.
  - O rodapé diz «Leitura nativa ML Kit».
  - O painel mostra a linha do leitor nativo: ativo, módulo ok, permissão
    granted, lanterna sim/não e intervalo de zoom.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado:**

### TL-02 — Ler código de barras e QR com o ML Kit

- **Passos:**
  1. Com o leitor nativo ligado, ler as etiquetas de teste em modo barras e em
     modo QR (duas leituras seguidas e a mesma etiqueta dentro de 2 s).
  2. Repetir a leitura num ativo que o banco recuse gravar.
- **Aceitação:**
  - As duas leituras seguintes gravam uma vez cada uma.
  - A mesma etiqueta dentro de 2 s não volta a apitar.
  - A recusa mostra o cartão «Código lido — NÃO gravado» e o botão «Repetir
    gravação» funciona.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado:**

### TL-03 — Lanterna, zoom e ciclo de vida

- **Passos:**
  1. Tocar no botão da lanterna; aumentar e reduzir o zoom.
  2. Pausar o leitor (abrir uma janela por cima), voltar e fechar o leitor.
- **Aceitação:**
  - A lanterna liga e desliga; o zoom muda e mostra o factor.
  - A leitura pára com a janela aberta e retoma ao voltar.
  - Ao fechar, a app volta a aparecer normal e a câmara é libertada.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado:**

### TL-04 — Comparação e decisão da fase 8

- **Passos:**
  1. Com o mesmo código e a mesma luz, comparar o tempo até ler do leitor
     nativo e do leitor antigo (3 leituras cada).
  2. Registar o resultado e decidir se o leitor nativo passa a ser o leitor de
     omissão (fase 8).
- **Aceitação:**
  - Ganho real do ML Kit registado com números; sem ganho, o leitor antigo
    fica como está e o nativo continua como opção.
- **Resultado:** `[ ] PASS` `[ ] FAIL` `[ ] N/A`
- **Observado:**
