// @vitest-environment jsdom
// ============================================================================
// gpsSobreviveAoBuffer.test.ts
//
// O GPS é o ÚNICO campo que chega depois do commit: a conferência grava o
// registo (bufferizado) e `enrichAssetWithGps` só faz o patch da posição
// segundos mais tarde, quando o sensor entrega a leitura. Os dois escritores de
// buffer reescrevem a linha com o snapshot tirado ANTES da leitura, e o ponto
// desaparecia — a ficha voltava a `LATITUDE ---`.
//
// Estes casos travam a regra: um snapshot atrasado não apaga a coordenada que a
// linha já tem, e o ponto mais recente é o que fica.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { db, sqliteService } from '../services/sqliteService';
import { localDb } from '../services/localDbService';

const ativo = (over: Record<string, unknown> = {}) => ({
  id: 'PK-1',
  primarykey: 'PK-1',
  tenantid: 'CICOPAL',
  filial: '010101 CICOPAL GO',
  etiqueta: '000123',
  tag: '000123',
  status: 'Em uso',
  qt: 1,
  descricaodoativo: 'Ativo de prova',
  endereco: '152200 PRODUCAO',
  currentCampaignId: 'CAMP-1',
  // A linha que vem da base traz o par vazio nesta grafia (`mapAssetToDbRow`).
  latitude: null,
  longitude: null,
  _is_synced: 0,
  _is_deleted: 0,
  _conferido: 0,
  ...over
});

const PONTO = {
  latitude: -15.7942,
  longitude: -47.8825,
  gps_lat: -15.7942,
  gps_lng: -47.8825,
  _gps_accuracy: 12,
  _gps_source: 'sensor',
  _gps_at: '2026-11-28T10:00:00.000Z'
};

describe('o ponto de GPS não se perde nos buffers de escrita', () => {
  beforeEach(async () => {
    await db.ativos.clear();
    await db.local_assets.clear();
    await db.audit_logs.clear();
    localDb.assets._mutationBuffer = [];
    await sqliteService.flushFieldChanges();
  });

  it('o flush do buffer de ativos não apaga a leitura que chegou depois', async () => {
    await localDb.assets.add(ativo() as never);

    // Conferência pela ficha: nenhum campo normal muda, só a marca `_conferido`.
    // Esse é o caminho que passa pelo `put` bufferizado (flush só aos 10).
    await localDb.assets.put(ativo({ _conferido: 1, _dataLeitura: '2026-11-28T10:00:01.000Z' }) as never);

    await sqliteService.patchAsset('CICOPAL', 'PK-1', PONTO);
    expect((await db.ativos.get(['CICOPAL', 'PK-1']))?.latitude).toBeCloseTo(-15.7942);

    // O auditor confere mais nove itens: o buffer enche e faz `bulkPut` do
    // snapshot antigo do PK-1.
    for (let i = 2; i <= 10; i += 1) {
      await localDb.assets.put(ativo({ id: `PK-${i}`, primarykey: `PK-${i}`, etiqueta: `00012${i}` }) as never);
    }

    const linha = await db.ativos.get(['CICOPAL', 'PK-1']);
    expect(linha?.latitude).toBeCloseTo(-15.7942);
    expect(linha?.longitude).toBeCloseTo(-47.8825);
    expect(linha?._gps_source).toBe('sensor');
    expect(linha?.primarykey).toBe('PK-1');
  });

  it('o flush do buffer de campos não apaga a leitura que chegou depois', async () => {
    await db.ativos.put(ativo() as never);
    await db.local_assets.put(ativo() as never);

    // O auditor também mudou o endereço: esse caminho vai pelo buffer de campos.
    const editado = ativo({ endereco: '152200 PRODUCAO - PV2 BATATA HEAD' });
    sqliteService.bufferFieldChange(editado, 'endereco', '152200 PRODUCAO', '152200 PRODUCAO - PV2 BATATA HEAD', 'auditor@gbr');

    await sqliteService.patchAsset('CICOPAL', 'PK-1', PONTO);
    await sqliteService.flushFieldChanges();

    const linha = await db.ativos.get(['CICOPAL', 'PK-1']);
    expect(linha?.latitude).toBeCloseTo(-15.7942);
    expect(linha?.longitude).toBeCloseTo(-47.8825);
    // A alteração do campo continua a ser gravada.
    expect(linha?.endereco).toBe('152200 PRODUCAO - PV2 BATATA HEAD');
  });

  it('um snapshot sem leitura não apaga o ponto mais recente da linha', async () => {
    await db.ativos.put(ativo({ ...PONTO, _gps_at: '2026-11-28T09:00:00.000Z' }) as never);
    await db.local_assets.put(ativo({ ...PONTO, _gps_at: '2026-11-28T09:00:00.000Z' }) as never);

    const pontoNovo = { latitude: -16.0, longitude: -48.0, gps_lat: -16.0, gps_lng: -48.0 };
    await sqliteService.patchAsset('CICOPAL', 'PK-1', { ...pontoNovo, _gps_at: '2026-11-28T11:00:00.000Z' });

    // Snapshot ANTIGO (sem ponto nenhum) que chega depois: não apaga nada.
    await localDb.assets.put(ativo({ _conferido: 1, _dataLeitura: '2026-11-28T08:00:00.000Z' }) as never);
    for (let i = 2; i <= 10; i += 1) {
      await localDb.assets.put(ativo({ id: `PK-${i}`, primarykey: `PK-${i}`, etiqueta: `00012${i}` }) as never);
    }

    const linha = await db.ativos.get(['CICOPAL', 'PK-1']);
    expect(linha?.latitude).toBeCloseTo(-16.0);
    expect(linha?.longitude).toBeCloseTo(-48.0);
  });
});
