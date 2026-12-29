# Agenda de excelência — checklist vivo do Inventariador

> **Para que serve:** uma só página mostra o que falta, o que está em curso e o
> que já está feito. O estado vive aqui. Não vive na memória de ninguém.
>
> Criada em 2026-12-28, a partir da avaliação de qualidade (nota global 6,6).
> Meta: 8,5 em doze meses. Base: plano das três ondas.
>
> **Regra de ouro:** cada item fechado muda o estado nesta página. Um item sem
> marca não conta como feito.

---

## Estado atual

| Medida | Valor |
|---|---|
| Itens do plano | 26 |
| Feitos | 0 |
| Em curso | 4 (itens 1, 17, 25 e 26) |
| Bloqueados | 1 (item 3 — precisa de aparelho) |
| Em espera | 0 |
| Última atualização | 2026-12-28 |
| Versão do app | 3.1.2 |

**Como ler uma marca:**

| Marca | Significado |
|---|---|
| `- [ ]` | Por fazer |
| `- [~]` | Em curso, com ramo aberto |
| `- [x]` | Feito e verificado |
| `- [!]` | Bloqueado, com motivo escrito |

**Como fechar um item:** marcar as sub-tarefas, marcar o item na visão geral,
somar 1 em «Feitos», escrever a linha no Registo de progresso com a data, o ramo
e o commit. Correr `npm run check:docs` antes do PR.

---

## Visão geral

### Onda 1 — Fechar os buracos (0 a 30 dias)

- [~] **1. Diário de Bordo local** — tabela, botão e testes no código, falta ensaio em aparelho
- [ ] **2. Oito testes E2E nos caminhos de ouro**
- [!] **3. Confirmar a âncora GPS no aparelho e num segundo aparelho**
- [ ] **4. Segredos do Supabase nas Actions e um login real**
- [ ] **5. Selo de Confiança da Base (só de leitura)**
- [~] **25. O leitor não fica preso a gravar** — prazo de 8 s e aviso no código, falta ensaio em aparelho
- [~] **26. O leitor diz o motivo real quando não grava** — painel não é recusa, falta ensaio em aparelho

### Onda 2 — Cortar peso e risco (30 a 90 dias)

- [ ] **6. Carregar mapa, gráficos, PDF e folha de cálculo só quando usados**
- [ ] **7. Orçamento de peso no portão de qualidade**
- [ ] **8. Partir o App.tsx em módulos por domínio**
- [ ] **9. Identidade do aparelho sem senha**
- [ ] **10. Ensaio de restauro com base corrompida e base vazia**
- [ ] **11. Dossiê de Campo assinado**
- [~] **17. Biometria facial: mostrar, inscrever e usar** — tipo e passos no código, falta ensaio

### Onda 3 — Excelência visível (90 a 180 dias)

- [ ] **12. Mesa de Qualidade completa**
- [ ] **13. Acessibilidade AA em todos os ecrãs**
- [ ] **14. Painel de saúde do sistema**
- [ ] **15. Documentação viva com data e versão geradas**
- [ ] **16. Modo formação com base de demonstração**

### Onda 4 — Lacunas já escritas nos documentos

Estes pontos já estão escritos nos documentos do projeto. Nenhum foi construído.

- [ ] **18. Validar as regras da unidade** — sete regras existem no banco e nenhum ecrã as aplica
- [ ] **19. Filtros da lista** — por conta, centro de custo, faixa de valor e divergência
- [ ] **20. Campos contábeis na linha do inventário**
- [ ] **21. Foto obrigatória no momento da confirmação**
- [ ] **22. Troca de plaqueta com registo da etiqueta antiga e da nova**
- [ ] **23. Camada de repositórios** — fase 1 do roteiro, planeada e parada
- [ ] **24. SQLite nativo no Android** — fase 3 do roteiro, planeada e parada

---

## Onda 1 — Fechar os buracos

### 1. Diário de Bordo local

**Razão:** hoje uma falha no campo morre no registo da consola. Não há prova.
**Medida de sucesso:** qualquer falha gera um ficheiro legível, num toque.

- [x] Definir os campos do registo: hora, ação, ativo, mensagem, contrato, filial e versão do app.
- [x] Escrever o registo numa tabela local própria, com tecto de linhas (500; `version(20)`, tabela `diario`).
- [x] Acrescentar o botão de exportar no painel de diagnóstico («EXPORTAR DIÁRIO»).
- [x] Ligar as falhas de leitura (os dois leitores, com contrato e unidade) e as falhas de envio (recusa por ativo, fila de dados e campanha) ao registo.
- [x] Escrever os testes do tecto, do texto exportado, do painel, da origem e da recusa repetida.
- [x] Correr os portões e abrir o PR (#470, ramo `feat/diario-de-bordo-v2`).
- [ ] Ensaio em aparelho: provocar uma falha de leitura e outra de envio, e exportar o diário.

### 2. Oito testes E2E nos caminhos de ouro

**Razão:** a pasta de testes de ponta a ponta está vazia. O comando promete o que
não existe.
**Medida de sucesso:** oito testes correm com um comando, sem rede.

- [ ] Escolher os oito caminhos: entrada, digitalizar, gravar, conferir,
      sincronizar, exportar, restaurar, sair.
- [ ] Criar a base semeada de teste, sem dados reais.
- [ ] Escrever os oito testes.
- [ ] Fixar o limite de tempo de cada teste.
- [ ] Acrescentar o comando à lista de portões do PR de código.
- [ ] Correr uma vez e registar o resultado real.

### 3. Âncora GPS no aparelho

**Razão:** o documento da âncora diz que o sensor real e o segundo aparelho nunca
foram testados.
**Medida de sucesso:** lista assinada com o que se viu, nos dois aparelhos.
**Estado:** bloqueado. Não há aparelho nem ecrã neste ambiente.

- [!] Pedir um APK pelo fluxo sob demanda.
- [ ] Instalar num telemóvel com GPS real.
- [ ] Confirmar latitude ao pesquisar o endereço.
- [ ] Confirmar que o botão só ativa com coordenada.
- [ ] Confirmar a gravação na Base Oficial.
- [ ] Repetir num segundo telemóvel.
- [ ] Escrever a lista preenchida em documento próprio.

### 4. Segredos do Supabase e login real

**Razão:** um build sem credenciais fica offline sem avisar. Nunca vimos um
login de ponta a ponta.
**Medida de sucesso:** um login real registado, e segredos presentes nas Actions.

- [ ] Cadastrar as duas variáveis do Supabase nos Secrets do GitHub.
- [ ] Correr a verificação de governança sem falhas.
- [ ] Criar uma conta de teste no projeto.
- [ ] Entrar no app com essa conta e confirmar a sessão.
- [ ] Confirmar a presença de dados na tabela de ativos.
- [ ] Registar data, commit e resultado.

### 5. Selo de Confiança da Base

**Razão:** o app conta ativos. Precisa de provar a qualidade deles.
**Medida de sucesso:** uma nota de 0 a 100 visível, com motivos e lista de correções.

- [ ] Definir as regras da nota e o peso de cada uma.
- [ ] Escrever o cálculo como função pura, com testes.
- [ ] Criar o cartão do selo no painel, só de leitura.
- [ ] Mostrar os cinco motivos principais da nota.
- [ ] Ligar cada motivo à lista filtrada de ativos.
- [ ] Correr os portões e abrir o PR.

### 25. O leitor não fica preso a gravar

**Razão:** no vídeo de campo de 28/12/2026 a app ficou em «A GRAVAR…» mais de
30 s. As leituras continuaram a chegar e foram deitadas fora sem aviso: o
contador subiu de 4966 para 5065 e o último código ficou preso. O auditor
continuou a apontar a etiqueta sem saber que nada entrava.
**Medida de sucesso:** nenhuma leitura é descartada sem sinal, e o leitor volta
a aceitar leituras 8 s depois de uma gravação que não responde.

- [x] Dar prazo à gravação (`comPrazo`) com teste próprio.
- [x] Avisar o operador quando a gravação passa do prazo.
- [x] Mostrar um sinal quando uma leitura chega com o leitor ocupado.
- [x] A caixa azul deixou de ser portão: um código um pouco fora do centro é lido na mesma.
- [x] O texto fixo deixou de pedir para pôr o código dentro da caixa: diz que a caixa é só um guia, nos dois leitores.
- [ ] Ensaio em aparelho, com a rede a falhar a meio de uma leitura.
- [ ] Confirmar no painel que as gravadas e as recusadas continuam certas.

### 26. O leitor diz o motivo real quando não grava

**Razão:** no vídeo de campo de 28/12/2026 o operador leu etiquetas já
conferidas (005946, 005937, 005593). O painel «ITEM JÁ CONFERIDO» abriu, e por
cima dele o leitor mostrou o cartão âmbar «CÓDIGO LIDO — NÃO GRAVADO». Duas
respostas opostas para a mesma leitura. Ao tocar em «Repetir gravação» a
mensagem era sempre «A gravação não chegou a ser tentada», sem dizer que o
painel aberto impedia a gravação.
**Medida de sucesso:** uma leitura que abre um painel não mostra o cartão de
«não gravado», e a repetição diz o motivo real da recusa.

- [x] Um quarto desfecho, `painel`, separado da recusa (`LEITURA_ABRIU_PAINEL`), com teste.
- [x] A ficha do item já conferido, o lote da mesma plaqueta e o pedido do bem não localizado devolvem `painel`.
- [x] O leitor nativo e o leitor web ficam calados quando a leitura abre um painel.
- [x] «Repetir gravação» mostra o motivo escrito por quem recusou, com teste próprio.
- [x] A repetição usa o mesmo texto da leitura directa: sem motivo, o texto da recusa; numa leitura sem gravação, «lido, não gravado».
- [x] O toque em «Repetir gravação» salta a trava de 2 s da mesma etiqueta; outra recusa mantém o cartão com o motivo.
- [x] Todos os descartes com aviso próprio (área obrigatória, leitura recebida, ativo de outra campanha) deixaram de juntar o cartão «não gravado».
- [x] Quando há cartão de recusa, ele mostra o motivo real em vez do texto genérico da base.
- [x] O motivo da leitura anterior é limpo no princípio de cada leitura, para o cartão nunca mostrar uma razão antiga.
- [x] O leitor web usa a mesma classificação do nativo: `false` mostra o cartão com o motivo e o sinal grave, em vez de ficar calado.
- [x] A ficha de confirmação (auto-confirmação desligada) devolve `painel`: o cartão «não gravado» deixou de ficar por cima dela e de sobreviver ao fecho.
- [ ] Ensaio em aparelho: ler uma etiqueta já conferida e tocar em «Repetir gravação».

---

## Onda 2 — Cortar peso e risco

### 6. Carregar o pesado só quando usado

**Razão:** o ficheiro principal do build tem 4,29 MB. O telemóvel de campo paga
esse peso em cada arranque.
**Medida de sucesso:** arranque inicial abaixo de 2 MB.

- [ ] Medir o peso atual e guardar o número no PR.
- [ ] Carregar o mapa, os gráficos, o leitor de PDF e a folha de cálculo sob pedido.
- [ ] Confirmar que o ecrã de arranque não puxa nenhum deles.
- [ ] Medir de novo e comparar.
- [ ] Escrever o número antes e depois no documento de desempenho.

### 7. Orçamento de peso no portão

**Razão:** sem limite, o peso volta a crescer sem ninguém notar.
**Medida de sucesso:** o build falha acima do limite acordado.

- [ ] Escrever o limite por ficheiro e por total.
- [ ] Criar o script de verificação do peso.
- [ ] Ligar o script à lista de portões.
- [ ] Confirmar que uma violação faz falhar o portão.
- [ ] Registar o limite no documento de governança.

### 8. Partir o App.tsx em módulos

**Razão:** 9584 linhas num ficheiro travam qualquer mudança e escondem erros.
**Medida de sucesso:** nenhum ficheiro acima de 800 linhas.

- [ ] Mapear os blocos do ficheiro e as suas dependências.
- [ ] Extrair primeiro as rotas, sem mudar comportamento.
- [ ] Extrair depois o estado partilhado.
- [ ] Correr os testes após cada extração.
- [ ] Confirmar que nenhuma extração muda ecrãs.

### 9. Identidade do aparelho sem senha

**Razão:** o envio contínuo não pode depender da senha do operador. A decisão já
está escrita, falta construir.
**Medida de sucesso:** envio automático sem login do operador.

- [ ] Ativar as sessões anónimas no projeto.
- [ ] Criar a inscrição do aparelho por código de uso único.
- [ ] Alargar a regra de visibilidade ao aparelho inscrito.
- [ ] Revogar um aparelho e confirmar o corte.
- [ ] Testar com o aparelho sem rede e ao voltar a rede.

### 10. Ensaio de restauro

**Razão:** já há testes de restauro. Falta o ensaio com ficheiros reais e
corrompidos.
**Medida de sucesso:** dois ensaios verdes por release.

- [ ] Criar um pacote de restauro válido de exemplo.
- [ ] Criar um pacote corrompido de exemplo.
- [ ] Confirmar que o pacote vazio não apaga a base.
- [ ] Confirmar que o pacote corrompido não apaga a base.
- [ ] Escrever o resultado no documento de recuo.

### 11. Dossiê de Campo assinado

**Razão:** a auditoria externa pede um documento com prova, não uma lista no ecrã.
**Medida de sucesso:** um PDF por campanha, com impressão digital do conteúdo.

- [ ] Definir o conteúdo: selo, resumo, autor, hora, hash.
- [ ] Gerar o PDF a partir dos dados da campanha.
- [ ] Calcular e imprimir a impressão digital.
- [ ] Testar com uma campanha de exemplo.
- [ ] Confirmar que o ficheiro abre em telemóvel e em computador.

### 17. Biometria facial: mostrar, inscrever e usar

**Razão:** a biometria já funciona, mas o app só fala de «digital». O ícone é
de impressão digital e o texto nunca nomeia o rosto. O sistema até pode usar o
rosto, mas o utilizador não sabe, não é ajudado a inscrevê-lo, e não vê o
motivo quando o aparelho o recusa. Um recurso recomendado nunca foi operado.

**O que já existe:** o plugin nativo `@aparajita/capacitor-biometric-auth`
presenta o pedido do sistema. O sistema escolhe digital ou rosto. A marca local
guarda o tipo detetado, mas nada o lê.

**O que falta:** nomear o rosto, ajudar a inscrevê-lo e tratar a recusa.

**Medida de sucesso:** num aparelho com rosto inscrito, o ecrã mostra «rosto»,
pede o rosto e entra. Num aparelho sem rosto, diz o motivo e mantém a senha.

- [ ] Ler o estado real do plugin num telemóvel com rosto e noutro sem.
- [x] Mostrar o tipo detetado no cadastro e no desbloqueio: rosto, digital ou íris.
- [~] Criar o botão «Inscrever rosto nas definições» e abrir o ecrã do sistema.
- [x] Voltar do sistema e verificar de novo, sem reiniciar o app.
- [x] Trocar o ícone e o texto conforme o tipo, sem prometer o que o aparelho não tem.
- [~] Explicar a recusa: rosto fraco em Android, rosto não inscrito, sensor ocupado.
- [ ] Apagar a marca local quando a biometria do sistema desaparece ou muda.
- [ ] Testar: rosto só, digital só, os dois, óculos, máscara e luz fraca.
- [x] Manter a senha como plano B em todos os casos.
- [~] Escrever o fluxo em documento próprio e registar o que se viu.

**Estado em 2026-12-28:**

- Feito no código: o tipo detetado aparece no cadastro e no desbloqueio, com
  ícone e gesto próprios (rosto, digital, íris). A tela do cadastro ensina os
  passos para inscrever o rosto no sistema e verifica de novo quando o
  utilizador volta ao app.
- Por fazer: o plugin de biometria não tem função para abrir o ecrã de
  inscrição do sistema. O botão abre os passos escritos; abrir o ecrã exige
  código nativo novo. A recusa ainda mostra o motivo genérico.
- Por provar: nada disto foi visto num telemóvel. Falta o ensaio de campo.
  Ver `docs/BIOMETRIA_TIPO.md`.

**Risco:** o rosto é cómodo com luvas, mas mais fácil de enganar com uma foto
em aparelhos fracos. Só entra o que o sistema classifica como seguro.

---

## Onda 3 — Excelência visível

### 12. Mesa de Qualidade completa

**Razão:** a nota isolada não chega. O gestor precisa de tendência e comparação.
**Medida de sucesso:** nota por base e por mês, com histórico.

- [ ] Guardar a nota de cada base ao longo do tempo.
- [ ] Mostrar a tendência dos últimos seis meses.
- [ ] Comparar filiais do mesmo contrato.
- [ ] Listar as cinco correções de maior impacto.
- [ ] Escrever o guia de leitura para o gestor.

### 13. Acessibilidade AA

**Razão:** o tema escuro já tem contraste. O resto do app não foi revisto.
**Medida de sucesso:** zero falhas num leitor de ecrã.

- [ ] Verificar os contrastes de todos os ecrãs principais.
- [ ] Dar nome a todos os botões com ícone.
- [ ] Confirmar a ordem de foco em cada formulário.
- [ ] Confirmar o tamanho mínimo de toque.
- [ ] Corrigir as falhas encontradas.

### 14. Painel de saúde do sistema

**Razão:** o suporte adivinha. Quatro respostas resolvem a maior parte dos casos.
**Medida de sucesso:** um ecrã com versão, fila, último envio e último restauro.

- [ ] Reunir as quatro informações num só sítio.
- [ ] Mostrar a fila pendente com contagem e idade.
- [ ] Mostrar a hora do último envio aceite.
- [ ] Mostrar a hora do último restauro.
- [ ] Permitir copiar o resumo num toque.

### 15. Documentação viva

**Razão:** o documento de governança está parado na versão 2.6.0.
**Medida de sucesso:** o portão falha se a data ou a versão ficarem velhas.

- [ ] Gerar a data e a versão a partir do próprio repositório.
- [ ] Comparar com a versão do pacote e falhar se forem diferentes.
- [ ] Atualizar o cabeçalho do documento de governança.
- [ ] Ligar a verificação aos portões.

### 16. Modo formação

**Razão:** um operador novo aprende a mexer sem tocar na base real.
**Medida de sucesso:** uma sessão guiada de 20 minutos, com base de demonstração.

- [ ] Criar a base de demonstração com dados fictícios.
- [ ] Escrever os dez passos guiados.
- [ ] Bloquear a saída para a base real durante a formação.
- [ ] Medir o tempo da sessão com uma pessoa nova.
- [ ] Escrever o guia de formação.

---

## Onda 4 — Lacunas já escritas nos documentos

### 18. Validar as regras da unidade

**Razão:** as regras `requireNf`, `requireSeriado`, `requirePlaqueta`,
`allowNewAssets`, `allowWriteOffs` e `hasGps` existem na tabela local, mas não
no tipo que a UI lê. Nenhum ecrã as aplica. A unidade pode proibir baixa e o app
aceita baixa.

- [ ] Levar as regras para o tipo que a UI lê.
- [ ] Aplicar cada regra no ponto de gravação.
- [ ] Mostrar na ficha o motivo da recusa.
- [ ] Testar cada regra: ligada e desligada.
- [ ] Confirmar que nenhuma base antiga quebra.

### 19. Filtros da lista

**Razão:** a lista só separa ativos e conferidos. O gestor não consegue ver só
uma conta, um centro de custo, uma faixa de valor ou só as divergências.

- [ ] Desenhar a barra de filtros, com contagem por filtro.
- [ ] Filtrar por conta contábil.
- [ ] Filtrar por centro de custo.
- [ ] Filtrar por faixa de valor.
- [ ] Filtrar só as divergências.
- [ ] Guardar o filtro escolhido durante a sessão.

### 20. Campos contábeis na linha do inventário

**Razão:** conta, centro de custo, valor, fornecedor e nota fiscal só aparecem na
ficha. O conferente precisa deles na lista.

- [ ] Escolher as três colunas de maior uso.
- [ ] Mostrar as colunas na linha, com opção de esconder.
- [ ] Garantir leitura em ecrã pequeno.

### 21. Foto obrigatória na confirmação

**Razão:** a regra existe na ficha e não no momento em que o ativo é confirmado.
O operador confirma e a falta só aparece depois.

- [ ] Verificar a regra antes de fechar a confirmação.
- [ ] Mostrar a pendência e o atalho para a foto.
- [ ] Testar com a regra ligada e desligada.

### 22. Troca de plaqueta

**Razão:** a divergência de plaqueta só aparece no ecrã de etiquetagem. Não há
fluxo de troca, nem registo da etiqueta antiga e da nova.

- [ ] Criar o fluxo de troca, com leitura da etiqueta antiga.
- [ ] Gravar as duas etiquetas na trilha.
- [ ] Mostrar a troca na ficha do ativo.

### 23. Camada de repositórios

**Razão:** é a fase 1 do roteiro aprovado. Sem ela, cada ecrã fala com o banco
por conta própria.

- [ ] Escolher um domínio pequeno para começar.
- [ ] Criar o repositório desse domínio.
- [ ] Trocar um ecrã e comparar com o comportamento atual.

### 24. SQLite nativo no Android

**Razão:** é a fase 3 do roteiro. Hoje o app nativo usa a base do navegador.
É o maior trabalho da lista e o de maior risco.

- [ ] Medir a base atual: tamanho, tabelas e tempo de abertura.
- [ ] Escrever o migrador com ensaio a seco.
- [ ] Escrever com as duas bases ao mesmo tempo.
- [ ] Trocar só depois de um ensaio de restauro.

---

## Fora do plano (em espera)

Itens conhecidos que ficam à espera. Entram no plano quando houver capacidade.

- [ ] Regra única de «mais recente vence» para a âncora.
- [ ] Histórico da âncora, com autor e hora.
- [ ] Fila da âncora com contagem de tentativas e recuo.
- [ ] Guardar coordenada sem unidade escolhida.
- [ ] Mostrar o estado da nuvem e o que falta subir.
- [ ] Revogar o acesso do perfil anónimo à função de nomes de unidade.
- [ ] Revisar as vistas sem regra de segurança própria.

---

## Registo de progresso

Uma linha por item fechado. Data, item, ramo, commit e o que se viu.

| Data | Item | Ramo | Commit | O que se viu |
|---|---|---|---|---|
| 2026-12-29 | 1 | `feat/diario-de-bordo-v2` | `6e4e880` | Diário de Bordo local: tabela `diario` na `version(20)` com tecto de 500 linhas, contrato e filial opcionais; botão «EXPORTAR DIÁRIO» no painel; falhas de leitura dos dois leitores e falhas de envio (recusa por ativo, fila de dados e campanha) ligadas, sem repetir a recusa já carimbada. Testes e portões verdes. Falta ensaio em aparelho. |
| 2026-12-28 | — | — | — | Agenda criada. Nenhum item fechado. |
| 2026-12-28 | 17 | — | — | Item da biometria facial acrescentado. Falta operar. |
| 2026-12-28 | 18 a 24 | — | — | Sete lacunas já escritas nos documentos entraram na agenda. |
| 2026-12-28 | 17 | `feat/biometria-tipo-e-inscricao` | ver PR | Tipo de biometria e passos de inscrição do rosto no código, com testes. Falta ensaio em aparelho. |
| 2026-12-28 | 26 | `fix/leitor-painel-nao-e-recusa` | ver PR | A leitura que abre o painel «ITEM JÁ CONFERIDO» deixou de mostrar o cartão «não gravado», e a repetição diz o motivo real. Testes e portões verdes. Falta ensaio em aparelho. |
| 2026-12-28 | 26 | `fix/leitor-painel-nao-e-recusa` | ver PR | O toque em «Repetir gravação» salta a trava de 2 s da mesma etiqueta; outra recusa mantém o cartão aberto com o motivo. Testes e portões verdes. |
| 2026-12-28 | 26 | `fix/leitor-painel-nao-e-recusa` | ver PR | Área obrigatória, leitura recebida e ativo de outra campanha deixaram de juntar o cartão «não gravado»; o cartão de recusa mostra o motivo real. Testes e portões verdes. |
| 2026-12-28 | 25 | `fix/leitor-nao-prende-a-gravar` | ver PR | O bloqueio «A GRAVAR…» ganhou prazo de 8 s, aviso próprio e sinal de leitura ocupada, com teste. Falta ensaio em aparelho. |
| 2026-12-28 | 26 | `fix/leitor-painel-nao-e-recusa` | ver PR | A consulta e a rotulagem devolvem `campo`: o leitor nativo deixa de mostrar o cartão «não gravado» na leitura que só preenche um campo. Testes e portões verdes. Falta ensaio em aparelho. |
| 2026-12-28 | 26 | `fix/leitor-painel-nao-e-recusa` | ver PR | No leitor web, «Repetir gravação» de uma leitura que só preenche um campo deixou de contar como gravada, como já acontecia no leitor nativo. Testes e portões verdes. |
| 2026-12-28 | 26 | `fix/leitor-painel-nao-e-recusa` | ver PR | A etiqueta repetida dentro de 2 s passou a mostrar um aviso só, «Leitura repetida» com o motivo real, sem o cartão âmbar «não gravado». Testes e portões verdes. |
| 2026-12-28 | 25 | `fix/leitor-painel-nao-e-recusa` | ver PR | O texto «Posicione o código dentro do quadro azul» deu lugar a «A caixa azul é só um guia», no leitor nativo e no web. Testes e portões verdes. |
| 2026-12-28 | 26 | `fix/leitor-painel-nao-e-recusa` | ver PR | O início de cada leitura limpa o motivo anterior: o cartão de recusa só mostra a razão da leitura que acabou de chegar. Testes e portões verdes. |
| 2026-12-29 | 26 | `fix/leitor-painel-nao-e-recusa` | ver PR | O motivo da câmara parada por calor deixou de mandar abrir a câmara: ela volta sozinha e o texto repete a palavra do aviso «Resfriamento Necessário». Testes e portões verdes. |
| 2026-12-29 | 26 | `fix/leitor-painel-nao-e-recusa` | ver PR | O leitor web passou a usar `classifyReadingOutcome`: a recusa mostra o cartão com o motivo e o sinal grave, como no nativo. Os textos de recusa vivem num só sítio. Testes e portões verdes. Falta ensaio em aparelho. |
| 2026-12-29 | 26 | `fix/leitor-painel-nao-e-recusa` | ver PR | A escolha do texto do cartão de «lido, não gravado» passou a uma só função (`motivoDaNaoGravacao`), usada pelos dois leitores. Comentário antigo e texto de `unsaved` corrigidos. Testes e portões verdes. |
| 2026-12-29 | 26 | `fix/leitor-painel-nao-e-recusa` | ver PR | A leitura com a auto-confirmação desligada passou a devolver `painel`: a ficha de confirmação é a única resposta e o cartão «não gravado» já não fica por cima dela nem sobrevive ao fecho. Motivo `MOTIVO_FICHA_ABERTA` removido. Testes e portões verdes. |
| 2026-12-29 | 26 | `fix/leitor-painel-nao-e-recusa` | ver PR | «Repetir gravação» passou a usar `motivoDaNaoGravacao`: sem motivo mostra o texto da recusa, e uma leitura sem gravação mostra «lido, não gravado». `MOTIVO_TEXTO_FIXO` saiu. Testes e portões verdes. |
| 2026-12-29 | 26 | `fix/leitor-painel-nao-e-recusa` | ver PR | Revisão com olhos frescos dessa alteração: comentário do `handleScan` deixou de repetir a lista de painéis (já está em `scanOutcome`), comentário da ficha encurtado, parágrafo de `panel` recomposto e `limparMotivoDaLeitura` retirado do teste (o `handleScan` já limpa no início). Sem mudança de comportamento. Testes e portões verdes. |
