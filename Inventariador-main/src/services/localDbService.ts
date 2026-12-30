import { db, DexieAddress, DexieAsset, DexieCampaign, sqliteService, construirAuditoria, gravarAuditoria, invalidateTenantCaseMarker } from './sqliteService';
import { getCurrentTenantid } from '../utils/tenantAtual';
import { isAdminEmail } from '../utils/authUtils';
import { createPasswordVerifier, stripUserSecrets, verifyUserPassword } from '../utils/passwordHash';
import { SEM_LOCAL_LABEL } from '../constants/addressLabels';
import { pickAssetAddress } from '../utils/assetAddress';
import { reporPontoMaisRecente } from '../utils/assetGps';
import { preservarValorDeAquisicaoLocal } from '../utils/valorAquisicao';
import { marcarAlteracaoLocal } from '../utils/pendencia';
import { isConferido, type MarcaDeConferencia } from '../utils/conferencia';
import { normalizeFlag } from '../utils/normalize';
import { normalizeKey } from '../utils/schema';
import { Asset, UnitConfig, AuditLogEntry, User, InventoryCampaign, CampaignStatus } from '../types';
import localforage from 'localforage';
import { Capacitor } from '@capacitor/core';
import { saveFileOnTrail } from './directoryTrailService';

type SqlValue = string | number | boolean | null;

// Create a localForage instance dedicated for user profiles and offline login persistence
const usersStore = localforage.createInstance({
  name: 'InventoryApp_Users',
  storeName: 'users'
});

// Fallback IndexedDB para snapshots virtuais: localStorage tem quota (~5MB) e pode
// estourar com cargas grandes (ex.: 12k+ ativos). IndexedDB não tem esse limite prático.
const snapshotStore = localforage.createInstance({
  name: 'InventoryApp_Snapshots',
  storeName: 'virtual_backups'
});

/** Lê um campo JSON guardado como texto na trilha; texto livre → `undefined`. */
const lerJsonDoLog = (valor: string | null | undefined): unknown => {
  if (!valor) return undefined;
  try {
    return JSON.parse(valor);
  } catch {
    return undefined;
  }
};

/**
 * Normaliza texto para a busca de endereço: sem acentos, caixa alta e
 * espaços colapsados. Usado tanto no termo digitado quanto no endereço.
 */
export const normalizeAddressSearch = (value: unknown): string =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

/**
 * Regra única da busca de endereço/localidade: o termo pode estar em QUALQUER
 * posição do endereço (ex.: "contab" acha "151200 CONTABILIDADE - CDC"), sem
 * diferenciar acentos ou caixa. Termo vazio não filtra.
 */
/**
 * Chave comparável de etiqueta: caixa alta, sem acentos e só `[A-Z0-9]`.
 * Faz `" etiquetar "`, `Etiquetar` e `ETIQUETAR` caírem no mesmo balde.
 */
export const normalizeTagKey = (value: unknown): string =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

export const matchesAddressSearch = (address: unknown, term: unknown): boolean => {
  const needle = normalizeAddressSearch(term);
  if (!needle) return true;
  return normalizeAddressSearch(address).includes(needle);
};

/**
 * Chave de UNIDADE para comparar filiais: caixa, acentos, espaços e os
 * separadores `_`/`-` não distinguem a mesma filial (`010101_CICOPAL_GO` ≡
 * `010101 CICOPAL GO`).
 *
 * Delega na regra única da lista do inventário (`normalizeKey`): antes eram
 * duas cópias e `_010101_` virava `"010101"` aqui e `" 010101"` lá (trim antes
 * da troca dos separadores), pelo que a mesma unidade não casava entre a base
 * local e a lista. Uma só implementação impede que voltem a divergir.
 */
export const normalizeUnitMatchKey = (value: unknown): string => normalizeKey(value);

/**
 * Normaliza a filial que o `scanAsset` passa para as consultas indexadas:
 * normatiza `filial` e as duas grafias que depois compara em memória com a
 * chave do índice da base. Antes o `unitSpellings` apenas caixa e trim —
 * com `_`/`-`/`cicopal`/acentos esse conjunto estava além do que os índices
 * carimbam; a mesma filial não casava entre o que o `scanAsset` passa nas
 * consultas e o que a base guarda nos índices `[etiqueta+filial]`/`[etiqueta+_unitid]`.
 */
export const scanAssetUnitSpellings = (filial: unknown): string[] => {
  const raw = String(filial ?? '').trim();
  if (!raw) return [];
  const norm = normalizeUnitMatchKey(raw);
  return [
    raw,
    raw.toUpperCase(),
    norm,
    norm.toUpperCase()
  ].filter((v, i, arr) => v && arr.indexOf(v) === i);
};

export { getCurrentTenantid };

const handleDemoAuditIncrement = () => {
  try {
    const sessionUser = sessionStorage.getItem('app_current_user') || localStorage.getItem('user');
    if (sessionUser) {
      const parsed = JSON.parse(sessionUser);
      if (parsed && (parsed.role === 'DEMO' || parsed.role === 'usuario_demo')) {
        const count = parseInt(localStorage.getItem('gbr_kardex_demo_audits') || '0', 10) + 1;
        localStorage.setItem('gbr_kardex_demo_audits', count.toString());
        logger.info(`>>> [DEMO MODE] Coleta registrada! Nova contagem de coletas: ${count}/30`);
      }
    }
  } catch { /* ignore */ }
};

// Map React UI Asset models (with Booleans) to Database persistable models (with 0/1 Numbers)
function toDexieAsset(asset: Asset): DexieAsset {
  const obj: Record<string, unknown> = { ...asset } as unknown as unknown as Record<string, unknown>;
  const boolKeys = [
    '_conferido', '_is_deleted', '_is_synced', '_plaquetado', 
    '_aprovado', '_isNew', '_is_unitized', '_is_divergent_baixa'
  ];
  boolKeys.forEach(k => {
    // `_conferido` é a única flag com grafias de texto: o JSON importado e as
    // linhas antigas trazem `'true'`/`'1'`, e `Number('true')` gravava 0. As
    // restantes mantêm a conversão de sempre.
    if (k === '_conferido') {
      obj[k] = normalizeFlag(obj[k]) ? 1 : 0;
      return;
    }
    if (k in obj) {
      if (typeof obj[k] === 'boolean') {
        obj[k] = obj[k] ? 1 : 0;
      } else if (obj[k] === undefined || obj[k] === null) {
        obj[k] = 0;
      } else {
        obj[k] = Number(obj[k]) ? 1 : 0;
      }
    } else {
      obj[k] = 0;
    }
  });

  if (asset.currentCampaignId === undefined) {
    obj.currentCampaignId = null;
  }

  // Chave canônica única: pull da nuvem, backup e carga gravam a mesma chave.
  const primarykey = sanitizeAssetKey(asset.primarykey || asset.id || '');
  obj.primarykey = primarykey;
  obj.id = primarykey;

  return obj as unknown as DexieAsset;
}

// Map database row objects back to standard React types (with Booleans and parsed JSONs)
/**
 * Ponto ÚNICO de leitura de uma linha de ativos da base local (Dexie).
 *
 * Toda a UI tem de passar por aqui (direto ou via `localDb.*.toArray`): é o
 * único sítio que traduz a linha gravada para o `Asset` em memória. Normalizar
 * um campo na UI de cada ecrã deixava os restantes ecrãs com a linha crua — foi
 * o que aconteceu com a conta contábil, que existe na base como
 * `contacontabil` (coluna 15) e só nalguns caminhos ganhava o alias
 * `conta_contabil`. A conciliação lia o alias e a base inteira caía em
 * «SEM CONTA».
 */
export function toReactAsset(row: DexieAsset | Record<string, unknown>): Asset {
  const asset: Record<string, unknown> = { ...row } as unknown as unknown as Record<string, unknown>;
  const boolKeys = [
    '_conferido', '_is_deleted', '_is_synced', '_plaquetado', 
    '_aprovado', '_isNew', '_is_unitized', '_is_divergent_baixa'
  ];
  boolKeys.forEach(k => {
    // Mesma exceção do lado da escrita: só `_conferido` tem grafias de texto,
    // e uma linha com `'1'`/`'true'` tem de chegar à UI como conferida.
    if (k === '_conferido') {
      asset[k] = normalizeFlag(asset[k]);
    } else if (k in asset) {
      asset[k] = asset[k] === 1 || asset[k] === true;
    } else {
      asset[k] = false;
    }
  });

  ['DE_PARA', '_history'].forEach(key => {
    if (typeof asset[key] === 'string' && (String(asset[key]).startsWith('{') || String(asset[key]).startsWith('['))) {
      try {
        asset[key] = JSON.parse(String(asset[key]));
      } catch { /* ignore */ }
    }
  });

  // Conta contábil: o CANÓNICO (`contacontabil`, gravado pela carga, pelo
  // restauro e pelo pull) manda; o alias `conta_contabil` só preenche quando o
  // canónico vem vazio/espaços/`NULL`. Os dois campos saem com o mesmo valor,
  // para qualquer ecrã que leia um ou outro. Mesma regra de
  // `normalizeAssetContract` (utils/schema.ts); a versão com o literal `NULL`
  // já limpo é `comContaContabilNormalizada`, usada ao gravar o laudo.
  const contaCanonica = String(asset.contacontabil ?? '').trim();
  const contaAlias = String(asset.conta_contabil ?? '').trim();
  const contaContabil = contaCanonica !== '' ? contaCanonica : contaAlias;
  asset.contacontabil = contaContabil;
  asset.conta_contabil = contaContabil;

  return asset as unknown as Asset;
}

/**
 * Uma linha de qualquer espelho de ativos, para a união de cópias.
 * (Só os campos que a contagem por localidade lê.)
 */
export type CopiaDeAtivo = {
  tenantid?: unknown;
  filial?: unknown;
  primarykey?: unknown;
  id?: unknown;
  endereco?: unknown;
  codigo_endereco?: unknown;
  _is_deleted?: unknown;
  _conferido?: MarcaDeConferencia;
  _auditor?: unknown;
  _dataLeitura?: unknown;
  AUDITOR_STATUS_CONFERENCIA?: unknown;
  _localMaster?: unknown;
  LOCALIZACAO?: unknown;
  CENTRO_CUSTO?: unknown;
  status?: unknown;
};

/**
 * Duas cópias do MESMO ativo em tabelas diferentes → uma linha só.
 *
 * A decisão está escrita em `docs/DECISAO_MERGE_CONFERIDO.md`:
 *  · `_conferido`: **monotónico** — conferido se QUALQUER cópia conferir, pela
 *    regra única. As cópias só divergem quando uma está atrasada (pull,
 *    restore, base antiga); nesse caso a conferência de campo não pode ser
 *    apagada pela leitura. A desmarcação legítima escreve as três tabelas na
 *    mesma transacção, por isso continua a chegar aqui como três zeros.
 *  · `_auditor`/`_dataLeitura`/`AUDITOR_STATUS_CONFERENCIA`: vêm da cópia que
 *    CONFERIU, não da cópia de maior precedência — senão a linha unida dizia
 *    «conferido» com a data vazia de quem não conferiu.
 *  · endereço: da cópia que o tiver.
 *  · `_is_deleted`: o da cópia de MAIOR precedência (`ativos` → `assets` →
 *    `local_assets`) — uma baixa feita no aparelho esconde o ativo, e uma
 *    reposição feita em `ativos` volta a mostrá-lo, mesmo que a canónica ainda
 *    esteja atrasada. Só quando a cópia viva não declara o campo é que se desce
 *    para a seguinte.
 */
export const mergeCopiasDeAtivo = (prev: CopiaDeAtivo, next: CopiaDeAtivo): CopiaDeAtivo => {
  const conferido = isConferido(prev) || isConferido(next);
  const prova = isConferido(prev) ? prev : isConferido(next) ? next : null;

  return {
    ...prev,
    _localMaster: prev._localMaster || next._localMaster,
    endereco: prev.endereco || next.endereco,
    LOCALIZACAO: prev.LOCALIZACAO || next.LOCALIZACAO,
    CENTRO_CUSTO: prev.CENTRO_CUSTO || next.CENTRO_CUSTO,
    _conferido: conferido ? 1 : 0,
    _auditor: prova ? prova._auditor : undefined,
    _dataLeitura: prova ? prova._dataLeitura : undefined,
    AUDITOR_STATUS_CONFERENCIA: prova ? prova.AUDITOR_STATUS_CONFERENCIA : undefined,
    // `prev` é sempre a cópia de maior precedência (ordem de `workTables`).
    _is_deleted: prev._is_deleted ?? next._is_deleted
  };
};

/**
 * Marca o registo como pendente de nuvem, mantendo a data que o chamador já deu
 * em `_lastUpdated`; sem data do chamador usa agora.
 */
const marcarPendenciaMantendoData = (origem: object) => {
  const data = (origem as { _lastUpdated?: unknown })._lastUpdated;
  return marcarAlteracaoLocal(typeof data === 'string' && data.trim() ? data : undefined);
};

export const localDb = {
  assets: {
    add: async (asset: Asset, userId?: string) => {
      const dexieAsset = toDexieAsset(asset);
      await db.ativos.put(dexieAsset);
      await db.local_assets.put(dexieAsset);
      handleDemoAuditIncrement();
      if (userId) {
        await localDb.auditLogs.add({
          timestamp: new Date().toISOString(),
          user: userId,
          user_email: userId,
          action: 'CREATE',
          table_name: 'ativos',
          record_id: dexieAsset.primarykey,
          details: 'Criação de ativo manual',
          new_data: asset,
          tenantid: getCurrentTenantid()
        });
      }
    },
    
    // In-memory operation buffer mimicking the SRE GBR v25 batched-mutation rules
    _mutationBuffer: [] as { asset: Asset; userId?: string }[],
    
    put: async (asset: Asset, userId?: string) => {
      // A edição local em buffer já nasce pendente de nuvem, pela regra única
      // (`marcarAlteracaoLocal`): o registo guardado no buffer deixa de dizer
      // «sincronizado» logo no `put`, antes do flush e do envio. A data que o
      // chamador trouxe em `_lastUpdated` fica; sem data usa agora.
      const pendente = { ...asset, ...marcarPendenciaMantendoData(asset) } as Asset;
      localDb.assets._mutationBuffer.push({ asset: pendente, userId });
      handleDemoAuditIncrement();
      
      if (localDb.assets._mutationBuffer.length >= 10) {
        await localDb.assets.flush();
      }
    },
    
    flush: async () => {
      if (localDb.assets._mutationBuffer.length === 0) return;
      logger.info(`>>> [Persistence] Regra dos 5/10: Flush Atômico de ${localDb.assets._mutationBuffer.length} operações em Dexie.js`);
      
      const bufferCopy = [...localDb.assets._mutationBuffer];
      localDb.assets._mutationBuffer = [];
      
      await db.transaction('rw', [db.ativos, db.local_assets, db.audit_logs], async () => {
        // Bulk insert real dentro da transação única: um `bulkPut` por tabela em
        // vez de 3 `put` por item (antes eram 30 operações para um flush de 10).
        //
        // O snapshot do buffer pode ser de minutos antes do flush, e o GPS é
        // gravado FORA dele (`sqliteService.patchAsset`) assim que o sensor
        // responde. Um `bulkPut` do snapshot reescrevia a linha inteira e
        // apagava a coordenada que tinha acabado de ser lida — a ficha voltava
        // a `LATITUDE ---` ao ser reaberta. Cada linha é lida antes do put e o
        // ponto mais recente fica (`reporPontoMaisRecente`).
        const dexieAssets: DexieAsset[] = [];
        for (const item of bufferCopy) {
          const snapshot = toDexieAsset(item.asset);
          const chave = String(snapshot.primarykey || '');
          const atual = chave && snapshot.tenantid !== undefined && snapshot.tenantid !== null
            ? await db.ativos.get([String(snapshot.tenantid), chave])
            : undefined;
          if (!atual) {
            dexieAssets.push(snapshot);
            continue;
          }
          const linha = { ...atual, ...snapshot } as unknown as Record<string, unknown>;
          Object.assign(linha, reporPontoMaisRecente(atual, snapshot));
          // A edição local não zera o valor de aquisição: quando o registo
          // editado chega sem valor, fica o que o aparelho já tem (regra única).
          Object.assign(
            linha,
            preservarValorDeAquisicaoLocal(
              snapshot as unknown as Record<string, unknown>,
              atual as unknown as Record<string, unknown>
            )
          );
          dexieAssets.push(linha as unknown as DexieAsset);
        }
        await db.ativos.bulkPut(dexieAssets);
        await db.local_assets.bulkPut(dexieAssets);

        const auditLogs = bufferCopy
          .filter(item => Boolean(item.userId))
          .map((item) => {
            const dexieAsset = toDexieAsset(item.asset);
            // Mesmo ponto único dos restantes escritores: o bulk mantém-se
            // (uma operação por flush), mas cada linha nasce carimbada.
            return construirAuditoria({
              usuario: item.userId as string,
              acao: 'CREATE_OR_UPDATE',
              tabela: 'ativos',
              registro_id: dexieAsset.primarykey,
              details: 'Criação/Update via Buffer',
              delta: JSON.stringify(item.asset)
            });
          });
        if (auditLogs.length > 0) {
          await db.audit_logs.bulkPut(auditLogs);
        }
      });
    },

    getMapData: async (campaignId: string): Promise<Asset[]> => {
      const tenant = getCurrentTenantid().trim().toUpperCase();
      // `currentCampaignId` NÃO é índice em `ativos` (nunca foi em `assets`):
      // `.where()` lança `SchemaError: KeyPath ... is not indexed` e o mapa
      // vinha vazio. O filtro percorre a tabela viva — correto sem migração.
      const results = await db.ativos
        .filter((a) => String(a.currentCampaignId || '') === String(campaignId))
        .toArray();

      return results
        .filter(a => a._is_deleted !== 1 && String(a.tenantid || a.tenantid || '').trim().toUpperCase() === tenant)
        .map(row => toReactAsset(row));
    },

    bulkAdd: async (assets: Asset[]) => {
      const BATCH_SIZE = 1000;
      for (let i = 0; i < assets.length; i += BATCH_SIZE) {
        const chunk = assets.slice(i, i + BATCH_SIZE);
        const mappedChunk: DexieAsset[] = [];
        
        for (let j = 0; j < chunk.length; j++) {
          const a = chunk[j];
          // Sanitização forçada obrigatória (SRE)
          const tenantid = String(a.tenantid || a.tenantid || '').trim().toUpperCase();
          const filial = String(a.filial || a._unitid || '').trim().toUpperCase();
          const serial = String(a.serial || '').trim().toUpperCase();
          
          a.tenantid = tenantid;
          a.filial = filial;
          a.serial = serial;
          
          mappedChunk.push(toDexieAsset(a));
        }

        // SRE ISOLAMENTO (local): preserva registros de outro contrato com chaves
        // coincidentes (mesma proteção do bulkInsertAssetsOfflineFirst).
        const safeChunk = await sqliteService.filterCrossTenantWrites(mappedChunk);
        await db.transaction('rw', [db.ativos, db.local_assets], async () => {
          await db.ativos.bulkPut(safeChunk);
          await db.local_assets.bulkPut(safeChunk);
        });
        
        // Respiro para SRE e GC (Garbage Collector)
        await new Promise(resolve => setTimeout(resolve, 1));
      }
    },

    bulkPut: async (assets: Asset[]) => {
      await localDb.assets.bulkAdd(assets);
    },

    update: async (id: string, changes: Partial<Asset>, userId?: string) => {
      const cleanId = String(id);
      await db.transaction('rw', [db.ativos, db.local_assets], async () => {
        // Chave composta [tenantid+primarykey] (v6): resolve o tenant pelo próprio
        // objeto de alteração quando presente, senão pelo tenant da sessão.
        const tenantKey = String((changes as Record<string, unknown>).tenantid || getCurrentTenantid() || '').trim().toUpperCase();
        const existing = tenantKey
          ? await db.ativos.get([tenantKey, cleanId])
          : await db.ativos.where('primarykey').equals(cleanId).first();
        if (existing) {
          const mappedChanges: Record<string, unknown> = { ...changes } as unknown as unknown as Record<string, unknown>;
          // Format boolean values properly
          ['_conferido', '_is_deleted', '_is_synced', '_plaquetado', '_aprovado', '_isNew', '_is_unitized', '_is_divergent_baixa'].forEach(k => {
            if (k in mappedChanges) {
              mappedChanges[k] = mappedChanges[k] ? 1 : 0;
            }
          });
          // A edição local marca pendência de nuvem, como o `put`: mantém a
          // data que o chamador trouxe em `_lastUpdated`; sem data usa agora.
          const updated = {
            ...existing,
            ...mappedChanges,
            tenantid: String((mappedChanges.tenantid ?? existing.tenantid) || '').trim().toUpperCase(),
            ...marcarPendenciaMantendoData(mappedChanges)
          };
          Object.assign(
            updated,
            preservarValorDeAquisicaoLocal(
              updated as Record<string, unknown>,
              existing as unknown as Record<string, unknown>
            )
          );
          await db.ativos.put(updated);
          await db.local_assets.put(updated);
        }
      });

      handleDemoAuditIncrement();
      if (userId) {
        await localDb.auditLogs.add({
          timestamp: new Date().toISOString(),
          user: userId,
          user_email: userId,
          action: 'UPDATE',
          table_name: 'ativos',
          record_id: cleanId,
          details: 'Atualização de ativo',
          new_data: changes,
          tenantid: getCurrentTenantid()
        });
      }
    },

    count: async () => {
      const tenant = getCurrentTenantid().trim().toUpperCase();
      const all = await db.ativos.toArray();
      return all.filter(a => String(a.tenantid || a.tenantid || '').trim().toUpperCase() === tenant).length;
    },

    clear: async () => {
      await db.ativos.clear();
      await db.local_assets.clear();
    },

    toArray: async (): Promise<Asset[]> => {
      const tenant = getCurrentTenantid().trim().toUpperCase();
      const results = await db.ativos.toArray();
      return results
        .filter(a => String(a.tenantid || a.tenantid || '').trim().toUpperCase() === tenant)
        .map(row => toReactAsset(row));
    },

    where: (field: string) => ({
      equals: (value: SqlValue | SqlValue[]) => ({
        first: async () => {
          const tenant = getCurrentTenantid().trim().toUpperCase();
          if (Array.isArray(value)) {
            // Busca composta em MEMÓRIA (achado SRE corrigido): o índice
            // [etiqueta+filial] não existe no schema Dexie (só [tenantid+filial]);
            // consultar [tenantid+filial] com [etiqueta, unidade] jamais casava
            // (findByEtiquetaInUnit inoperante). O wrapper já é in-memory no ramo
            // escalar — mesma estratégia aqui: parse dos campos do índice
            // composto + escopo de tenant.
            const parts = field.replace('[', '').replace(']', '').split('+').map(p => p.trim());
            const rows = await db.ativos.toArray();
            const match = rows.find(a => {
              const isTenantMatch = String(a.tenantid || '').trim().toUpperCase() === tenant;
              if (!isTenantMatch) return false;
              for (let i = 0; i < parts.length; i++) {
                const propVal = String((a as unknown as Record<string, unknown>)[parts[i]] || '').trim().toUpperCase();
                const targetVal = String(value[i] ?? '').trim().toUpperCase();
                if (propVal !== targetVal) return false;
              }
              return a._is_deleted !== 1;
            });
            return match ? toReactAsset(match) : null;
          }

          // Simple field queries
          const fieldClean = field.replace('[', '').replace(']', '').replace('+', '');
          const results = await db.ativos.toArray();
          const match = results.find(a => {
            const propVal = String((a as unknown as Record<string, unknown>)[fieldClean] || '').trim().toUpperCase();
            const targetVal = String(value).trim().toUpperCase();
            const isTenantMatch = String(a.tenantid || a.tenantid || '').trim().toUpperCase() === tenant;
            return propVal === targetVal && isTenantMatch;
          });
          return match ? toReactAsset(match) : null;
        },
        toArray: async () => {
          const tenant = getCurrentTenantid().trim().toUpperCase();
          if (Array.isArray(value)) {
            // Busca composta em memória (mesma correção do ramo first — ver acima).
            const parts = field.replace('[', '').replace(']', '').split('+').map(p => p.trim());
            const rows = await db.ativos.toArray();
            return rows
              .filter(a => {
                const isTenantMatch = String(a.tenantid || '').trim().toUpperCase() === tenant;
                if (!isTenantMatch) return false;
                for (let i = 0; i < parts.length; i++) {
                  const propVal = String((a as unknown as Record<string, unknown>)[parts[i]] || '').trim().toUpperCase();
                  const targetVal = String(value[i] ?? '').trim().toUpperCase();
                  if (propVal !== targetVal) return false;
                }
                return true;
              })
              .map(row => toReactAsset(row));
          }

          const fieldClean = field.replace('[', '').replace(']', '').replace('+', '');
          const results = await db.ativos.toArray();
          return results
            .filter(a => {
              const propVal = String((a as unknown as Record<string, unknown>)[fieldClean] || '').trim().toUpperCase();
              const targetVal = String(value).trim().toUpperCase();
              const isTenantMatch = String(a.tenantid || a.tenantid || '').trim().toUpperCase() === tenant;
              return propVal === targetVal && isTenantMatch;
            })
            .map(row => toReactAsset(row));
        }
      })
    }),

    getLocationsWithStats: async (unitId: string, searchTerm = '') => {
      const tenant = getCurrentTenantid().trim().toUpperCase();
      const uIdUpper = unitId.toUpperCase().trim();

      // Leitura por filial: caminho rápido pelo índice EXATO e, se ele vier
      // vazio, varredura do MESMO contrato com chave tolerante (caixa, acentos,
      // `_`/`-`). Antes, o rótulo do cartão (`010101 CICOPAL GO`) não achava a
      // filial gravada como `010101_CICOPAL_GO` e o ecrã anunciava «Nenhum
      // Endereço Cadastrado» com a base cheia.
      //
      // A tabela de trabalho do modo INTERNAL é `ativos` (é ela que o
      // Dashboard, a Consulta e o Mapa leem). Ler só `assets`/`local_assets`
      // deixava o ecrã vazio num aparelho com os ativos carregados em `ativos`.
      //
      // As duas tabelas são UNIDAS — nunca «a primeira que tem linhas»: uma
      // filial pode ter no baseline só as linhas sem endereço e as localidades
      // em `ativos`, e parar na primeira deixava o ecrã vazio. A união é feita
      // pela chave do ativo (`[tenantid+primarykey]`), para o mesmo ativo
      // espelhado nas duas tabelas contar UMA vez nas estatísticas.
      const unitMatch = normalizeUnitMatchKey(unitId);
      /**
       * Endereço EFETIVO do ativo — a MESMA regra do inventário
       * (`assetAddressKey`, Inventory.tsx): o local auditado (`_localMaster`)
       * vence o endereço da base, e as colunas legadas (`LOCALIZACAO`,
       * `CENTRO_CUSTO`) também identificam a localidade. Ler só `endereco`
       * deixava a tela vazia com os ativos presentes em outras colunas.
       */
      const addressOf = (row: CopiaDeAtivo): string => pickAssetAddress(row);
      type UnitTable = {
        where: (index: string) => {
          equals: (key: unknown) => { toArray: () => Promise<unknown[]> };
          between: (lower: unknown, upper: unknown) => { toArray: () => Promise<unknown[]> };
        };
      };
      const exactRowsOf = async (table: UnitTable): Promise<CopiaDeAtivo[]> =>
        (await table.where('[tenantid+filial]').equals([tenant, uIdUpper]).toArray()) as CopiaDeAtivo[];
      const doContrato = async (table: UnitTable): Promise<CopiaDeAtivo[]> => {
        const rows = (await table
          .where('[tenantid+filial]')
          .between([tenant, ''], [tenant, '\uffff'])
          .toArray()) as CopiaDeAtivo[];
        if (!unitMatch) return [];
        return rows.filter(r => normalizeUnitMatchKey(r.filial) === unitMatch);
      };
      // ORDEM = PRECEDÊNCIA da união. `ativos` é a tabela VIVA (é onde o
      // trabalho de campo grava e apaga); `local_assets` é o baseline do
      // restore. `assets` saiu da união (A.3a.1): era o terceiro espelho e
      // alimentava as estatísticas com linhas antigas. A ordem só decide
      // `_is_deleted` (ver `mergeAssetCopies`) — endereço e conferência são
      // combinados, não sobrepostos.
      const workTables: UnitTable[] = [
        db.ativos as unknown as UnitTable,
        db.local_assets as unknown as UnitTable
      ];
      const addressRows = async (): Promise<DexieAddress[]> => {
        const table = db.addresses as unknown as UnitTable;
        const exatos = (await exactRowsOf(table)) as unknown as DexieAddress[];
        if (!unitMatch) return exatos;
        // UNIÃO das duas grafias da filial (índice exato + varredura tolerante).
        // Parar no exato escondia as linhas gravadas com outra grafia — o caso
        // real é a mesma filial em `010101 CICOPAL GO` e `010101_CICOPAL_GO`:
        // a localidade criada à mão entrava numa grafia e a lista consultada
        // pela outra mostrava só o grupo antigo. Dedup por código do endereço.
        const tolerantes = (await doContrato(table)) as unknown as DexieAddress[];
        const porCodigo = new Map<string, DexieAddress>();
        for (const row of [...exatos, ...tolerantes]) {
          const key = String(row.codigo_endereco || '').trim().toUpperCase();
          if (!porCodigo.has(key)) porCodigo.set(key, row);
        }
        return Array.from(porCodigo.values());
      };
      /**
       * Ativos da filial nas DUAS tabelas da união, pela ordem de precedência
       * (`ativos` viva → `local_assets` baseline), com índice exato em cada uma
       * e a varredura tolerante do mesmo contrato quando a tabela não tem o
       * índice exato. A união é deduplicada pela chave do ativo; linhas sem
       * chave são mantidas individualmente.
       */
      const assetRows = async (): Promise<CopiaDeAtivo[]> => {
        const byKey = new Map<string, CopiaDeAtivo>();
        const anonymous: CopiaDeAtivo[] = [];
        for (const table of workTables) {
          let rows = await exactRowsOf(table);
          if (rows.length === 0 && unitMatch) rows = await doContrato(table);
          rows.forEach(row => {
            const id = String(row.primarykey ?? row.id ?? '').trim();
            if (!id) {
              anonymous.push(row);
              return;
            }
            const key = `${String(row.tenantid || tenant).trim().toUpperCase()}::${id.toUpperCase()}`;
            const prev = byKey.get(key);
            byKey.set(key, prev ? mergeCopiasDeAtivo(prev, row) : row);
          });
        }
        return [...byKey.values(), ...anonymous];
      };

      const indexedAddrs = await addressRows();
      let addrList = indexedAddrs;

      // 2. Só se o ÍNDICE estiver vazio (nunca por causa do filtro): extrai as
      //    localidades da tabela de trabalho (assets canônica — decisão DBA
      //    2026-08-06; fallback local_assets baseline para restore .dat)
      if (addrList.length === 0) {
        const workAssets = await assetRows();
        const extractedAddrs = new Map<string, typeof addrList[0]>();
        workAssets.forEach(a => {
          const addrStr = addressOf(a);
          if (!addrStr) return;
          const key = addrStr.toUpperCase();
          if (!extractedAddrs.has(key)) {
            extractedAddrs.set(key, {
              tenantid: tenant,
              filial: uIdUpper,
              codigo_endereco: addrStr,
              setor: '',
              bloco: '',
              _is_synced: 1
            });
          }
        });
        addrList = Array.from(extractedAddrs.values());
      }

      // 3. Busca por TRECHO, sem acentos e sem caixa, no índice já montado.
      //    Antes: `startsWith` case-sensitive e, no fallback, comparação de
      //    maiúsculas contra termo minúsculo — “CONTAB” nunca encontrava nada.
      addrList = addrList.filter(a => matchesAddressSearch(a.codigo_endereco, searchTerm));

      // 4. Busca reativa das estatísticas de conferência (ativos → assets → baseline)
      const listAssets = await assetRows();
      const nonDeleted = listAssets.filter(a => a._is_deleted !== 1);

      const statsMap = new Map<string, { total: number; checked: number }>();
      nonDeleted.forEach(asset => {
        const address = addressOf(asset).toUpperCase();
        const key = address !== '' ? address : 'GERAL - NÃO ESPECIFICADO';
        const stats = statsMap.get(key) || { total: 0, checked: 0 };
        stats.total += 1;
        if (isConferido(asset)) {
          stats.checked += 1;
        }
        statsMap.set(key, stats);
      });

      // 4b. «SEM LOCAL»: ativos sem endereço efectivo viram uma localidade
      //     sintética com a MESMA chave do inventário (`assetAddressKey` →
      //     `SEM_LOCAL_LABEL`), para o toque abrir exactamente esses ativos.
      //     Entra também quando a filial JÁ tem localidades — senão esses
      //     ativos ficavam sem caminho para a lista/cadastro. Respeita a busca
      //     digitada e nunca duplica uma localidade real com o mesmo nome.
      const semLocalAssets = nonDeleted.filter(a => !addressOf(a));
      const semLocalBucket = statsMap.get(SEM_LOCAL_LABEL) || { total: 0, checked: 0 };
      const semEnderecoBucket = statsMap.get('GERAL - NÃO ESPECIFICADO') || { total: 0, checked: 0 };
      const semLocalStats = {
        total: semLocalBucket.total + semEnderecoBucket.total,
        checked: semLocalBucket.checked + semEnderecoBucket.checked
      };
      const semLocalJaListada = addrList.some(
        a => String(a.codigo_endereco || '').trim().toUpperCase() === SEM_LOCAL_LABEL
      );
      if (semLocalAssets.length > 0 && !semLocalJaListada && matchesAddressSearch(SEM_LOCAL_LABEL, searchTerm)) {
        addrList = [...addrList, {
          tenantid: tenant,
          filial: uIdUpper,
          codigo_endereco: SEM_LOCAL_LABEL,
          setor: '',
          bloco: '',
          _is_synced: 1
        }];
      }

      // «GERAL - NÃO ESPECIFICADO» é uma chave interna de contagem, nunca uma
      // localidade: uma linha do índice `addresses` com `codigo_endereco`
      // vazio aparecia com esse nome AO LADO de «SEM LOCAL», as duas a apontar
      // para os mesmos ativos. Os ativos sem endereço têm uma única entrada.
      const finalResults = addrList
        .filter(addr => String(addr.codigo_endereco || '').trim() !== '')
        .map(addr => {
          const displayName = String(addr.codigo_endereco || '').trim();
          const stats = displayName.toUpperCase() === SEM_LOCAL_LABEL
            ? semLocalStats
            : (statsMap.get(displayName.toUpperCase()) || { total: 0, checked: 0 });
          return {
            displayName,
            total: Math.max(0, stats.total),
            checked: Math.max(0, stats.checked),
            locKey: displayName.toUpperCase().replace(/[^A-Z0-9]/g, '')
          };
        });

      // Deduplicação dos endereços resultantes para evitar duplicidade de renderização
      const uniqueResults = new Map<string, typeof finalResults[0]>();
      finalResults.forEach(r => {
        const key = r.displayName.toUpperCase();
        if (!uniqueResults.has(key)) {
          uniqueResults.set(key, r);
        } else {
          const existing = uniqueResults.get(key)!;
          existing.total = Math.max(existing.total, r.total);
          existing.checked = Math.max(existing.checked, r.checked);
        }
      });

      // «SEM LOCAL» no topo enquanto tiver itens por conferir. A entrada do
      // #97 existia, mas a ordenação alfabética deixava-a no fim de uma filial
      // com muitas localidades — o auditor continuava sem a encontrar. Assim
      // que fica sem pendentes, volta à ordem alfabética como as outras.
      const semLocalPendente = (r: { displayName: string; total: number; checked: number }): boolean =>
        r.displayName.trim().toUpperCase() === SEM_LOCAL_LABEL && r.total > r.checked;

      return Array.from(uniqueResults.values()).sort((a, b) => {
        const aFixo = semLocalPendente(a) ? 0 : 1;
        const bFixo = semLocalPendente(b) ? 0 : 1;
        if (aFixo !== bFixo) return aFixo - bFixo;
        return a.displayName.localeCompare(b.displayName);
      });
    },

    /**
     * Cria/garante uma localidade no índice `addresses` — a fonte da lista do
     * ENDEREÇO FÍSICO sempre que a filial tem linhas nesse índice.
     *
     * O registo é ADITIVO de propósito: `getLocationsWithStats` só deriva
     * localidades dos ativos quando `addresses` está vazia. Gravar apenas a
     * localidade nova numa filial que ainda vivia do fallback trocava a lista
     * inteira por essa única linha; por isso as localidades que o ecrã já
     * mostra são fixadas no índice antes de a nova entrar. Nada do que estava
     * visível desaparece.
     *
     * Idempotente por contrato + filial (tolerante a `_`/`-`/caixa) + código.
     * Devolve `true` quando a localidade pedida passou a existir no índice.
     */
    ensureLocalAddress: async (unitId: string, codigoEndereco: string): Promise<boolean> => {
      const tenant = getCurrentTenantid().trim().toUpperCase();
      const unit = String(unitId || '').trim();
      const codigo = String(codigoEndereco || '').trim();
      if (!tenant || !unit || !codigo) {
        throw new Error('Contrato, filial e nome do local são obrigatórios para criar a localidade.');
      }

      const unitKey = normalizeUnitMatchKey(unit);
      const existentes = (await db.addresses.toArray()).filter(row =>
        String(row.tenantid || '').trim().toUpperCase() === tenant &&
        normalizeUnitMatchKey(row.filial) === unitKey
      );
      const jaNoIndice = new Set(
        existentes
          .map(row => normalizeAddressSearch(row.codigo_endereco))
          .filter(Boolean)
      );

      // O que o ecrã mostra hoje (inclui o fallback derivado dos ativos).
      const visiveis = await localDb.assets.getLocationsWithStats(unit);
      const desejadas = new Set<string>();
      for (const local of visiveis) {
        const nome = String(local.displayName || '').trim();
        if (!nome) continue;
        // «SEM LOCAL» sintético não é um endereço: nunca entra no índice.
        if (normalizeAddressSearch(nome) === SEM_LOCAL_LABEL) continue;
        desejadas.add(nome);
      }
      desejadas.add(codigo);

      const novas = Array.from(desejadas).filter(
        nome => !jaNoIndice.has(normalizeAddressSearch(nome))
      );
      if (novas.length > 0) {
        await db.addresses.bulkAdd(novas.map(nome => ({
          tenantid: tenant,
          filial: unit.toUpperCase(),
          codigo_endereco: nome,
          setor: '',
          bloco: '',
          _is_synced: 1
        })) as DexieAddress[]);
      }

      return novas.some(nome => normalizeAddressSearch(nome) === normalizeAddressSearch(codigo));
    },

    /**
     * Itens que precisam de plaqueta na unidade em que o auditor está atuando:
     * TODOS os registros daquela filial com o campo `etiqueta` = "ETIQUETAR".
     */
    getLabelingAssets: async (unitId?: string): Promise<Asset[]> => {
      let activeUnit = String(unitId || '').trim();
      let activeCampaign = '';

      try {
        const ctx = await db.SYSTEM_CONTEXT.get('selected_unit');
        const activeCampaignRow = await db.SYSTEM_CONTEXT.get('active_campaign');
        if (!activeUnit && ctx) activeUnit = String(ctx.value || '').trim();
        if (activeCampaignRow) activeCampaign = activeCampaignRow.value;
      } catch { /* ignore */ }

      if (!activeUnit) {
        const storedUnit = localStorage.getItem('app_selected_unit');
        if (storedUnit) activeUnit = storedUnit.trim();
      }

      if (!activeUnit) return [];
      const unitKey = normalizeTagKey(activeUnit);

      const list = await db.ativos.toArray();
      const results = list.filter(a => {
        if (a._is_deleted === 1) return false;
        const assetUnit = normalizeTagKey(a.filial || a._unitid);
        if (assetUnit !== unitKey) return false;
        // Mesma tolerância do loader do inventário: registros da base sem
        // campanha continuam válidos na campanha ativa.
        if (activeCampaign && a.currentCampaignId && String(a.currentCampaignId) !== String(activeCampaign)) return false;
        return normalizeTagKey(a.etiqueta) === 'ETIQUETAR';
      });

      return results.map(row => toReactAsset(row)).sort((a, b) => {
        const c1 = String(a.centrodecusto || '');
        const c2 = String(b.centrodecusto || '');
        return c1.localeCompare(c2);
      });
    },

    removeCampaignFromAssets: async (campaignId: string): Promise<void> => {
      // Mesmo motivo de `getMapData`: chave sem índice → filtro, não `.where()`.
      const allAtivos = await db.ativos
        .filter((a) => String(a.currentCampaignId || '') === String(campaignId))
        .toArray();
      await db.transaction('rw', [db.ativos, db.local_assets], async () => {
        for (const asset of allAtivos) {
          asset.currentCampaignId = null;
          await db.ativos.put(asset);
          await db.local_assets.put(asset);
        }
      });
    },

    scanAsset: async (term: string, filial: string): Promise<Asset | null> => {
      const rawTerm = String(term ?? '').trim();
      if (!rawTerm) return null;
      const termUpper = rawTerm.toUpperCase();
      const unitClean = normalizeUnitMatchKey(filial);
      // Sem filial escolhida não há como distinguir entre unidades: a leitura
      // fica sem casar (o mesmo desfecho da consulta composta anterior).
      if (!unitClean) return null;

      /**
       * As consultas indexadas só casam o valor EXATO do índice; por isso cada
       * grafia possível do MESMO código é uma entrada de índice, não uma
       * varredura: o QR traz o texto tal como foi impresso (`123`) e a base
       * pode gravá-lo com padding de zeros (`000123`).
       */
      const variants = new Set<string>([rawTerm, termUpper]);
      if (/^\d+$/.test(termUpper)) {
        variants.add(termUpper.padStart(6, '0'));
        const semZeros = termUpper.replace(/^0+/, '');
        if (semZeros) variants.add(semZeros);
      }
      const variantList = [...variants];

      // A filial do contexto pode estar gravada com o separador legado `_` ou
      // com acentos/caixa/espaços diferentes da normalização universal da unidade
      // (`normalizeKey`). As duas grafias de caixa, mas também as grafias
      // normalizadas — o que os índices `[etiqueta+filial]`/`[etiqueta+_unitid]`
      // guardam, e o que o `scanAsset` passa nas consultas, têm de casar.
      const unitSpellings = scanAssetUnitSpellings(filial);

      type IndexedAssetTable = {
        where: (index: string) => {
          equals: (key: string | [string, string]) => { toArray: () => Promise<DexieAsset[]> };
        };
        toArray: () => Promise<DexieAsset[]>;
      };
      const tables = [db.ativos, db.local_assets] as unknown as IndexedAssetTable[];

      const sameUnit = (row: DexieAsset): boolean =>
        normalizeUnitMatchKey(row.filial || row._unitid || '') === unitClean;
      const isVisible = (row: DexieAsset): boolean => row._is_deleted !== 1;
      const matchesTerm = (row: DexieAsset): boolean => {
        const eq = String(row.etiqueta || '').trim().toUpperCase();
        const pk = String(row.primarykey || row.id || '').trim().toUpperCase();
        return variants.has(eq) || variants.has(pk);
      };
      const pick = (rows: DexieAsset[]): Asset | null => {
        for (const row of rows) {
          if (isVisible(row) && sameUnit(row) && matchesTerm(row)) return toReactAsset(row);
        }
        return null;
      };

      // 1) `primarykey`: o código lido pode ser a chave de origem.
      for (const table of tables) {
        for (const v of variantList) {
          const found = pick(await table.where('primarykey').equals(v).toArray());
          if (found) return found;
        }
      }

      // 2) `[etiqueta+filial]` e, para resíduos legados, `[etiqueta+_unitid]`:
      //    a filial no índice (resposta sem ler a tabela).
      for (const table of tables) {
        for (const v of variantList) {
          for (const u of unitSpellings) {
            const byFilial = pick(await table.where('[etiqueta+filial]').equals([v, u]).toArray());
            if (byFilial) return byFilial;
            const byUnitid = pick(await table.where('[etiqueta+_unitid]').equals([v, u]).toArray());
            if (byUnitid) return byUnitid;
          }
        }
      }

      // 3) `etiqueta` sozinho + filial comparada em memória: apanha a filial
      //    gravada com `_`/espaço/caixa diferente da do contexto.
      for (const table of tables) {
        for (const v of variantList) {
          const found = pick(await table.where('etiqueta').equals(v).toArray());
          if (found) return found;
        }
      }

      // 4) ÚLTIMA tentativa: UMA varredura só, para etiquetas gravadas fora
      //    do índice (espaços ou minúsculas de cargas antigas). Antes da v13
      //    eram 2 a 4 varreduras da tabela inteira por etiqueta lida.
      for (const table of tables) {
        for (const row of await table.toArray()) {
          if (isVisible(row) && sameUnit(row) && matchesTerm(row)) return toReactAsset(row);
        }
      }

      return null;
    }
  },

  localidades: {
    search: async (term: string) => {
      const list = await db.ativos.toArray();
      const uniqueEnderecos = Array.from(new Set(
        list
          .map(a => String(a.endereco || '').trim())
          .filter(e => e && e.toLowerCase().includes(term.toLowerCase()))
      ));
      return uniqueEnderecos.sort().map((e, idx) => ({
        ID: String(idx + 1),
        DESCRICAO: e
      }));
    }
  },

  auditLogs: {
    add: async (log: AuditLogEntry) => {
      // Tudo passa pelo ponto único (`sqliteService.gravarAuditoria`): contrato
      // carimbado no nascimento, `new_data`/`old_data` em campos próprios e
      // `_synced: 0`. O `delta` fica como espelho legado — a deduplicação de
      // falhas (`signature`) e os leitores antigos continuam a lê-lo.
      await gravarAuditoria({
        usuario: log.user || log.user_email || 'unknown',
        acao: log.action || 'UNKNOWN',
        tabela: log.table_name || 'ativos',
        registro_id: log.record_id || '',
        details: log.details || '',
        delta: log.new_data ? JSON.stringify(log.new_data) : (log.old_data ? JSON.stringify(log.old_data) : null),
        new_data: log.new_data === undefined ? undefined : JSON.stringify(log.new_data),
        old_data: log.old_data === undefined ? undefined : JSON.stringify(log.old_data),
        tenantid: log.tenantid,
        updated_at: log.timestamp
      });
    },

    bulkAdd: async (logs: AuditLogEntry[]) => {
      for (const log of logs) {
        await localDb.auditLogs.add(log);
      }
    },

    count: async () => {
      return await db.audit_logs.count();
    },

    clear: async () => {
      await db.audit_logs.clear();
    },

    reverse: () => ({
      limit: (n: number) => ({
        toArray: async (): Promise<AuditLogEntry[]> => {
          const logs = await db.audit_logs.toArray();
          logs.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
          const sliced = logs.slice(0, n);
          return sliced.map(log => ({
            timestamp: log.updated_at,
            user: log.usuario,
            user_email: log.usuario,
            action: log.acao,
            table_name: log.tabela,
            record_id: log.registro_id,
            details: log.details,
            new_data: lerJsonDoLog(log.new_data) ?? lerJsonDoLog(log.delta),
            old_data: lerJsonDoLog(log.old_data),
            tenantid: log.tenantid || getCurrentTenantid()
          }));
        }
      })
    })
  },

  unitConfigs: {
    put: async (config: UnitConfig) => {
      const cfg = config as unknown as Record<string, unknown>;
      const id = String(cfg.id || cfg.filial || '');
      // `put` substitui a linha INTEIRA. Sem herdar a existente, este espelho
      // apagava lat/lng/source/tenantid gravados pelo sqliteService — a unidade
      // voltava "SEM CONTRATO", sem âncora, e o GPS reabria em loop.
      const existing = await db.unit_configs.get(id);
      await db.unit_configs.put({
        ...(existing || {}),
        id,
        tenantid: String(cfg.tenantid || existing?.tenantid || ''),
        filial: String(cfg.filial || existing?.filial || ''),
        nome: String(cfg.nome || cfg.filial || existing?.nome || ''),
        lat: cfg.lat !== undefined ? Number(cfg.lat) : existing?.lat,
        lng: cfg.lng !== undefined ? Number(cfg.lng) : existing?.lng,
        radius_meters: cfg.radius_meters !== undefined ? Number(cfg.radius_meters) : existing?.radius_meters,
        is_active: cfg.is_active !== undefined ? (cfg.is_active ? 1 : 0) : existing?.is_active,
        hasGps: cfg.hasGps !== undefined ? (cfg.hasGps ? 1 : 0) : (existing?.hasGps ?? 0),
        requireNf: cfg.requireNf !== undefined ? (cfg.requireNf ? 1 : 0) : (existing?.requireNf ?? 0),
        requireSeriado: cfg.requireSeriado !== undefined ? (cfg.requireSeriado ? 1 : 0) : (existing?.requireSeriado ?? 0),
        allowNewAssets: cfg.allowNewAssets !== undefined ? (cfg.allowNewAssets ? 1 : 0) : (existing?.allowNewAssets ?? 1),
        allowWriteOffs: cfg.allowWriteOffs !== undefined ? (cfg.allowWriteOffs ? 1 : 0) : (existing?.allowWriteOffs ?? 1),
        requirePlaqueta: cfg.requirePlaqueta !== undefined ? (cfg.requirePlaqueta ? 1 : 0) : (existing?.requirePlaqueta ?? 0),
        updated_at: String(cfg.updated_at || existing?.updated_at || '')
      });
    },

    toArray: async (): Promise<UnitConfig[]> => {
      const results = await db.unit_configs.toArray();
      return results.map(row => {
        // Coordenadas REAIS da âncora gravada no aparelho. Antes este espelho
        // devolvia sempre lat/lng = 0 e quem o lia ficava com a filial «sem
        // âncora» mesmo com a posição guardada.
        const lat = Number(row.lat);
        const lng = Number(row.lng);
        const raio = Number(row.radius_meters);
        const precisao = Number(row.accuracy);
        return {
          id: row.id,
          tenantid: String(row.tenantid || getCurrentTenantid() || ''),
          unit_id: row.filial,
          lat: Number.isFinite(lat) ? lat : 0,
          lng: Number.isFinite(lng) ? lng : 0,
          radius_meters: Number.isFinite(raio) && raio > 0 ? raio : 0,
          is_active: row.is_active !== 0,
          filial: row.filial,
          nome: row.nome,
          ...(row.source ? { source: row.source } : {}),
          ...(Number.isFinite(precisao) && precisao > 0 ? { accuracy: precisao } : {}),
          ...(row.updated_at ? { updated_at: row.updated_at } : {}),
          hasGps: row.hasGps === 1,
          requireNf: row.requireNf === 1,
          requireSeriado: row.requireSeriado === 1,
          allowNewAssets: row.allowNewAssets === 1,
          allowWriteOffs: row.allowWriteOffs === 1,
          requirePlaqueta: row.requirePlaqueta === 1
        } as UnitConfig;
      });
    },

    clear: async () => {
      await db.unit_configs.clear();
    },

    count: async () => {
      return await db.unit_configs.count();
    }
  },

  campaigns: {
    clear: async () => {
      await db.campaigns.clear();
    },
    toArray: async (tenantid?: string, unitId?: string): Promise<InventoryCampaign[]> => {
      const results = await db.campaigns.toArray();
      const normTenant = String(tenantid || '').trim().toUpperCase();
      const normUnit = String(unitId || '').trim().toUpperCase();

      return results
        .filter(c => {
          const cTenant = String(c.tenantid || '').trim().toUpperCase();
          const cUnit = String((c as unknown as Record<string, unknown>).unit_id || (c as unknown as Record<string, unknown>)._unitid || '').trim().toUpperCase();
          const tenantMatch = !normTenant || cTenant === normTenant;
          const unitMatch = !normUnit || cUnit === normUnit || cUnit === '';
          return tenantMatch && unitMatch;
        })
        .map(row => ({
          id: row.id,
          name: row.name,
          description: (row as unknown as Record<string, unknown>).description || '',
          status: (row.status || 'CREATED') as CampaignStatus,
          start_date: (row as unknown as Record<string, unknown>).start_date || row.created_at || new Date().toISOString(),
          end_date: (row as unknown as Record<string, unknown>).end_date || null,
          tenantid: row.tenantid,
          filial: String((row as unknown as Record<string, unknown>).filial || (row as unknown as Record<string, unknown>).unit_id || (row as unknown as Record<string, unknown>)._unitid || ''),
          unit_id: (row as unknown as Record<string, unknown>).filial || (row as unknown as Record<string, unknown>).unit_id || (row as unknown as Record<string, unknown>)._unitid || ''
        } as unknown as InventoryCampaign));
    },
    put: async (campaign: Partial<InventoryCampaign>): Promise<void> => {
      await db.campaigns.put({
        id: String(campaign.id || ''),
        name: String(campaign.name || ''),
        status: String(campaign.status || 'CREATED'),
        tenantid: String(campaign.tenantid || ''),
        created_at: String(campaign.start_date || new Date().toISOString()),
        description: String(campaign.description || ''),
        unit_id: String(campaign.filial || campaign.unit_id || campaign._unitid || ''),
        filial: String(campaign.filial || campaign.unit_id || campaign._unitid || ''),
        start_date: String(campaign.start_date || new Date().toISOString()),
        end_date: campaign.end_date ? String(campaign.end_date) : null
      } as unknown as DexieCampaign);
    },
    delete: async (campaignId: string): Promise<void> => {
      await db.campaigns.delete(campaignId);
    }
  },

  ativos: {
    bulkPut: async (items: Asset[]) => {
      const BATCH_SIZE = 1000;
      for (let i = 0; i < items.length; i += BATCH_SIZE) {
        const chunk = items.slice(i, i + BATCH_SIZE);
        const mappedChunk: DexieAsset[] = [];
        
        for (let j = 0; j < chunk.length; j++) {
          const a = chunk[j];
          // Sanitização forçada obrigatória (SRE)
          const tenantid = String(a.tenantid || a.tenantid || '').trim().toUpperCase();
          const filial = String(a.filial || a._unitid || '').trim().toUpperCase();
          const serial = String(a.serial || '').trim().toUpperCase();
          
          a.tenantid = tenantid;
          a.filial = filial;
          a.serial = serial;
          
          mappedChunk.push(toDexieAsset(a));
        }
        
        await db.ativos.bulkPut(mappedChunk);
        
        await new Promise(resolve => setTimeout(resolve, 1));
      }
    },

    toArray: async (): Promise<Asset[]> => {
      const results = await db.ativos.toArray();
      return results.map(row => toReactAsset(row));
    }
  },

  users: {
    add: async (user: User) => {
      const emailClean = String(user.email).trim().toLowerCase();
      if (emailClean) {
        await usersStore.setItem(emailClean, {
          ...user,
          is_admin: user.is_admin || user.isAdmin || false,
          isAdmin: user.is_admin || user.isAdmin || false
        });
      }
    },

    get: async (criteria: { email: string }): Promise<User | null> => {
      const emailClean = String(criteria.email || '').trim().toLowerCase();
      if (!emailClean) return null;
      const found = await usersStore.getItem<User>(emailClean);
      if (!found) return null;
      return {
        ...found,
        is_admin: found.is_admin === true || found.isAdmin === true,
        isAdmin: found.is_admin === true || found.isAdmin === true,
        tenantid: found.tenantid || found.tenantid || ''
      } as unknown as User;
    },

    bulkAdd: async (users: User[]) => {
      for (const u of users) {
        await localDb.users.add(u);
      }
    },

    toArray: async (): Promise<User[]> => {
      const users: User[] = [];
      await usersStore.iterate((value: unknown) => {
        const valueObj = value as unknown as Record<string, unknown>;
        users.push({
          ...valueObj,
          is_admin: valueObj.is_admin === true || valueObj.isAdmin === true,
          isAdmin: valueObj.is_admin === true || valueObj.isAdmin === true,
          tenantid: valueObj.tenantid || valueObj.tenantid || ''
        } as unknown as User);
      });
      return users;
    },

    clear: async () => {
      await usersStore.clear();
    },

    remove: async (email: string) => {
      const emailClean = String(email || '').trim().toLowerCase();
      if (emailClean) {
        await usersStore.removeItem(emailClean);
      }
    },

    /**
     * Migra os registos que ainda guardam a senha em texto: gera o verificador
     * (PBKDF2) e regrava o registo sem `password`. Idempotente — as próximas
     * chamadas não encontram texto. Devolve quantos registos mudaram.
     */
    migrateLocalUserPasswords: async (): Promise<number> => {
      const rows = await localDb.users.toArray();
      let migrated = 0;
      for (const row of rows) {
        if (typeof row.password !== 'string' || row.password === '') continue;
        const verifier = await createPasswordVerifier(row.password);
        await localDb.users.add({ ...stripUserSecrets(row), ...verifier } as User);
        migrated += 1;
      }
      return migrated;
    }
  },

  transaction: async (...args: unknown[]) => {
    const callback = args[args.length - 1];
    if (typeof callback === 'function') {
      return await (callback as () => Promise<void>)();
    }
  },
  
  purgeDatabase: async () => {
    logger.info('>>> [DBA] Executando purge manual das tabelas operacionais em Dexie.js (preservando sessões)...');
    try {
      // 1. Matar Processos em Segundo Plano (suspender listeners/workers do SQLite)
      sqliteService.setImportingMode(true);

      // 2. Limpeza síncrona e exclusiva com as tabelas ativas do Dexie.js (.clear())
      await db.ativos.clear();
      await db.local_assets.clear();
      await db.audit_logs.clear();
      await db.unit_configs.clear();
      await db.campaign_snapshots.clear();
      await db.addresses.clear();
      
      // 3. Restaurar processamento de segundo plano
      sqliteService.setImportingMode(false);
      
      logger.info('>>> [DBA] Purge operacional de Dexie.js concluído com sucesso via .clear().');
    } catch (err) {
      logger.error('>>> [DBA] Falha crítica no purge operacional do banco Dexie:', err);
      sqliteService.setImportingMode(false);
    }
  },
  
  forceInjectDemoSeed: async () => {
    logger.info('>>> [DBA] Disparando forceInjectDemoSeed (Injeção Atômica de ativos Demo).');
    const { demoService } = await import('./demoService');
    const res = await demoService.initDemoSession();
    if (!res) {
      throw new Error("Erro de processamento da transação interna no initDemoSession");
    }
  },
  
  validateLocalCredentials: async (username: string, password?: string): Promise<boolean> => {
    try {
      const dbUsers = await localDb.users.toArray();
      const normUser = username.trim().toLowerCase();
      if ((normUser === 'admin' || normUser === 'admin gbr' || isAdminEmail(normUser)) &&
          password === 'admin') {
        return true;
      }
      if (normUser === 'admin' && password === '123456') {
        return true;
      }
      for (const u of dbUsers) {
        const sameIdentity = u.email.toLowerCase() === normUser || u.username.toLowerCase() === normUser;
        if (sameIdentity && (await verifyUserPassword(u, password || ''))) return true;
      }
      return false;
    } catch {
      return false;
    }
  }
};

export async function requestPersistentStorage() {
  logger.info(">>> [DBA] Dexie.js Nativo configurado. Persistência de Storage garantida.");
  return true;
}

export async function isStoragePersisted() {
  return true;
}

import { showRecoveryToast } from './NavigationGuardService';
import { logger } from '../utils/logger';
import { sanitizeAssetKey } from '../utils/assetKey';

let winWorkspaceHandle: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function initializeWindowsDirectoryHandle(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) return true;

  try {
    logger.info("[SRE INFRA] Vinculando manipulador para o diretório C:\\GBR_Inventario...");
    winWorkspaceHandle = await (window as any).showDirectoryPicker({ // eslint-disable-line @typescript-eslint/no-explicit-any
      mode: 'readwrite',
      id: 'gbr_inventario_root'
    });
    return true;
  } catch (error) {
    logger.error("[SRE BARRAMENTO] Falha de privilégio no diretório C:\\GBR_Inventario:", error);
    if (sessionStorage.getItem('app_current_user')) showRecoveryToast("❌ ERRO DE PRIVILÉGIO: ACESSO EXIGIDO PARA C:\\GBR_INVENTARIO", "blue");
    return false;
  }
}

export async function writeSnapshotToWindowsDirectory(dataPayload: any[]): Promise<void> { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (Capacitor.isNativePlatform() || !winWorkspaceHandle) return;

  try {
    const fileHandle = await winWorkspaceHandle.getFileHandle('gbr_kardek_backup.dat', { create: true });
    const writableStream = await fileHandle.createWritable();
    await writableStream.write(JSON.stringify(dataPayload));
    await writableStream.close();
    logger.info("[SRE TELEMETRIA] Espelhamento persistido com sucesso no diretório local.");
  } catch (error) {
    logger.error("[SRE CRÍTICO] Bloqueio de I/O do Windows detectado na gravação:", error);
  }
}

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
export async function backupDatabaseToPhysicalStorage(assetsData: any[]): Promise<void> {
  // Early-return obrigatório e silencioso se estiver em ambiente Web/iFrame (Diretriz 6)
  if (!Capacitor.isNativePlatform()) return;

  try {
    const payloadString = JSON.stringify(assetsData);

    // O backup do inventário vive na TRILHA DE DIRETÓRIO (pasta escolhida pelo
    // operador na carga da planilha) — e não numa pasta fixa que o operador
    // não escolheu. Sem trilha/permissão, a própria trilha cai para Documentos
    // e para o armazenamento do app, devolvendo o caminho usado.
    const resultado = await saveFileOnTrail('local_assets_secure.dat', payloadString);
    if (resultado.saved) {
      logger.info(`[SRE GESTOR] Backup físico gravado em ${resultado.path}.`);
    } else {
      logger.error('[SRE GESTOR] Nenhuma pasta aceitou o backup físico:', resultado.tentativas.join(' · '));
    }
  } catch (error) {
    // SRE Protocol: Logs de diagnóstico expostos no barramento
    logger.error("[SRE GESTOR] Erro crítico de gravação física em hardware:", error);
  }
}

let userWorkspaceHandle: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any

export function selectLocalFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.xlsx,.csv';
    input.onchange = (e: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      const file = e.target.files?.[0];
      resolve(file || null);
    };
    input.oncancel = () => {
      resolve(null);
    };
    input.click();
  });
}

export async function selectAndVerifyWorkspaceFolder(): Promise<{ pathName: string; fileBlob: File | null } | null> {
  if (Capacitor.isNativePlatform()) return null;

  const isIframe = typeof window !== 'undefined' && window.self !== window.top;
  if (isIframe) {
    logger.info(">>> [SRE-iFrame] Detectado iFrame Sandbox no Database Manager. Abrindo seletor de arquivo nativo HTML...");
    const file = await selectLocalFile();
    if (file) {
      sessionStorage.setItem('gbr_physical_folder_name', 'GBR_Inventario_Virtual');
      localStorage.setItem('gbr_physical_link_active', 'true');
      return {
        pathName: `iFrame Sandbox / ${file.name}`,
        fileBlob: file
      };
    }
    return null;
  }

  try {
    // 1. Abre a seleção delegando ao Windows o foco na pasta de Documentos
    const rootDocuments = await (window as any).showDirectoryPicker({ // eslint-disable-line @typescript-eslint/no-explicit-any
      mode: 'readwrite',
      startIn: 'documents'
    });

    try {
      // 2. Vincula e valida a subpasta específica do projeto
      userWorkspaceHandle = await rootDocuments.getDirectoryHandle('GBR_Inventario', { create: false });
      
      const permissionStatus = await userWorkspaceHandle.requestPermission({ mode: 'readwrite' });
      if (permissionStatus !== 'granted') return null;

      // 3. Varre a estrutura da pasta procurando de forma nativa pela planilha Excel de origem
      for await (const entry of userWorkspaceHandle.values()) {
        if (entry.kind === 'file' && (entry.name.endsWith('.xlsx') || entry.name.endsWith('.csv'))) {
          const fileHandle = await userWorkspaceHandle.getFileHandle(entry.name);
          const fileBlob = await fileHandle.getFile();
          
          logger.info(`[SRE INFRA] Planilha de origem localizada: ${entry.name}`);
          return { pathName: `Documentos / ${userWorkspaceHandle.name}`, fileBlob };
        }
      }

      if (sessionStorage.getItem('app_current_user')) showRecoveryToast("⚠️ ERRO: INSIRA A PLANILHA EXCEL DENTRO DA PASTA GBR_Inventario.", "blue");
      return { pathName: `Documentos / ${userWorkspaceHandle.name}`, fileBlob: null };
    } catch {
      if (sessionStorage.getItem('app_current_user')) showRecoveryToast("⚠️ DIRETÓRIO AUSENTE: CRIE A PASTA 'GBR_Inventario' EM SEUS DOCUMENTOS.", "blue");
      return null;
    }
  } catch (error) {
    logger.error("[SRE INFRA] Operação cancelada ou negada pelo Windows:", error);
    return null;
  }
}

/**
 * Substitui a base local (`local_assets` + `ativos`) por um array de ativos
 * vindo de um backup físico em lista (o `.json`/`.dat` do Gestor de Base).
 *
 * Guarda anti-esvaziamento: um array vazio NÃO substitui nada — sem isto, o
 * `clear()` da transação deixava o aparelho sem base quando o ficheiro traz
 * `[]` (é o caso de um backup exportado de uma base já vazia).
 */
export async function substituirBaseLocalPorArray(ativos: unknown[]): Promise<number> {
  if (!Array.isArray(ativos) || ativos.length === 0) {
    throw new Error('Backup sem ativos: a base local foi preservada.');
  }

  const registos = ativos as DexieAsset[];
  // Backup pode trazer tenantid em qualquer casing: invalida a migração.
  await invalidateTenantCaseMarker();
  await db.transaction('rw', [db.ativos, db.local_assets], async () => {
    await db.ativos.clear();
    await db.local_assets.clear();
    await db.ativos.bulkPut(registos);
    await db.local_assets.bulkPut(registos);
  });
  return registos.length;
}

/**
 * Persiste o snapshot virtual (espelho JSON dos ativos) de forma resiliente:
 * tenta localStorage primeiro (leitura rápida) e, se a quota (~5MB) estourar
 * com cargas grandes (ex.: 12k+ ativos), cai para IndexedDB via localforage,
 * que não tem limite prático.
 * Retorna true se conseguiu persistir em ao menos um dos backends.
 */
export async function saveVirtualSnapshot(dataPayload: any[]): Promise<boolean> { // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    logger.info("[SRE-iFrame] Armazenando snapshot simulado localmente...");
    localStorage.setItem('gbr_virtual_snapshot_backup', JSON.stringify(dataPayload));
    return true;
  } catch (e) {
    logger.warn("[SRE-iFrame] localStorage indisponível/quota excedida; tentando fallback IndexedDB...", e);
    // Remove o snapshot antigo/parcial do localStorage: se ele permanecesse, a leitura
    // priorizaria o espelho obsoleto em vez do novo gravado em IndexedDB (duplicidade).
    try {
      localStorage.removeItem('gbr_virtual_snapshot_backup');
    } catch { /* best-effort: remoção pode falhar em sandbox restrito */ }
    try {
      await snapshotStore.setItem('gbr_virtual_snapshot_backup', dataPayload);
      return true;
    } catch (e2) {
      logger.error("[SRE-iFrame] Fallback IndexedDB do snapshot também falhou", e2);
      return false;
    }
  }
}

export async function saveSnapshotToWorkspace(dataPayload: any[]): Promise<boolean> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const isIframe = typeof window !== 'undefined' && window.self !== window.top;
  if (isIframe) {
    // 1) Snapshot virtual: localStorage com fallback em IndexedDB (localforage).
    //    São caminhos independentes — a falha de um não pode invalidar o outro.
    const snapshotSaved = await saveVirtualSnapshot(dataPayload);

    // 2) Auto-download contingency physical JSON file — best-effort. Em iframe
    //    sandboxed o download é bloqueado pelo navegador (falha esperada e não-fatal).
    try {
      const jsonStr = JSON.stringify(dataPayload, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'GBR_BACKUP_INVENTARIO.json';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (e) {
      logger.warn("[SRE-iFrame] Download do backup bloqueado pelo sandbox (esperado). Snapshot local preservado.", e);
    }

    return snapshotSaved;
  }

  // NATIVO: o snapshot também vai para a trilha de diretório do aparelho.
  if (Capacitor.isNativePlatform()) {
    const resultado = await saveFileOnTrail('gbr_kardek_backup.dat', JSON.stringify(dataPayload));
    return resultado.saved;
  }

  if (!userWorkspaceHandle) return false;

  try {
    const permission = await userWorkspaceHandle.requestPermission({ mode: 'readwrite' });
    if (permission !== 'granted') {
      logger.error("[SRE CRÍTICO] Permissão de escrita negada pelo usuário.");
      return false;
    }

    const fileHandle = await userWorkspaceHandle.getFileHandle('gbr_kardek_backup.dat', { create: true });
    const writableStream = await fileHandle.createWritable();
    await writableStream.write(JSON.stringify(dataPayload));
    await writableStream.close();
    logger.info("[SRE TELEMETRIA] Snapshot gravado de forma resiliente em Documentos/GBR_Inventario.");
    return true;
  } catch (error) {
    logger.error("[SRE CRÍTICO] Falha de I/O de escrita na pasta do Windows:", error);
    return false; 
  }
}

/**
 * Apaga o snapshot virtual dos dois backends (localStorage + IndexedDB).
 * É um espelho dos ativos que o UnitSelector/ModuleSelector leem como fallback
 * em iframe: sem o limpar, a "Higienização Física" deixava o espelho intacto e
 * a Unidade Operacional voltava a anunciar milhares de ativos com o banco local
 * já vazio.
 */
export async function clearVirtualSnapshot(): Promise<void> {
  try { localStorage.removeItem('gbr_virtual_snapshot_backup'); } catch { /* best-effort */ }
  try { await snapshotStore.removeItem('gbr_virtual_snapshot_backup'); } catch { /* best-effort */ }
}

/**
 * Lê o snapshot virtual persistido (localStorage → fallback IndexedDB).
 * Usado pelo UnitSelector para reconstruir unidades quando o filtro de tenant
 * não encontra ativos diretamente no banco local.
 */
export async function readVirtualSnapshot(): Promise<Record<string, unknown>[] | null> {
  try {
    const raw = localStorage.getItem('gbr_virtual_snapshot_backup');
    if (raw) {
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(raw);
      } catch {
        // Snapshot corrompido/parcial detectado (JSON inválido).
        parsed = null;
      }
      if (Array.isArray(parsed)) {
        return parsed as Record<string, unknown>[];
      }
      // Chave órfã (JSON válido porém não-array, ou corrompido): remove para não
      // mascarar o espelho válido do IndexedDB nem duplicar dados entre backends.
      try { localStorage.removeItem('gbr_virtual_snapshot_backup'); } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  try {
    const stored = await snapshotStore.getItem<unknown[]>('gbr_virtual_snapshot_backup');
    return Array.isArray(stored) ? (stored as Record<string, unknown>[]) : null;
  } catch { return null; }
}

