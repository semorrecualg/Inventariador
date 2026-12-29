// src/__tests__/schemaBaseline.test.ts
// CONTRATO DE CONGELAMENTO DO SCHEMA LOCAL (Fase 0 — docs/MIGRACAO_HIBRIDA.md).
//
// Trava o baseline canônico `InventoryLocalStore` v9:
//  - `db.verno === 9`
//
// A chave composta `[tenantid+primarykey]` foi aplicada na cadeia v6→v7
// (v6: DROP + backup; v7: RECREATE + restauração — o Dexie não permite trocar
// a chave primária num único upgrade).
//  - conjunto exato das 10 tabelas Dexie
//  - assinatura de chave primária + índices de cada tabela (order-insensitive)
//  - os 21 canônicos do contrato de carga presentes em DB_ASSET_COLUMNS
//
// v6 = chave primária COMPOSTA `[tenantid+primarykey]` nas 3 tabelas de ativos
// (o tenantid é o muro entre contratos — mesma regra da nuvem com PK (tenantid, id)).
// `primarykey` passou de chave primária para ÍNDICE. v5 (Fase C4) não mudou a
// estrutura; a etapa de DADOS (normalização) segue no upgrade do v5.
// v8 = tabela `asset_cleanup_backups` (backup da limpeza de cópias exatas do
// Gestor de Base). Tabela NOVA — nenhuma tabela existente muda de assinatura.
// v9 = tabela `sync_outbox` (fila de subida durável da Fase 1: tentativas,
// recuo e ordem por ativo). Tabela NOVA — as 10 anteriores ficam intactas.
// v12 = reparação ÚNICA da fila da conta 131105001 (etapa de dados, sem
// mudança estrutural): os ativos carimbados como sincronizados sem envio
// voltam a pendentes para subirem normalmente.
// v13 = índices da ETIQUETA (`etiqueta`, `[etiqueta+filial]`,
// `[etiqueta+_unitid]`) nas 2 tabelas de ativos — a leitura do scanner deixou
// de varrer a tabela inteira. Nenhuma chave/coluna muda; só índices novos.
// v14 = índice `_syncPaused` em `audit_logs` — a contagem dos eventos postos
// de lado (cartão global, a cada 5 s) deixou de abrir a tabela inteira. Só um
// índice novo; nenhuma chave/coluna muda.
// v15 = índice `_synced` em `audit_logs` — a contagem da fila activa também
// deixou de abrir a tabela inteira. A etapa de dados carimba `_synced = 0` nos
// eventos antigos sem o campo (é o estado que a fila já lhes dava).
// v16 = índice composto `[_synced+updated_at]` — a escolha do lote da fila
// passou a ler os pendentes já por idade, sem `filter` sobre a tabela.
// v17 = índices da CONTAGEM DO PAINEL (`[_pVivo+_pConf+_pDiv]` e
// `[_pFilial+_pVivo+_pConf+_pDiv]`) em `ativos`, com os quatro campos derivados
// (`_pVivo`, `_pConf`, `_pDiv`, `_pFilial`) carimbados nas linhas antigas pela
// etapa de dados. `local_assets` não muda: esta contagem só lê `ativos`.
// v18 = índices da UNIDADE (`_pUnid`, `_pCod`) nas 2 tabelas de ativos, com os
// dois campos derivados carimbados nas linhas antigas pela etapa de dados. A
// tela da unidade deixou de ler as linhas do contrato e de filtrar em memória.
// v19 = tabela `sync_sessions` (recibo da sessão de sincronização, F2). Tabela
// NOVA — as 10 anteriores ficam intactas.
// v20 = tabela `diario` (Diário de Bordo local: hora, ação, ativo, mensagem,
// versão, com tecto de linhas). Tabela NOVA — as 11 anteriores ficam intactas.
// Referência congelada: docs/SCHEMA_BASELINE.md.
// Qualquer evolução do schema exige nova version(n) no InventoryDexieDatabase,
// atualização do doc E deste contrato.
import { describe, it, expect } from 'vitest';
import type { Table } from 'dexie';
import { db } from '../services/sqliteService';
import { DB_ASSET_COLUMNS } from '../constants/schema';

/** Serializa o keyPath (string | string[] | undefined) para a notação canônica Dexie. */
function keyPathString(keyPath: string | string[] | undefined): string {
  if (keyPath === undefined) return '';
  return Array.isArray(keyPath) ? `[${keyPath.join('+')}]` : String(keyPath);
}

/** Assinatura da tabela: primária (+auto) seguida dos índices declarados. */
function tableSignature(table: Table): string {
  const prim = table.schema.primKey;
  const pk = (prim.auto ? '++' : '') + keyPathString(prim.keyPath);
  const indexes = table.schema.indexes
    .map((i) => keyPathString(i.keyPath))
    .sort();
  return [pk, ...indexes].join(', ');
}

/** Comparação order-insensitive (a ordem dos índices declarados não é contrato). */
function normalize(sig: string): string {
  return sig
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .sort()
    .join(', ');
}

// Baseline congelado (docs/SCHEMA_BASELINE.md §2) — schema v19: chave primária
// composta `[tenantid+primarykey]` nas 2 tabelas de ativos; `primarykey` e
// `etiqueta` (`[etiqueta+filial]`, `[etiqueta+_unitid]`) são índices. `assets`
// saiu na v11 (A.3a.4; a v10 resgatou o que só lá existia).
const BASELINE: Record<string, string> = {
  sync_sessions: 'id, tenantid, abertaEm',
  diario: '++id, hora',
  local_assets: '[tenantid+primarykey], primarykey, [tenantid+filial], filial, _is_synced, etiqueta, [etiqueta+filial], [etiqueta+_unitid], _pUnid, _pCod',
  ativos: '[tenantid+primarykey], primarykey, [tenantid+filial], filial, _is_synced, etiqueta, [etiqueta+filial], [etiqueta+_unitid], [_pVivo+_pConf+_pDiv], [_pFilial+_pVivo+_pConf+_pDiv], _pUnid, _pCod',
  audit_logs: 'id, updated_at, _syncPaused, _synced, [_synced+updated_at]',
  campaigns: 'id, tenantid',
  SYSTEM_CONTEXT: 'key',
  unit_configs: 'id, filial',
  campaign_snapshots: 'id, campaign_id',
  addresses: '++id, [tenantid+filial], codigo_endereco, setor, bloco, _is_synced',
  asset_cleanup_backups: '++seq, cleanup_id, kind',
  sync_outbox: 'key, primarykey, tenantid, status, next_attempt_at'
};

// Contrato do loader: exatamente 21 colunas canônicas (nome e ordem fixas,
// tenantid na posição 0 — docs/ARCHITECTURE.md §7.2).
const LOADER_CONTRACT_21 = [
  'tenantid', 'filial', 'status', 'etiqueta', 'qt',
  'descricaodoativo', 'serial', 'dataaqusic', 'cnpj', 'nomefornecedor',
  'notafiscal', 'endereco', 'registro', 'subreg', 'databaixa',
  'contacontabil', 'primarykey', 'centrodecusto', 'vlraquisic', 'sn1_recno', 'sn3_recno'
];

describe('schemaBaseline — congelamento do InventoryLocalStore (Fase 0)', () => {
  it('banco canônico `InventoryLocalStore` na versão de schema v20', () => {
    expect(db.name).toBe('InventoryLocalStore');
    expect(db.verno).toBe(20);
  });

  it('conjunto exato de 12 tabelas (sem tabelas órfãs nem faltantes)', () => {
    const names = db.tables.map((t) => t.name).sort();
    expect(names).toEqual(Object.keys(BASELINE).sort());
  });

  it('assinatura de chave primária + índices de cada tabela corresponde ao baseline', () => {
    for (const table of db.tables) {
      expect(normalize(tableSignature(table)), `tabela: ${table.name}`).toBe(
        normalize(BASELINE[table.name])
      );
    }
  });

  it('DB_ASSET_COLUMNS contém os 21 canônicos do contrato de carga', () => {
    for (const col of LOADER_CONTRACT_21) {
      expect(DB_ASSET_COLUMNS, `coluna do contrato ausente: ${col}`).toContain(col);
    }
  });
});
