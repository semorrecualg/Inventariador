// @vitest-environment jsdom
// ============================================================================
// ancoraLatLngEspelho.test.ts — o espelho `localDb.unitConfigs.toArray()`
// devolve lat/lng REAIS da âncora.
//
// Antes devolvia sempre lat: 0, lng: 0, radius_meters: 0 e o tenant da sessão.
// Quem lia o espelho (ex.: `fetchUnitConfigs` quando o localStorage estava
// vazio) ficava com a filial «sem âncora» mesmo com a posição guardada no
// aparelho.
// ============================================================================
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { localDb } from '../services/localDbService';
import { db, sqliteService } from '../services/sqliteService';

beforeEach(async () => {
  await db.unit_configs.clear();
  sessionStorage.clear();
  sessionStorage.setItem('tenantid', 'CICOPAL');
});

describe('localDb.unitConfigs.toArray — âncora real', () => {
  it('devolve lat/lng/raio/tenantid gravados pelo espelho put', async () => {
    await localDb.unitConfigs.put({
      tenantid: 'CICOPAL',
      filial: '010101 CICOPAL GO',
      unit_id: '010101 CICOPAL GO',
      lat: -16.706719,
      lng: -49.106422,
      radius_meters: 500,
      is_active: true
    });

    const [cfg] = await localDb.unitConfigs.toArray();

    expect(cfg.filial).toBe('010101 CICOPAL GO');
    expect(Number(cfg.lat)).toBeCloseTo(-16.706719);
    expect(Number(cfg.lng)).toBeCloseTo(-49.106422);
    expect(cfg.radius_meters).toBe(500);
    expect(cfg.tenantid).toBe('CICOPAL');
    expect(cfg.is_active).toBe(true);
  });

  it('devolve a âncora gravada pelo sqliteService.saveUnitConfigs com proveniência', async () => {
    await sqliteService.saveUnitConfigs([{
      tenantid: 'CICOPAL',
      filial: '010201 SNACKS PA',
      lat: -1.3555577,
      lng: -48.252235,
      radius_meters: 300,
      is_active: true,
      source: 'manual'
    }]);

    const cfg = (await localDb.unitConfigs.toArray()).find(c => c.filial === '010201 SNACKS PA');

    expect(cfg).toBeTruthy();
    expect(Number(cfg?.lat)).toBeCloseTo(-1.3555577);
    expect(Number(cfg?.lng)).toBeCloseTo(-48.252235);
    expect(cfg?.radius_meters).toBe(300);
    expect(cfg?.source).toBe('manual');
  });
});
