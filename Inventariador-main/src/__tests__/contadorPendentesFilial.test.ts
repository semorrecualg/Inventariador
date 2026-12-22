// @vitest-environment jsdom
// ============================================================================
// contadorPendentesFilial.test.ts — o contador dos «Ativos Pendentes»
//
// O contador comparava a filial do registo com a da sessão como texto cru e o
// ciclo de envio usava `filialMatchesSession` (`matchUnitKeys`). Com a sessão
// em `010101 CICOPAL GO` e as linhas em `010101` (ou ao contrário) o ecrã dizia
// «Ativos Pendentes: 0» e desactivava «Sincronizar Agora» — com o envio a
// aceitar os mesmos registos. O contador passa a usar a mesma regra do envio.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { db } from '../services/sqliteService';
import { getUnsyncedAssetsCount } from '../services/syncService';

const linha = (over: Record<string, unknown> = {}) => ({
  id: 'PK-1',
  primarykey: 'PK-1',
  tenantid: 'CICOPAL',
  filial: '010101',
  etiqueta: '004229',
  status: 'CONFERIDO',
  _is_synced: 0,
  _is_deleted: 0,
  ...over,
});

const sessao = (filial: string) => {
  localStorage.setItem(
    'gbr_user_session',
    JSON.stringify({ id: 'u-1', email: 'a@b.c', tenantid: 'CICOPAL' })
  );
  sessionStorage.setItem('filial', filial);
  localStorage.setItem('filial', filial);
};

describe('getUnsyncedAssetsCount — a filial da linha e a da sessão', () => {
  beforeEach(async () => {
    await db.local_assets.clear();
    await db.ativos.clear();
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('conta o pendente com a sessão escrita por extenso e a linha só pelo código', async () => {
    sessao('010101 CICOPAL GO');
    await db.local_assets.put(linha() as never);

    await expect(getUnsyncedAssetsCount()).resolves.toBe(1);
  });

  it('conta o pendente com a sessão só pelo código e a linha por extenso', async () => {
    sessao('010101');
    await db.local_assets.put(linha({ filial: '010101 CICOPAL GO' }) as never);

    await expect(getUnsyncedAssetsCount()).resolves.toBe(1);
  });

  it('não conta a filial de outro código nem o activo apagado', async () => {
    sessao('010101 CICOPAL GO');
    await db.local_assets.bulkPut([
      linha({ id: 'OUTRA-FILIAL', primarykey: 'OUTRA-FILIAL', filial: '010105 CICOPAL PA' }) as never,
      linha({ id: 'OUTRO-CONTRATO', primarykey: 'OUTRO-CONTRATO', tenantid: 'GRUPOCISCO' }) as never,
      linha({ id: 'JA-SINCRONIZADO', primarykey: 'JA-SINCRONIZADO', _is_synced: 1 }) as never,
    ]);

    await expect(getUnsyncedAssetsCount()).resolves.toBe(0);
  });

  it('sem sessão conta o que está pendente no aparelho (comportamento antigo)', async () => {
    await db.local_assets.put(linha({ filial: 'U1' }) as never);

    await expect(getUnsyncedAssetsCount()).resolves.toBe(1);
  });

  it('conta sem trazer as linhas inteiras para a memória', async () => {
    sessao('010101');
    await db.local_assets.bulkPut([
      linha() as never,
      linha({ id: 'PK-2', primarykey: 'PK-2' }) as never,
    ]);
    const toArraySpy = vi.spyOn(db.local_assets, 'toArray');

    await expect(getUnsyncedAssetsCount()).resolves.toBe(2);
    expect(toArraySpy).not.toHaveBeenCalled();
  });
});

describe('ligação real — o contador usa a mesma regra do envio', () => {
  const srcRoot = join(process.cwd(), 'src');
  const semComentarios = (codigo: string): string =>
    codigo.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

  it('`contarPendentesParaEnvio` compara a filial com `filialMatchesSession`', () => {
    const codigo = semComentarios(
      readFileSync(join(srcRoot, 'services/syncService.ts'), 'utf8')
    );
    const inicio = codigo.indexOf('export const contarPendentesParaEnvio');
    expect(inicio).toBeGreaterThan(-1);
    const fim = codigo.indexOf('const contarPendentesDoReenvio');
    expect(fim).toBeGreaterThan(inicio);
    const contador = codigo.slice(inicio, fim);

    expect(contador).toContain('filialMatchesSession(');
    expect(contador).not.toContain(
      "String(record.filial || record._unitid || '').trim().toUpperCase() === filialClean"
    );
    // Uma conta só: o número do cartão sai da mesma função.
    expect(contador).toContain('contarPendentesParaEnvio()');
  });

  it('o selo do cabeçalho lê a MESMA conta do cartão', () => {
    const selo = semComentarios(
      readFileSync(join(srcRoot, 'components/SyncBadge.tsx'), 'utf8')
    );
    expect(selo).toContain('contarPendentesParaEnvio');
    expect(selo).not.toContain('contarPendentesDoAparelho');
  });
});
