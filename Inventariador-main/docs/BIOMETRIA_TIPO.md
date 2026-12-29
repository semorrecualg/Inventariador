# Biometria — tipo detetado e inscrição do rosto

> Fluxo do item 17 da [`AGENDA_EXCELENCIA.md`](AGENDA_EXCELENCIA.md).
> Estado: feito no código, **sem ensaio em telemóvel**.

## 1. O problema

A biometria já funcionava, mas o app falava só de «digital». O ícone era de
impressão digital e o texto nunca nomeava o rosto. O plugin devolvia o tipo
detetado e ninguém o lia. Quem tinha o rosto inscrito via um pedido de digital.

## 2. O que o app faz agora

| Ecrã | O que mostra |
|---|---|
| Cadastro | Tipo real do aparelho, com ícone e gesto: Rosto, Digital ou Íris |
| Cadastro | Passos para inscrever o rosto, quando o aparelho usa outro gesto |
| Desbloqueio | Tipo real antes do pedido, e o gesto durante o pedido |

O tipo vem de `checkNativeBiometry()`, que lê `biometryType` do plugin. A
tradução vive em `src/utils/biometriaTipo.ts`; os testes em
`src/__tests__/biometriaTipo.test.ts` cobrem os nomes dos dois sistemas e o
caso sem resposta.

**Regra:** o app nunca promete um gesto que o aparelho não verifica. Sem tipo
conhecido, mostra o texto genérico.

## 3. Inscrever o rosto

O plugin `@aparajita/capacitor-biometric-auth` não tem função para abrir o ecrã
de inscrição do sistema. Por isso a tela mostra os passos escritos:

- iPhone: Ajustes → Face ID e código → Configurar Face ID.
- Android: Definições → Segurança → Biometria → Rosto.

Depois de inscrever, o utilizador volta ao app. A tela lê o tipo outra vez ao
regressar (`visibilitychange` e `focus`), sem reiniciar o app, e confirma
«Rosto detetado».

## 4. O que falta

1. **Abrir o ecrã do sistema a partir do app.** Exige código nativo novo (um
   plugin pequeno ou uma sobreposição em `android-overlay/`). O
   `AGENTS.md` proíbe mexer na topologia sem tarefa própria.
2. **Rosto fraco em Android.** O sistema recusa rostos de segurança baixa. O
   app mostra o motivo genérico; falta o texto próprio para este caso.
3. **Limpar a marca local** quando a biometria do sistema desaparece ou muda.
4. **Ensaio em aparelho.** Nada foi visto num telemóvel.

## 5. Ensaio de campo

| Caso | O que confirmar |
|---|---|
| Aparelho só com rosto | O ecrã diz «Rosto» e o pedido usa o rosto |
| Aparelho só com digital | O ecrã diz «Digital» e oferece os passos |
| Aparelho com os dois | O ecrã diz o que o sistema escolheu |
| Rosto inscrito depois | «Verificar» reconhece sem reiniciar |
| Óculos, máscara, luz fraca | A recusa não prende: há «Tentar novamente» e senha |
| Senha | Funciona em todos os casos |

Registar o resultado na agenda, no item 17.
