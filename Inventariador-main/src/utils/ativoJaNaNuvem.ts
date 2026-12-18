/**
 * O PENDENTE QUE JÁ ESTÁ NA NUVEM NÃO ESPERA POR UM CLIQUE
 * ============================================================================
 * O aparelho guarda o selo `_is_synced = 0` e o cartão conta-o como «por
 * enviar». Mas o mesmo ativo pode já ter linha na tabela `assets` — subiu por
 * outro caminho (espelhamento, outro aparelho, um envio que a nuvem aceitou e
 * o aparelho não chegou a carimbar). Nesse caso não há nada a enviar: falta só
 * o selo local.
 *
 * Marcar às cegas pelo `primarykey` seria perder trabalho: um registo pendente
 * com uma conferência nova tem a MESMA chave da linha antiga da nuvem. Por isso
 * este módulo compara o registo local com a linha da nuvem campo a campo — só
 * um registo IGUAL ao que o envio escreveria é dado como «já está lá».
 *
 * A projeção segue a do envio (`syncService.processDataSyncQueue` e
 * `supabaseService.syncAssetsToCloud`): mesmas colunas, mesmas pontes
 * (`assetGpsColumns`, `assetLocalColumns`, `assetAreaColumns`) e as mesmas
 * regras de conferência (`isConferido`). Coluna que o envio não leva — sem GPS
 * local, sem local encontrado, sem área — também não entra na comparação: no
 * `ON CONFLICT DO UPDATE` ela ficaria como está, logo não há nada a perder.
 */

import { assetGpsColumns } from './assetGps';
import { assetAreaColumns, assetLocalColumns } from './assetAddress';
import { isConferido } from './conferencia';
import { normalizeFlag } from './normalize';
import { valorDeAquisicao } from './valorAquisicao';

type Linha = Record<string, unknown>;

/** Texto comparável: `null`/`undefined` viram `''`, o resto fica aparado. */
const texto = (valor: unknown): string =>
  valor === null || valor === undefined ? '' : String(valor).trim();

/** Número comparável, com o mesmo valor por omissão do envio. */
const numero = (valor: unknown, padrao: number): number => {
  const num = Number(valor);
  return Number.isFinite(num) ? num : padrao;
};

/** Número que pode ser nulo (`sn1_recno`/`sn3_recno`). */
const numeroOuNulo = (valor: unknown): number | null => {
  if (valor === undefined || valor === null || valor === '') return null;
  const num = Number(valor);
  return Number.isFinite(num) ? num : null;
};

/**
 * As colunas que o envio escreveria para este registo local.
 *
 * Devolve só o que o upsert levaria: um campo ausente daqui não apaga nada na
 * nuvem e por isso não bloqueia a marcação.
 */
export const projecaoDoEnvio = (registo: Linha): Linha => ({
  status: (texto(registo.status) || 'PENDENTE').toUpperCase(),
  etiqueta: texto(registo.etiqueta),
  qt: numero(registo.qt !== undefined ? registo.qt : 1, 1),
  descricaodoativo: texto(registo.descricaodoativo),
  serial: texto(registo.serial),
  dataaqusic: texto(registo.dataaqusic),
  cnpj: texto(registo.cnpj),
  nomefornecedor: texto(registo.nomefornecedor),
  notafiscal: texto(registo.notafiscal),
  endereco: texto(registo.endereco),
  registro: texto(registo.registro),
  subreg: texto(registo.subreg),
  databaixa: texto(registo.databaixa),
  contacontabil: texto(registo.contacontabil ?? registo.conta_contabil),
  centrodecusto: texto(registo.centrodecusto),
  vlraquisic: valorDeAquisicao(registo),
  sn1_recno: numeroOuNulo(registo.sn1_recno),
  sn3_recno: numeroOuNulo(registo.sn3_recno),
  conferido:
    isConferido(registo) || texto(registo.status).toUpperCase().includes('CONFERIDO'),
  auditor: texto(registo._auditor) || null,
  data_leitura: registo._dataLeitura === null || registo._dataLeitura === undefined
    ? null
    : String(registo._dataLeitura),
  is_deleted: normalizeFlag(registo._is_deleted),
  ...assetGpsColumns(registo),
  ...assetLocalColumns(registo),
  ...assetAreaColumns(registo),
  ...(texto(registo._origemConferencia)
    ? { origem_conferencia: texto(registo._origemConferencia) }
    : {}),
  ...(texto(registo.rad_recno) ? { rad_recno: texto(registo.rad_recno) } : {}),
  ...(texto(registo.DE_PARA) ? { DE_PARA: texto(registo.DE_PARA) } : {}),
  ...(texto(registo.currentCampaignId)
    ? { currentCampaignId: texto(registo.currentCampaignId) }
    : {})
});

/** Campos numéricos da projeção (o resto é texto ou flag). */
const CAMPOS_NUMERICOS = new Set([
  'qt',
  'vlraquisic',
  'sn1_recno',
  'sn3_recno',
  'gps_lat',
  'gps_lng'
]);

/** O valor da nuvem, comparável com o da projeção. */
const valorDaNuvem = (campo: string, valor: unknown): unknown => {
  if (campo === 'conferido' || campo === 'is_deleted') return normalizeFlag(valor);
  if (CAMPOS_NUMERICOS.has(campo)) return numeroOuNulo(valor);
  if (valor === null || valor === undefined) return campo === 'auditor' || campo === 'data_leitura' ? null : '';
  return String(valor).trim();
};

/**
 * O registo local é o que a nuvem já tem?
 *
 * `true` só quando a nuvem tem a linha E todas as colunas que o envio levaria
 * já lá estão com o mesmo valor. Qualquer diferença — uma conferência nova, um
 * local encontrado, um ponto de GPS, uma exclusão — devolve `false` e o
 * registo continua pendente para o envio normal.
 */
export const ativoJaNaNuvem = (registo: Linha, nuvem: Linha | null | undefined): boolean => {
  if (!nuvem) return false;
  const projecao = projecaoDoEnvio(registo);
  return Object.entries(projecao).every(([campo, valorLocal]) => {
    const valorRemoto = valorDaNuvem(campo, nuvem[campo]);
    if (typeof valorLocal === 'number' || typeof valorRemoto === 'number') {
      return numeroOuNulo(valorLocal) === numeroOuNulo(valorRemoto);
    }
    if (typeof valorLocal === 'boolean' || typeof valorRemoto === 'boolean') {
      return normalizeFlag(valorLocal) === normalizeFlag(valorRemoto);
    }
    if (valorLocal === null || valorRemoto === null) return valorLocal === valorRemoto;
    // Texto: a caixa não muda o dado guardado, só a grafia.
    return String(valorLocal).toUpperCase() === String(valorRemoto).toUpperCase();
  });
};
