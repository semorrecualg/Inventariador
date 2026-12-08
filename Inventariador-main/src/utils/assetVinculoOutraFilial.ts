/**
 * VÍNCULO DE OUTRA FILIAL NA NUVEM (`filial_contrato_inventariado`/`codigo_atribuido_destino`)
 * ============================================================================
 * O bem localizado noutra filial é COPIADO para a filial de contrato e o
 * registo de origem fica marcado como já inventariado. Esse vínculo vivia só
 * no aparelho (`_filialContratoInventariado`, `_codigoAtribuidoDestino`,
 * `_history`), e o pull remonta a linha a partir da nuvem: ao reinstalar ou
 * noutro telemóvel a origem voltava sem vínculo nenhum.
 *
 * Aqui vive a ponte das duas colunas de `public.assets`
 * (`scripts/assets-vinculo-outra-filial.sql`), no MESMO formato de
 * `utils/assetAddress` (`local_master`) e `utils/assetGps`:
 *
 *   envio  — as colunas só entram no payload quando há valor local, por isso um
 *            aparelho antigo (ou um ativo sem vínculo) nunca apaga o que outro
 *            já subiu;
 *   pull   — a linha da nuvem volta ao vocabulário do app, e a mera presença da
 *            filial de contrato marca `_inventariadoEmOutraFilial` (é dela que
 *            `tagService` deriva a tag ADOTADO DE OUTRA FILIAL).
 *
 * Colunas ausentes não quebram nada: o envio remove a coluna do lote e reenvia
 * (PGRST204) e o download da base pede a coluna só se ela existir.
 */

import type { Asset } from '../types';

/** Coluna da nuvem: filial de contrato onde a cópia foi gravada. */
export const COLUNA_FILIAL_CONTRATO = 'filial_contrato_inventariado';
/** Coluna da nuvem: etiqueta `CMD_R_…_*` atribuída à cópia no destino. */
export const COLUNA_CODIGO_DESTINO = 'codigo_atribuido_destino';

/**
 * Campo de vínculo: as duas grafias locais (`_filialContratoInventariado`,
 * `_codigoAtribuidoDestino`) e as colunas da nuvem, já que um registo lido da
 * base pode trazer as colunas antes de passar pela ponte do pull.
 */
type CamposDoVinculo = Asset & Record<string, unknown>;

const texto = (valor: unknown): string =>
  valor === null || valor === undefined ? '' : String(valor).trim();

/**
 * Colunas do vínculo a enviar no upsert.
 *
 * Sem valor local a coluna fica FORA do payload — a mesma regra do GPS e do
 * `local_master`: a ausência não é uma decisão, e um `null` apagaria o vínculo
 * que outro aparelho já subiu.
 */
export const assetVinculoColumns = (asset: CamposDoVinculo): Record<string, string> => {
  const filial = texto(asset._filialContratoInventariado) || texto(asset[COLUNA_FILIAL_CONTRATO]);
  const codigo = texto(asset._codigoAtribuidoDestino) || texto(asset[COLUNA_CODIGO_DESTINO]);
  return {
    ...(filial ? { [COLUNA_FILIAL_CONTRATO]: filial } : {}),
    ...(codigo ? { [COLUNA_CODIGO_DESTINO]: codigo } : {}),
  };
};

/**
 * Vínculo que desceu da nuvem, no vocabulário do app.
 *
 * A coluna é a prova durável: se a filial de contrato está gravada, o registo
 * foi inventariado noutra filial — mesmo que o `_history` e a tag runtime
 * tenham ficado pelo caminho. Devolve `{}` quando a linha não tem vínculo.
 */
export const vinculoDaNuvem = (row: Record<string, unknown>): Record<string, unknown> => {
  const filial = texto(row[COLUNA_FILIAL_CONTRATO]);
  const codigo = texto(row[COLUNA_CODIGO_DESTINO]);
  if (!filial && !codigo) return {};
  return {
    _inventariadoEmOutraFilial: true,
    ...(filial ? { _filialContratoInventariado: filial } : {}),
    ...(codigo ? { _codigoAtribuidoDestino: codigo } : {}),
  };
};
