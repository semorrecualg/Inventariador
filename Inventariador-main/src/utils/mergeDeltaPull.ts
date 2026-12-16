import type { Asset } from '../types';
import { preservarGpsMaisRecente } from './assetGps';
import { valorDeAquisicao } from './valorAquisicao';
import { mesclarConflitoPorCampo } from './mergePorCampo';

/**
 * O DELTA DO PULL — quem vence e quem volta ao disco
 * ============================================================================
 * O delta é o pull do dia a dia: chegam da nuvem as linhas alteradas desde o
 * checkpoint e o estado local é remontado por cima (as alterações por enviar
 * continuam a prevalecer). O download já gravou essas linhas nos espelhos; o
 * que precisa de uma escrita extra é só aquilo que a decisão DESTE aparelho
 * repôs por cima delas:
 *
 *   · GPS local mais recente (`preservarGpsMaisRecente` — item 9);
 *   · edição local ainda por enviar (`dirtyIds`).
 *
 * Uma linha que veio da nuvem e não tem decisão local não ganha escrita: é
 * exactamente o mesmo conteúdo que o download acabou de gravar. A lista
 * `decisaoLocal` é a entrada da única escrita do delta
 * (`sqliteService.persistAssetsBatch`), e é por isso que ela é devolvida em
 * separado do estado.
 *
 * Regras que NÃO mudam com isto: uma linha nova da nuvem entra no estado; uma
 * pendência local que não veio no delta continua no estado (já está no disco) e
 * não é reescrita.
 */
export interface EntradaDoDelta {
  /** O estado em memória antes do delta. */
  prevAssets: Asset[];
  /** Só as linhas que o delta trouxe (e que o download acabou de gravar). */
  cloudAssets: Asset[];
  /** `primarykey`s com alteração local por enviar. */
  dirtyIds: string[];
}

export interface ResultadoDoDelta {
  /** O estado remontado, na ordem anterior + as linhas novas do delta. */
  assets: Asset[];
  /** Linhas cuja decisão local venceu a da nuvem — as únicas a regravar. */
  decisaoLocal: Asset[];
}

export const mergeDeltaPull = ({
  prevAssets,
  cloudAssets,
  dirtyIds
}: EntradaDoDelta): ResultadoDoDelta => {
  const byId = new Map(prevAssets.map(a => [String(a.id), a]));
  const decisaoLocal: Asset[] = [];

  for (const daNuvem of cloudAssets) {
    const local = byId.get(String(daNuvem.id));
    if (!local) {
      // Linha nova: o download já a gravou e o estado passa a tê-la.
      byId.set(String(daNuvem.id), daNuvem);
      continue;
    }
    // O delta também não regride a coordenada: a linha da nuvem só substitui o
    // ponto quando é mais recente que a leitura local.
    const gpsDaqui = preservarGpsMaisRecente(local, daNuvem) as Record<string, unknown>;
    // A nuvem não guarda `_sourceRow` e pode ter o valor a zero: o que só este
    // aparelho tem (prova da planilha e valor) não se perde no delta.
    const valorDaqui: Record<string, unknown> = {};
    const localReg = local as unknown as Record<string, unknown>;
    const nuvemReg = daNuvem as unknown as Record<string, unknown>;
    if (localReg._sourceRow && typeof localReg._sourceRow === 'object' && !(nuvemReg._sourceRow && typeof nuvemReg._sourceRow === 'object')) {
      valorDaqui._sourceRow = localReg._sourceRow;
    }
    if (valorDeAquisicao(nuvemReg) <= 0) {
      const doLocal = valorDeAquisicao(localReg);
      if (doLocal > 0) {
        valorDaqui.vlraquisic = doLocal;
        valorDaqui._is_synced = 0;
      }
    }
    const merged = { ...daNuvem, ...gpsDaqui, ...valorDaqui } as Asset;
    byId.set(String(daNuvem.id), merged);
    if (Object.keys(gpsDaqui).length > 0 || Object.keys(valorDaqui).length > 0) decisaoLocal.push(merged);
  }

  const assets = Array.from(byId.values());

  if (dirtyIds.length > 0) {
    const veioNoDelta = new Set(cloudAssets.map(a => String(a.id)));
    for (const id of dirtyIds) {
      const localDirty = prevAssets.find(a => String(a.id) === id);
      if (!localDirty) continue;
      const index = assets.findIndex(a => String(a.id) === id);
      if (index === -1) {
        // Pendência que não veio no delta: já está no disco, entra só no estado.
        assets.push(localDirty);
        continue;
      }
      // CONFLITO POR CAMPO (item 24b) — o delta usa a mesma regra do pull
      // completo: a conferência e o ponto de GPS ficam com a leitura mais
      // recente (a da nuvem pode ser de outro auditor), o resto é deste
      // aparelho, e a exclusão da nuvem vence o registo inteiro.
      const porCampo = mesclarConflitoPorCampo(
        assets[index] as unknown as Record<string, unknown>,
        localDirty as unknown as Record<string, unknown>
      );
      assets[index] = porCampo.registo as unknown as Asset;
      if (porCampo.exclusaoVenceu) continue;
      // Só a linha que o download acabou de sobrescrever precisa de voltar ao
      // disco; uma pendência fora do delta ficou intacta nos espelhos.
      if (veioNoDelta.has(String(localDirty.id))) decisaoLocal.push(assets[index]);
    }
  }

  return { assets, decisaoLocal };
};
