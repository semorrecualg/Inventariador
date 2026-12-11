/**
 * O PENDENTE QUE JÁ ESTÁ NA NUVEM NÃO ESPERA POR UM CLIQUE
 * ============================================================================
 * Sintoma de campo: a tabela `assets` e o aparelho diziam o mesmo (12.088 em
 * cada lado) e o cartão continuava a mostrar milhares de pendentes, porque o
 * selo `_is_synced = 0` só se apagava com um toque do operador em «ENVIAR».
 *
 * A reconciliação automática fecha esse buraco — mas só quando o registo local é
 * IGUAL ao que já está na nuvem. Estes testes travam a regra: um ativo com
 * trabalho local mais recente continua pendente, e um ativo sem nada a enviar
 * fica sincronizado.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ativoJaNaNuvem, projecaoDoEnvio } from '../utils/ativoJaNaNuvem';

const ler = (relativo: string): string =>
  readFileSync(resolve(process.cwd(), relativo), 'utf8');

const registo = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'PK-1',
  tenantid: 'CICOPAL',
  filial: '010101 CICOPAL GO',
  primarykey: 'PK-1',
  etiqueta: '000420',
  status: 'PENDENTE',
  qt: 1,
  descricaodoativo: 'CHAVE FECHADORA',
  serial: '',
  _conferido: 0,
  _is_synced: 0,
  _is_deleted: 0,
  ...over
});

/** Linha da nuvem montada a partir da projeção do registo local. */
const nuvemDo = (local: Record<string, unknown>): Record<string, unknown> => ({
  tenantid: 'CICOPAL',
  primarykey: 'PK-1',
  ...projecaoDoEnvio(local)
});

describe('ativoJaNaNuvem — regra da reconciliação automática', () => {
  it('registo igual ao que a nuvem tem: já está lá', () => {
    const local = registo();
    expect(ativoJaNaNuvem(local, nuvemDo(local))).toBe(true);
  });

  it('sem linha na nuvem não há nada a marcar', () => {
    expect(ativoJaNaNuvem(registo(), null)).toBe(false);
    expect(ativoJaNaNuvem(registo(), undefined)).toBe(false);
  });

  it('conferência feita neste aparelho e ainda fora da nuvem continua pendente', () => {
    const local = registo({ _conferido: 1, _auditor: 'semorr@gmail.com', _dataLeitura: '2026-12-11T10:00:00Z' });
    // A nuvem ainda tem o ativo por conferir: marcar aqui perderia a leitura.
    expect(ativoJaNaNuvem(local, nuvemDo(registo()))).toBe(false);
  });

  it('local encontrado no campo e ausente na nuvem continua pendente', () => {
    const local = registo({ _localMaster: 'CORREDOR B' });
    expect(ativoJaNaNuvem(local, nuvemDo(registo()))).toBe(false);
    expect(ativoJaNaNuvem(local, nuvemDo(local))).toBe(true);
  });

  it('texto e quantidade diferentes continuam pendentes', () => {
    const cloud = nuvemDo(registo());
    expect(ativoJaNaNuvem(registo({ descricaodoativo: 'OUTRA COISA' }), cloud)).toBe(false);
    expect(ativoJaNaNuvem(registo({ qt: 3 }), cloud)).toBe(false);
    expect(ativoJaNaNuvem(registo({ etiqueta: '999999' }), cloud)).toBe(false);
  });

  it('exclusão local contra linha viva na nuvem continua pendente (o envio decide)', () => {
    const cloud = nuvemDo(registo());
    expect(ativoJaNaNuvem(registo({ _is_deleted: 1 }), cloud)).toBe(false);
  });

  it('coluna que o envio não leva não impede a marcação', () => {
    // Sem GPS e sem área o upsert não toca nessas colunas: nada se perde.
    const local = registo({ latitude: null, longitude: null });
    const cloud = { ...nuvemDo(local), gps_lat: -16.6, gps_lng: -49.2 };
    expect(ativoJaNaNuvem(local, cloud)).toBe(true);
  });

  it('a caixa do texto não separa o que é o mesmo dado', () => {
    const local = registo({ descricaodoativo: 'chave fechadora' });
    const cloud = nuvemDo(registo({ descricaodoativo: 'CHAVE FECHADORA' }));
    expect(ativoJaNaNuvem(local, cloud)).toBe(true);
  });
});

describe('reconciliação automática — encaixe no ciclo de fundo', () => {
  const timer = ler('src/hooks/useBackgroundSyncTimer.ts');
  const servico = ler('src/services/syncService.ts');

  it('o ciclo de fundo chama a reconciliação sem o operador tocar em «Enviar»', () => {
    expect(timer).toContain('reconciliarPendentesNaNuvem');
    expect(timer).toContain('await reconciliarPendentesNaNuvem()');
  });

  it('a reconciliação só marca com o selo local (`markAssetsSynced`) e não reenvia', () => {
    const inicio = servico.indexOf('export const reconciliarPendentesNaNuvem');
    expect(inicio).toBeGreaterThan(-1);
    const corpo = servico.slice(inicio, inicio + 6500);
    expect(corpo).toContain('await sqliteService.markAssetsSynced(chaves)');
    expect(corpo).not.toContain('.upsert(');
    // Compara campo a campo antes de marcar: um pendente com trabalho local
    // mais recente continua na fila.
    expect(corpo).toContain('ativoJaNaNuvem(registo, porChave.get(chave))');
    // Base Oficial, rede e sessão: sem qualquer um deles o ciclo não corre.
    expect(corpo).toContain('canPushToCloud()');
    expect(corpo).toContain('navigator.onLine');
    expect(corpo).toContain("=== 'ausente'");
  });
});
