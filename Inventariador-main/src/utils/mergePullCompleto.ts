/**
 * MERGE DE UMA LINHA DO PULL COMPLETO
 * ============================================================================
 * O pull completo remonta cada linha da nuvem com o que só este aparelho tem:
 *
 *   · GPS local mais recente (`preservarGpsMaisRecente` — item 9);
 *   · prova literal da planilha e valor de aquisição (`preservarValorDeAquisicaoLocal`);
 *   · pendência local por subir (`preservarPendenciaLocal`), excepto quando a
 *     nuvem diz «apagado».
 *
 * A decisão vive aqui para o delta (`mergeDeltaPull`) e o pull completo
 * (App.tsx) poderem ser comparados com a mesma entrada.
 */
import type { Asset } from '../types';
import { preservarGpsMaisRecente } from './assetGps';
import { preservarValorDeAquisicaoLocal } from './valorAquisicao';
import { devePreservarPendencia, preservarPendenciaLocal } from './pendencia';

export interface LinhaDoPull {
  /** Linha que fica no estado. */
  registo: Asset;
  /** A decisão local venceu a nuvem: a linha precisa de voltar ao disco. */
  decisaoLocal: boolean;
}

export const mesclarLinhaDoPull = (cloudAsset: Asset, local?: Asset): LinhaDoPull => {
  // GPS: a linha da nuvem pode trazer um ponto mais antigo do que a leitura de
  // campo deste aparelho (envio anterior, outro aparelho).
  const gpsDaqui = preservarGpsMaisRecente(local, cloudAsset) as Record<string, unknown>;
  // A nuvem não guarda `_sourceRow` e pode ter `vlraquisic = 0`.
  const valorDaqui = preservarValorDeAquisicaoLocal(
    cloudAsset as unknown as Record<string, unknown>,
    local as unknown as Record<string, unknown> | undefined
  );
  const base = { ...cloudAsset, ...gpsDaqui, ...valorDaqui };
  // EXCLUSÃO VENCE: com a linha apagada na nuvem não se preserva a pendência.
  const preservaPendencia = devePreservarPendencia(cloudAsset, local);
  const merged = preservaPendencia
    ? { ...base, ...preservarPendenciaLocal(local, cloudAsset) }
    : base;
  return {
    registo: merged as Asset,
    decisaoLocal: Object.keys(gpsDaqui).length > 0 || Object.keys(valorDaqui).length > 0 || preservaPendencia
  };
};
