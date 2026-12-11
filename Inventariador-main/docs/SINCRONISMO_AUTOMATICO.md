# Sincronismo automático e contínuo, sem senha do utilizador

Documento de decisão. Responde ao pedido: o envio e a descida de dados não
podem depender de autenticação com e-mail e senha do operador.

---

## 1. O problema

Hoje o envio para a nuvem usa o token do Supabase Auth (JWT de utilizador). Sem
token, o PostgREST trata o pedido como `anon` e o RLS de `assets` responde
`42501 permission denied`. É por desenho: o `assets` só é visível a
`authenticated` (decisão #204).

Consequências práticas:

- o token nasce de um login com senha; se a senha local for diferente da senha
  da nuvem, não há token;
- o token expira (~1 h) e depende do refresh token guardado no aparelho;
- logout, limpeza de dados ou reinstalação apagam a sessão;
- o operador de campo não tem de saber (nem deve usar) credenciais de nuvem para
  inventariar.

Sincronismo "full time" tem de funcionar com o telefone na mão do auditor, sem
ele pensar em login.

## 2. O que já existe e se mantém

| Peça | Estado |
|---|---|
| Fila durável de subida (`sync_outbox` com `attempts`, `next_attempt_at`) | existe |
| Envio só do pendente (`_is_synced != 1`) | existe |
| Ciclo oculto de 60 s + evento `online` + retoma ao primeiro plano | existe |
| Conflito por campo na subida (conferência e GPS) | existe |
| Descida delta por checkpoint `[contrato|filial]` | existe |
| Tempo real (Supabase Realtime) + reconciliação por checkpoint | existe |
| RLS por contrato (`public.tenant_visible(tenantid)`) | existe |

O que falta é **autorizar o aparelho sem senha** e **manter essa autorização
para sempre**.

## 3. Opções estudadas

| # | Opção | Veredicto |
|---|---|---|
| A | Guardar só a sessão do utilizador (refresh token) e renovar | Não resolve. O refresh token também se perde e expira, e a sessão continua ligada a uma pessoa. |
| B | `service_role` no APK | Recusado. Quem extrair a chave escreve na base inteira. |
| C | Reabrir `assets` a `anon` | Recusado. Desfaz o RLS do #204 e expõe todos os contratos. |
| D | Chave fixa da app no build (HMAC) | Recusado. Uma chave para todos os aparelhos, impossível revogar sem novo APK. |
| E | Edge Function com chave de aparelho e `service_role` no servidor | Bom, mas exige deploy de função e um segundo caminho de sync (duplica o protocolo). |
| **F** | **Sessão anónima Supabase + inscrição do aparelho por código + RLS por aparelho** | **Escolhida.** Sem senha, sem `service_role` no APK, RLS intacto, revogável. |

## 4. Decisão

O aparelho passa a ser uma **identidade própria** na nuvem, independente da
pessoa que o usa.

1. **Sessão anónima do Supabase.** O app chama `supabase.auth.signInAnonymously()`
   na primeira utilização e guarda a sessão. Essa sessão tem JWT, `auth.uid()`,
   refresh automático e sobrevive ao reinício. (Requer ativar *Anonymous sign-ins*
   em Supabase → Authentication → Providers.)
2. **Inscrição com código de uso único.** O administrador gera um código curto
   (6 caracteres, válido 24 h) para um contrato e uma filial. O operador escreve
   o código uma vez no aparelho. A função `claim_sync_device(code)` valida o
   código e grava a linha em `sync_devices` com `user_id = auth.uid()`.
3. **RLS por aparelho.** `public.tenant_visible(tenantid)` passa a devolver
   verdadeiro também quando existe um aparelho ativo com esse contrato:
   `sync_devices.revoked = false and sync_devices.user_id = auth.uid()`.
   `assets`, `audit_logs`, `inventory_config`, `unit_configs`, `campaigns` e as
   fotos usam a mesma função — nenhuma política nova por tabela.
4. **Revogação.** O administrador marca `revoked = true`; o próximo pedido do
   aparelho recebe 0 linhas e as escritas são recusadas. Pode ainda eliminar o
   utilizador anónimo no Auth para cortar o refresh.
5. **O login do utilizador continua a existir** para a interface, RBAC e
   auditoria (quem conferiu). Deixa de ser requisito para o sync.

### Porque é seguro

- A chave é o JWT anónimo do Supabase, não uma chave da base.
- Sem inscrição válida, a sessão anónima não alcança linha nenhuma.
- O contrato e a filial ficam gravados no servidor, não no código do app.
- O código de inscrição é de uso único, com prazo, e pode ser anulado.
- Um aparelho perdido revoga-se sem tocar nos outros.

## 5. Contrato da base (SQL)

O script pronto a correr no SQL Editor é `scripts/sync-aparelho-inscricao.sql`.
Resumo do que ele cria:

```sql
-- Códigos de inscrição (gerados por um administrador dentro do app)
create table public.sync_enrollment_codes (
  code        text primary key,
  tenantid    text not null,
  filial      text not null,
  expires_at  timestamptz not null,
  used_by     uuid,
  used_at     timestamptz,
  created_by  text,
  created_at  timestamptz not null default now()
);

-- Aparelhos inscritos
create table public.sync_devices (
  user_id       uuid primary key,           -- auth.uid() da sessão anónima
  tenantid      text not null,
  filial        text not null,
  label         text,                        -- "MOTO G54 · João"
  enrolled_at   timestamptz not null default now(),
  last_seen_at  timestamptz,
  revoked       boolean not null default false
);

-- Inscrição: uma chamada, sem privilégios extra no cliente
create function public.claim_sync_device(p_code text, p_label text default null)
returns void language plpgsql security definer as $$ ... $$;

-- Regra única de alcance
create or replace function public.tenant_visible(p_tenantid text)
returns boolean ... -- perfil do utilizador OU aparelho ativo
```

As duas tabelas novas levam `revoke all ... from anon` e só a função
`claim_sync_device` é executável por `authenticated`. O `get_tenantid()` passa a
ter a inscrição do aparelho como segunda fonte: uma sessão COM perfil de
utilizador continua a mandar, por isso o aparelho nunca alarga o contrato de
ninguém.

## 6. Contrato do app

- `services/supabaseService`:
  - `garantirSessaoDoAparelho()`: devolve a sessão atual; se não houver, abre
    uma sessão anónima uma vez e guarda-a. Só corre em Base Oficial e com rede;
  - `inscreverAparelho(codigo, etiqueta)`: chama `claim_sync_device`;
  - `lerAparelhoInscrito()` e `estadoDoAparelho()`: inscrito, revogado, sem
    inscrição, sem tabela.
- `utils/aparelhoSincronismo`: normalização do código, classificação do estado e
  os textos do cartão (parte pura, testada).
- `utils/sessaoNuvem.ehSessaoDeAparelho`: o App reconhece a sessão anónima e não
  a trata como login de operador (nem no arranque nem no `onAuthStateChange`).
- O envio em massa (`syncAssetsToCloud`) abre a sessão do aparelho quando não há
  token, antes de recusar. Só falha quando não há sessão nenhuma e não há rede.
- O Gestor de Base mostra o estado: «Aparelho inscrito · CICOPAL · 010101» ou
  «Aparelho não inscrito — peça um código ao administrador».
- O aviso «entre com e-mail e senha» fica apenas para o caso sem inscrição.
- O ciclo de 60 s não muda: já lê a fila, já usa recuo e já envia só o delta.

## 7. Fases

**Fase 1 — SQL e inscrição** (bloqueia tudo o resto)
`sync_enrollment_codes`, `sync_devices`, `claim_sync_device`,
`tenant_visible`, políticas de storage. Teste de aceitação: sessão anónima sem
inscrição lê 0 linhas; com código válido lê e escreve as linhas do contrato.

**Fase 2 — Cliente (FEITA)**
Sessão de aparelho no sync, cartão de inscrição no Gestor, mensagens de estado.
Código: `garantirSessaoDoAparelho`, `inscreverAparelho`, `estadoDoAparelho`,
`utils/aparelhoSincronismo`, cartão «Sessão do Aparelho» no Gestor de Base.
Teste de aceitação: instalar, inscrever com código, conferir 1 ativo, ver a
linha na nuvem em menos de 60 s, sem escrever senha.

**Fase 3 — Administração e revogação**
Geração de códigos, lista de aparelhos, botão de revogar. Teste de aceitação:
revogar um aparelho e ver o envio dele recusado no ciclo seguinte, com os
outros a continuar.

**Fase 4 — Multi-inventariador**
Duas sessões de aparelho no mesmo contrato e filiais diferentes; edições
cruzadas; conflito por campo; sem duplicar linhas (chave `tenantid+primarykey`).

## 8. Limites e riscos

- **Reinstalar o app** cria nova sessão anónima: precisa de nova inscrição
  (novo código). O contrato não fica preso a um aparelho antigo.
- **Telemóvel perdido**: revogar no painel. Sem isso, o aparelho continua a
  escrever até a sessão ser eliminada. O painel mostra `last_seen_at`.
- **Sem rede** nada muda: a fila continua local e sobe quando o sinal volta.
- **App fechado**: o Android suspende os temporizadores da WebView. O ciclo
  corre ao abrir, ao voltar ao primeiro plano e quando a rede volta.
- **Anonymous sign-ins** tem de estar ativo no projeto; se estiver desligado, o
  app cai no comportamento atual (login de utilizador) e diz porquê.
- **Fotos** usam as mesmas políticas de storage; têm de passar também por
  `tenant_visible`.

## 9. Ganhos esperados

- Zero pedidos de senha em campo.
- Envio automático dos pendentes a cada 60 s, só do que mudou.
- Defesa do contrato mantida: nenhuma tabela reaberta a `anon`.
- Revogação por aparelho, sem novo APK.
- Auditoria: cada conferência continua com o utilizador que a fez; o aparelho
  é uma segunda marca.
