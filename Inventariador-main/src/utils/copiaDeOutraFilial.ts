/**
 * CÓPIA DE BEM LOCALIZADO EM OUTRA FILIAL (`CMD_R_`)
 * ============================================================================
 * Quando o auditor não encontra a plaqueta na filial de contrato, pesquisa as
 * outras filiais e, ao confirmar, o bem é **copiado** para a filial de contrato
 * (com registro adotado próprio) — o registo de origem fica onde está, marcado
 * como já inventariado em outra filial.
 *
 * Aqui vive o que os dois lados do vínculo têm de partilhar:
 *
 *   - o prefixo da etiqueta do destino, `CMD_R_<FILIAL DE ORIGEM>_*`, e a
 *     pergunta «isto é uma cópia de outra filial?»;
 *   - o patch que marca a ORIGEM (conferência, vínculo e histórico).
 *
 * PORQUE O PREFIXO É LIDO PELA TAG
 * ----------------------------------------------------------------------------
 * `TAG_INVENTARIO` é runtime local: não é coluna da nuvem e o pull remonta a
 * linha com o que desceu. A `etiqueta`, essa, desce sempre — por isso a tag
 * «ADOTADO DE OUTRA FILIAL» é DERIVADA do prefixo (`tagService`), e o destino
 * continua certo mesmo depois de um pull, de um restauro ou noutro aparelho.
 */
import type { Asset } from '../types';
import { TagInventario } from '../types';
import { marcarConferido } from './conferencia';
import { marcarAlteracaoLocal } from './pendencia';
import { adicionarAoHistorico, serializarHistorico } from './historicoDoAtivo';

/** Prefixo da etiqueta gravada na filial de contrato: `CMD_R_..._*`. */
export const PREFIXO_COPIA_OUTRA_FILIAL = 'CMD_R_';

/** Ação gravada no `_history` e na auditoria da origem. */
export const ACAO_INVENTARIADO_EM_OUTRA_FILIAL = 'INVENTARIADO_EM_OUTRA_FILIAL';

/** `"010101 CICOPAL GO"` → `CMD_R_010101_CICOPAL_GO_*`. */
export const etiquetaDeCopiaDeOutraFilial = (filial: unknown): string =>
  `${PREFIXO_COPIA_OUTRA_FILIAL}${String(filial ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'SEM_FILIAL'}_*`;

/**
 * O ativo (ou a etiqueta) é uma cópia feita a partir de outra filial?
 * Aceita o `Asset` inteiro ou a etiqueta em texto, porque a mesma pergunta é
 * feita ao registo (tag) e ao valor lido do código.
 */
export const ehCopiaDeOutraFilial = (valor: unknown): boolean => {
  const etiqueta =
    typeof valor === 'string'
      ? valor
      : (valor as { etiqueta?: unknown } | null | undefined)?.etiqueta;
  return String(etiqueta ?? '').trim().toUpperCase().startsWith(PREFIXO_COPIA_OUTRA_FILIAL);
};

export interface DadosDaOrigemInventariada {
  /** Filial de contrato onde a cópia foi gravada. */
  filialContrato: string;
  /** Etiqueta atribuída à cópia no destino. */
  codigoAtribuidoDestino: string;
  /** Quem confirmou (e-mail do auditor). */
  auditor: string;
  /** Filial do próprio registo de origem (para o histórico). */
  filialOrigem?: string;
  /** Momento da confirmação (ISO); injetado no teste para ser determinístico. */
  agora?: string;
}

/**
 * Marca o registo de ORIGEM como inventariado em outra filial.
 *
 * Não move nada: filial, endereço e dados do bem ficam como estão. O que muda
 * é a prova de que o bem foi encontrado (conferência), a tag dos dois lados do
 * vínculo, os campos de rastreio e a entrada de histórico com data, auditor,
 * filial de contrato e código atribuído no destino.
 */
export const marcarOrigemInventariadaEmOutraFilial = (
  origem: Asset,
  dados: DadosDaOrigemInventariada,
): Asset => {
  const agora = dados.agora ?? new Date().toISOString();
  const filialContrato = String(dados.filialContrato || '').trim();
  const codigoAtribuidoDestino = String(dados.codigoAtribuidoDestino || '').trim();
  const auditor = String(dados.auditor || 'operador').trim();

  return {
    ...origem,
    ...marcarConferido(agora),
    TAG_INVENTARIO: TagInventario.ADOTADO_OUTRA_FILIAL,
    _auditor: auditor,
    _inventariadoEmOutraFilial: true,
    _filialContratoInventariado: filialContrato,
    _codigoAtribuidoDestino: codigoAtribuidoDestino,
    _dataInventarioOutraFilial: agora,
    _history: serializarHistorico(
      adicionarAoHistorico(origem._history, {
        action: ACAO_INVENTARIADO_EM_OUTRA_FILIAL,
        details: `Inventariado na filial de contrato ${filialContrato}. Código atribuído no destino: ${codigoAtribuidoDestino}`,
        timestamp: agora,
        user: auditor,
        filial_contrato_inventariado: filialContrato,
        codigo_atribuido_destino: codigoAtribuidoDestino,
        filial_origem: String(dados.filialOrigem || '').trim(),
      }),
    ),
    ...marcarAlteracaoLocal(),
    // `_history` é TEXT na base e array no ecrã: o patch atravessa a fronteira
    // já serializado (mesma forma que a ficha e o cartão gravam).
  } as unknown as Asset;
};

/* ============================================================================
 * PONTE COM A NUVEM — `filial_contrato_inventariado` / `codigo_atribuido_destino`
 * O vínculo vivia só no aparelho e o pull remonta a linha a partir da nuvem:
 * ao reinstalar ou noutro telemóvel a origem voltava sem vínculo. As duas
 * colunas de `scripts/assets-vinculo-outra-filial.sql` fecham esse buraco, com
 * a mesma forma de `utils/assetAddress` (`local_master`) e `utils/assetGps`:
 *
 *   envio — a coluna só entra no payload quando há valor local, por isso um
 *           aparelho antigo (ou um ativo sem vínculo) nunca apaga o que outro
 *           já subiu;
 *   pull  — a linha volta ao vocabulário do app e a presença da filial de
 *           contrato liga `_inventariadoEmOutraFilial`, a marca de que
 *           `tagService` deriva a tag ADOTADO DE OUTRA FILIAL na origem.
 *
 * Coluna ausente não quebra nada: o envio remove-a do lote e reenvia
 * (PGRST204) e o download da base pede-a só se ela existir.
 * ========================================================================== */

/** Coluna da nuvem: filial de contrato onde a cópia foi gravada. */
export const COLUNA_FILIAL_CONTRATO = 'filial_contrato_inventariado';
/** Coluna da nuvem: etiqueta `CMD_R_…_*` atribuída à cópia no destino. */
export const COLUNA_CODIGO_DESTINO = 'codigo_atribuido_destino';

const textoDe = (valor: unknown): string =>
  valor === null || valor === undefined ? '' : String(valor).trim();

/**
 * Colunas do vínculo a enviar no upsert.
 *
 * Sem valor local a coluna fica FORA do payload — a mesma regra do GPS e do
 * `local_master`: a ausência não é uma decisão, e um `null` apagaria o vínculo
 * que outro aparelho já subiu.
 */
export const assetVinculoColumns = (asset: Asset): Record<string, string> => {
  const campos = asset as unknown as Record<string, unknown>;
  const filial = textoDe(campos._filialContratoInventariado) || textoDe(campos[COLUNA_FILIAL_CONTRATO]);
  const codigo = textoDe(campos._codigoAtribuidoDestino) || textoDe(campos[COLUNA_CODIGO_DESTINO]);
  return {
    ...(filial ? { [COLUNA_FILIAL_CONTRATO]: filial } : {}),
    ...(codigo ? { [COLUNA_CODIGO_DESTINO]: codigo } : {}),
  };
};

/**
 * Vínculo que desceu da nuvem, no vocabulário do app.
 *
 * A coluna é a prova durável: se a filial de contrato está gravada, o registo
 * foi inventariado noutra filial — mesmo que a tag runtime e o `_history`
 * tenham ficado pelo caminho. Devolve `{}` quando a linha não tem vínculo.
 */
export const vinculoDaNuvem = (row: Record<string, unknown>): Record<string, unknown> => {
  const filial = textoDe(row[COLUNA_FILIAL_CONTRATO]);
  const codigo = textoDe(row[COLUNA_CODIGO_DESTINO]);
  if (!filial && !codigo) return {};
  return {
    _inventariadoEmOutraFilial: true,
    ...(filial ? { _filialContratoInventariado: filial } : {}),
    ...(codigo ? { _codigoAtribuidoDestino: codigo } : {}),
  };
};
