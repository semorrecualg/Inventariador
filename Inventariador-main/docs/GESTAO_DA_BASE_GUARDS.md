# GESTÃO DA BASE — regra única de guardas

Fonte única de decisão: `src/utils/gestaoBaseGuards.ts`, travada por
`src/__tests__/gestaoBaseGuards.test.ts`.

## Matriz (quem vê o quê)

| Porta | Guarda | Quem passa |
|---|---|---|
| Overlay PAINEL DE CONTROLE — a GESTÃO DA BASE (abrir) | `canSeeGestaoDaBaseOverlay` | ADMIN/MASTER (+DEMOS) e AUDITOR |
| Secção «Base» | `canSeeSeccaoBase` | ADMIN/MASTER (+DEMOS) e super-admin |
| Gestão e Manutenção | `canOpenGestaoManutencao` | ADMIN/MASTER (+DEMOS) |
| ABRIR O GESTOR DE BASE (porta direta) | `canOpenGestorBase` | ADMIN/MASTER e super-admin |
| Filiais | `canOpenFiliais` | ADMIN/MASTER (+DEMOS) |
| Histórico de Cargas | `canOpenHistoricoCargas` | ADMIN/MASTER e super-admin |
| Licenças | `canOpenLicencas` | ADMIN/MASTER e super-admin |
| Secção «Auditoria e rastreio» + Auditoria | `canSeeAuditoria` | AUDITOR e ADMIN/MASTER |
| Hub: CONCILIAÇÃO / ASSINATURA | `isAuditor` (via `canSeeAuditoria`) | AUDITOR e ADMIN/MASTER |
| Hub: MAPA DE CALOR (só no hub, nunca na Base) | `canSeeMapaCalorHub` (≡ auditoria) | AUDITOR e ADMIN/MASTER |
| Contrato: ver liberação da unidade | `canSeeLiberacaoUnidade` | auditor só-campo e ADMIN/MASTER |
| Contrato: administrar / saída p/ o Gestor | `canAdministrarBase` | igual ao Gestor |

Primitivas (não duplicar nos componentes): `isAdminUser` e `isAuditorUser`
(`src/services/rbacService.ts`), `canAccessDatabaseManager`
(`src/utils/authUtils.ts`), `isFieldAuditorRole` (`src/utils/roles.ts`).

## Onde cada guarda vive

- `src/components/MainMenu.tsx`: overlay PAINEL DE CONTROLE (a GESTÃO DA BASE: secção Base,
  Gestão e Manutenção, Gestor direto, Filiais, Histórico, Licenças,
  Auditoria) e hub AUDITORIA INTELIGENTE (Conciliação, Mapa de Calor,
  Assinatura). O MAPA vive só no hub — nunca na Base.
- `src/components/WorkContextSelector.tsx`: contrato (liberação da unidade,
  filiais da base para ADMIN/MASTER, saída para o Gestor sem contrato).

## Nome no ecrã (item 4: nome único)

PAINEL DE CONTROLE é o nome único no ecrã: título do cartão do contrato
(`WorkContextSelector`) e título do overlay (`MainMenu`). GESTÃO DA BASE
é o nome do conceito (matriz, guardas, testes, este documento).

## Divergências intencionais (não corrigir sem decisão)

- DEMO/MOBILE_SINGLE são `isAdmin` mas NÃO abrem o Gestor/Histórico/Licenças.
- `isSuperAdmin` com email comum abre o Gestor/Histórico/Licenças e a secção
  Base, mas NÃO a Gestão e Manutenção/Filiais.

## Para mudar uma porta

Editar `src/utils/gestaoBaseGuards.ts` + o teste, nunca os componentes.
