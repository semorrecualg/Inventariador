/**
 * O ESPELHAMENTO EM MASSA DO SRE TEM DE MARCAR O LOCAL
 * ============================================================================
 * Sintoma de campo: o painel SRE dizia «Espelhamento concluído: 12088 ativos
 * sincronizados na Nuvem (Supabase)» e o cartão continuava a dizer «7.369 ativos
 * para a Base Oficial», com o «Sincronizar agora» a repetir os mesmos registos.
 *
 * O contador (`getUnsyncedAssetsCount`) lê `_is_synced = 0` em `local_assets`.
 * `syncAssetsToCloud` sobe as linhas mas não escreve esse selo; só
 * `syncAssetsToCloudAndMark` (→ `markAssetsSynced`) o faz nos dois espelhos.
 * Estes testes prendem o caminho do Gestor a essa variante.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ler = (relativo: string): string =>
  readFileSync(resolve(process.cwd(), relativo), 'utf8');

const gestor = ler('src/screens/DatabaseManagerScreen.tsx');

describe('espelhamento em massa do Gestor — marca o local como sincronizado', () => {
  it('usa a variante que marca `_is_synced = 1` e não a variante crua', () => {
    expect(gestor).toContain('const syncedIds = await syncAssetsToCloudAndMark(');
    expect(gestor).not.toContain('await syncAssetsToCloud(');
  });

  it('importa a variante de marcação do serviço da nuvem', () => {
    expect(gestor).toContain('syncAssetsToCloudAndMark');
    const imports = gestor.split('\n').filter((linha) => linha.includes("from '../services/supabaseService'"));
    expect(imports.join('\n')).toContain('syncAssetsToCloudAndMark');
    expect(imports.join('\n')).not.toMatch(/\bsyncAssetsToCloud\b(?!AndMark)/);
  });

  it('diz no log quantos ativos ficaram marcados neste aparelho', () => {
    expect(gestor).toContain('ativos marcados como sincronizados neste aparelho');
  });
});

describe('a variante de marcação continua a ser a única que escreve o selo', () => {
  const servico = ler('src/services/supabaseService.ts');

  it('`syncAssetsToCloudAndMark` marca pelos `primarykey` dos ativos aceites', () => {
    const inicio = servico.indexOf('export const syncAssetsToCloudAndMark');
    expect(inicio).toBeGreaterThan(-1);
    const corpo = servico.slice(inicio, inicio + 1600);
    expect(corpo).toContain('await syncAssetsToCloud(assets, tenantid, onProgress)');
    expect(corpo).toContain('await sqliteService.markAssetsSynced(keys)');
  });

  it('`markAssetsSynced` escreve nos dois espelhos', () => {
    const sqlite = ler('src/services/sqliteService.ts');
    const inicio = sqlite.indexOf('public async markAssetsSynced');
    expect(inicio).toBeGreaterThan(-1);
    const corpo = sqlite.slice(inicio, inicio + 1600);
    expect(corpo).toContain("db.ativos.where('primarykey').anyOf(keys).modify(marcar)");
    expect(corpo).toContain("db.local_assets.where('primarykey').anyOf(keys).modify(marcar)");
  });
});
