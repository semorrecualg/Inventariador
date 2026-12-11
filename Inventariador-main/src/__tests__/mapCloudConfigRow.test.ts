// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { mapCloudConfigRow, buildConfigCloudPayload } from '../services/supabaseService';

/**
 * O pull da nuvem entrega a configuração ao estado do inventário. Os campos de
 * identidade da LINHA (`id`, `tenantid`) não podem entrar no estado: qualquer
 * gravador que fizesse spread os copiava de volta para o payload e a config
 * voltava para a linha de origem (`global_config`) em vez de `config_<TENANT>`.
 */
describe('mapCloudConfigRow — a identidade da linha não entra no estado', () => {
  it('descarta id e tenantid, mantendo o resto da configuração', () => {
    const mapped = mapCloudConfigRow({
      id: 'global_config',
      tenantid: 'default',
      last_updated: '2026-11-12T02:59:07.536Z',
      status: 'IN_USE',
      companies: ['010101 CICOPAL GO'],
      dark_mode: true
    });

    expect('id' in mapped).toBe(false);
    expect('tenantid' in mapped).toBe(false);
    expect('tenantId' in mapped).toBe(false);
    expect(mapped.lastUpdated).toBe('2026-11-12T02:59:07.536Z');
    expect(mapped.companies).toEqual(['010101 CICOPAL GO']);
    expect(mapped.darkMode).toBe(true);
  });

  it('descarta filial, data, metadata, created_at e updated_at da linha', () => {
    const mapped = mapCloudConfigRow({
      id: 'config_CICOPAL',
      tenantid: 'CICOPAL',
      filial: '010101 CICOPAL GO',
      data: { lat: -16.706719, lng: -49.106422 },
      metadata: { origem: 'admin' },
      created_at: '2026-11-08T19:10:02.291815+00:00',
      updated_at: '2026-11-12T02:59:07.536Z',
      status: 'IN_USE',
      last_updated: '2026-11-12T02:59:07.536Z'
    });

    for (const key of ['id', 'tenantid', 'filial', 'data', 'metadata', 'created_at', 'createdAt', 'updated_at', 'updatedAt']) {
      expect(key in mapped).toBe(false);
    }
    // A política do contrato continua a passar.
    expect(mapped.status).toBe('IN_USE');
    expect(mapped.lastUpdated).toBe('2026-11-12T02:59:07.536Z');
  });

  it('descarta também o tenantId em camelCase (estado antigo reintroduzido)', () => {
    const mapped = mapCloudConfigRow({ tenantId: 'default', status: 'IN_USE' });

    expect('tenantId' in mapped).toBe(false);
    expect(mapped.status).toBe('IN_USE');
  });

  it('a config do pull, ao subir com o tenant do contrato, vai para config_<TENANT>', () => {
    // Antes o estado carregava id='global_config'/tenantid='default' e a gravação
    // repetia o erro; agora o estado não tem identidade e o destino é o contrato.
    const stateConfig = mapCloudConfigRow({
      id: 'global_config',
      tenantid: 'default',
      last_updated: '2026-11-12T02:59:07.536Z',
      status: 'IN_USE'
    });

    const built = buildConfigCloudPayload(stateConfig, 'CICOPAL');

    expect(built?.configId).toBe('config_CICOPAL');
    expect(built?.payload.id).toBe('config_CICOPAL');
    expect(built?.payload.tenantid).toBe('CICOPAL');
  });

  it('`companies` nula ou não-array não entra no estado (o `.map` rebentava)', () => {
    // A coluna `companies` de `inventory_config` pode estar nula. Antes entrava
    // como `companies: null` e o primeiro `.map` do painel rebentava.
    const semLista = mapCloudConfigRow({ status: 'IN_USE', companies: null });
    expect('companies' in semLista).toBe(false);
    expect(semLista.status).toBe('IN_USE');
    expect('companies' in mapCloudConfigRow({ companies: 'CICOPAL' })).toBe(false);
    // Um array real continua a passar.
    expect(mapCloudConfigRow({ companies: ['010101 CICOPAL GO'] }).companies)
      .toEqual(['010101 CICOPAL GO']);
  });

  it('linha nula ou vazia devolve objeto vazio', () => {
    expect(mapCloudConfigRow(null)).toEqual({});
    expect(mapCloudConfigRow(undefined)).toEqual({});
    expect(mapCloudConfigRow({})).toEqual({});
  });
});
